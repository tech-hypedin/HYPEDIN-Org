import type { Request, Response } from "express";
import { Types } from "mongoose";
import RegistrationFormModel, {
  QUESTION_TYPES,
  newFormSlug,
  type IRegistrationForm,
  type QuestionType,
} from "../models/registrationFormModel.js";
import RegistrationModel, { REGISTRATION_SOURCES, type RegistrationSource } from "../models/registrationModel.js";
import EventModel, { type IEvent } from "../models/eventModel.js";
import CampaignModel from "../models/campaignModel.js";
import { accessibleCampaignIds, canAccessCampaign } from "../utils/campaignAccess.js";
import { getFieldContext, getFieldEventAccess } from "../utils/fieldAccess.js";
import {
  formClosedReason,
  hashIp,
  maskPhone,
  parseRegistrationInput,
  saveRegistration,
} from "../utils/registrationHelpers.js";
import { toCsv } from "../utils/payoutHelpers.js";
import {
  escapeRegex,
  handleControllerError,
  isValidId,
  nonEmptyString,
  parseNumberInRange,
  parsePagination,
  queryString,
} from "../utils/requestHelpers.js";

// Spam guard: sign-ups from one network per hour, per event (campus Wi-Fi shares one IP, so keep it generous)
const IP_LIMIT_PER_HOUR = Number(process.env.REGISTRATION_IP_LIMIT_PER_HOUR ?? 150);
const EXPORT_LIMIT = 50_000;

// ======================================================================
// Office: the form
// ======================================================================

// Loads an event the current office user may work on, or null
const loadOfficeEvent = async (req: Request, eventId: unknown): Promise<IEvent | null> => {
  const event = isValidId(eventId) ? await EventModel.findById(eventId) : null;
  if (!event || !canAccessCampaign(await accessibleCampaignIds(req), event.campaign)) return null;
  return event;
};

const loadOfficeForm = async (req: Request, res: Response): Promise<IRegistrationForm | null> => {
  const form = isValidId(req.params.id) ? await RegistrationFormModel.findById(req.params.id) : null;
  if (!form || !canAccessCampaign(await accessibleCampaignIds(req), form.campaign)) {
    res.status(404).json({ message: "Form not found" });
    return null;
  }
  return form;
};

// [{ label, type, options?, required? }] -> clean list, or an error message
const parseQuestions = (value: unknown): { label: string; type: QuestionType; options: string[]; required: boolean }[] | string => {
  if (!Array.isArray(value)) return "Questions must be a list";
  if (value.length > 10) return "A form can have at most 10 questions";
  const questions = [];
  for (const item of value as Record<string, unknown>[]) {
    const label = nonEmptyString(item?.label);
    const type = (item?.type ?? "Text") as QuestionType;
    if (!label) return "Every question needs a label";
    if (!QUESTION_TYPES.includes(type)) return `Question type must be one of: ${QUESTION_TYPES.join(", ")}`;
    const options = Array.isArray(item.options)
      ? [...new Set((item.options as unknown[]).map((option) => nonEmptyString(option)).filter((option): option is string => Boolean(option)))]
      : [];
    if (type === "Choice" && options.length < 2) return `"${label}" needs at least 2 options`;
    questions.push({ label, type, options: type === "Choice" ? options : [], required: item.required === true });
  }
  return questions;
};

// Applies the editable fields from the body onto a form. Returns an error message or null.
const applyFormFields = (form: IRegistrationForm, body: Record<string, unknown>): string | null => {
  if (body.title !== undefined) {
    const title = nonEmptyString(body.title);
    if (!title) return "Title can't be empty";
    form.title = title;
  }
  if (body.description !== undefined) {
    const description = nonEmptyString(body.description);
    if (description) form.description = description;
    else form.set("description", undefined);
  }
  for (const field of ["isOpen", "askEmail", "requireEmail", "askCourse"] as const) {
    if (body[field] === undefined) continue;
    if (typeof body[field] !== "boolean") return `${field} must be true or false`;
    form[field] = body[field];
  }
  if (body.questions !== undefined) {
    const questions = parseQuestions(body.questions);
    if (typeof questions === "string") return questions;
    form.set("questions", questions);
  }
  if (body.consentText !== undefined) {
    const consentText = nonEmptyString(body.consentText);
    if (!consentText) return "Consent text can't be empty";
    form.consentText = consentText;
  }
  for (const field of ["opensAt", "closesAt"] as const) {
    if (body[field] === undefined) continue;
    if (body[field] === null || body[field] === "") {
      form.set(field, undefined);
      continue;
    }
    const date = new Date(String(body[field]));
    if (Number.isNaN(date.getTime())) return `${field} must be a date`;
    form[field] = date;
  }
  if (body.maxRegistrations !== undefined) {
    if (body.maxRegistrations === null || body.maxRegistrations === "") {
      form.set("maxRegistrations", undefined);
    } else {
      const max = parseNumberInRange(body.maxRegistrations, 1, 1_000_000);
      if (max === null || !Number.isInteger(max)) return "Max registrations must be a whole number";
      form.maxRegistrations = max;
    }
  }
  return null;
};

// ---------- GET /api/v1/registrations/forms?event=<id> ----------

export const getEventForm = async (req: Request, res: Response): Promise<Response> => {
  try {
    const event = await loadOfficeEvent(req, queryString(req.query.event));
    if (!event) return res.status(404).json({ message: "Event not found" });

    const form = await RegistrationFormModel.findOne({ event: event._id });
    if (!form) return res.status(404).json({ message: "No registration form for this event yet" });
    return res.status(200).json({ form, publicPath: `/r/${form.slug}` });
  } catch (error) {
    return handleControllerError(res, "Get registration form", error);
  }
};

// ---------- POST /api/v1/registrations/forms ----------
// Body: { event, title?, description?, askEmail?, requireEmail?, askCourse?, questions?, consentText?,
//         opensAt?, closesAt?, maxRegistrations? }

export const createForm = async (req: Request, res: Response): Promise<Response> => {
  try {
    const body = req.body ?? {};
    const event = await loadOfficeEvent(req, body.event);
    if (!event) return res.status(404).json({ message: "Event not found" });
    if (await RegistrationFormModel.exists({ event: event._id })) {
      return res.status(409).json({ message: "This event already has a registration form" });
    }

    const campaign = await CampaignModel.findById(event.campaign).select("name brand").lean();
    const form = new RegistrationFormModel({
      event: event._id,
      campaign: event.campaign,
      title: campaign ? `${campaign.brand}: ${campaign.name}` : "Event registration",
      createdBy: req.user!.userId,
    });

    const error = applyFormFields(form, body);
    if (error) return res.status(400).json({ message: error });

    await form.save();
    return res.status(201).json({ message: "Registration form created", form, publicPath: `/r/${form.slug}` });
  } catch (error) {
    return handleControllerError(res, "Create registration form", error, "This event already has a registration form");
  }
};

// ---------- PATCH /api/v1/registrations/forms/:id ----------
// Body: any create field, plus isOpen

export const updateForm = async (req: Request, res: Response): Promise<Response> => {
  try {
    const form = await loadOfficeForm(req, res);
    if (!form) return res;

    const error = applyFormFields(form, req.body ?? {});
    if (error) return res.status(400).json({ message: error });

    await form.save();
    return res.status(200).json({ message: "Form updated", form });
  } catch (error) {
    return handleControllerError(res, "Update registration form", error);
  }
};

// ---------- POST /api/v1/registrations/forms/:id/new-link ----------
// New public link (the old QR code stops working)

export const regenerateFormLink = async (req: Request, res: Response): Promise<Response> => {
  try {
    const form = await loadOfficeForm(req, res);
    if (!form) return res;

    form.slug = newFormSlug();
    await form.save();
    return res.status(200).json({ message: "New link created. Print a new QR code.", form, publicPath: `/r/${form.slug}` });
  } catch (error) {
    return handleControllerError(res, "New form link", error, "Please try again");
  }
};

// ======================================================================
// Office: registrations
// ======================================================================

// Shared filter for the list / stats / export: ?event= or ?campaign=, plus search / attended / source
const buildRegistrationFilter = async (req: Request): Promise<Record<string, unknown> | string> => {
  const allowed = await accessibleCampaignIds(req);
  const conditions: Record<string, unknown>[] = [];
  if (allowed !== null) conditions.push({ campaign: { $in: allowed } });

  for (const field of ["event", "campaign"] as const) {
    const value = queryString(req.query[field]);
    if (!value) continue;
    if (!isValidId(value)) return `Invalid ${field}`;
    conditions.push({ [field]: new Types.ObjectId(value) });
  }

  const attended = queryString(req.query.attended);
  if (attended === "true" || attended === "false") conditions.push({ attended: attended === "true" });

  const source = queryString(req.query.source);
  if (source) {
    if (!REGISTRATION_SOURCES.includes(source as RegistrationSource)) return `Source must be one of: ${REGISTRATION_SOURCES.join(", ")}`;
    conditions.push({ source });
  }

  const search = queryString(req.query.search);
  if (search) {
    const pattern = new RegExp(escapeRegex(search), "i");
    conditions.push({ $or: [{ name: pattern }, { phoneNumber: pattern }, { email: pattern }] });
  }

  return conditions.length ? { $and: conditions } : {};
};

// ---------- GET /api/v1/registrations ----------
// Query: ?event=&campaign=&search=&attended=true&source=QR&page=1&limit=50

export const listRegistrations = async (req: Request, res: Response): Promise<Response> => {
  try {
    const filter = await buildRegistrationFilter(req);
    if (typeof filter === "string") return res.status(400).json({ message: filter });
    const { page, limit, skip } = parsePagination(req.query, 50, 200);

    const [registrations, total] = await Promise.all([
      RegistrationModel.find(filter)
        .select("-ipHash")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("event", "code")
        .populate("campus", "name city"),
      RegistrationModel.countDocuments(filter),
    ]);

    return res.status(200).json({ registrations, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) {
    return handleControllerError(res, "List registrations", error);
  }
};

// ---------- GET /api/v1/registrations/stats ----------
// Same filters. Total, attended, by source, and per day (India time).

export const getRegistrationStats = async (req: Request, res: Response): Promise<Response> => {
  try {
    const filter = await buildRegistrationFilter(req);
    if (typeof filter === "string") return res.status(400).json({ message: filter });

    const [result] = await RegistrationModel.aggregate<{
      totals: { total: number; attended: number }[];
      bySource: { _id: RegistrationSource; count: number }[];
      byDay: { _id: string; count: number }[];
    }>([
      { $match: filter },
      {
        $facet: {
          totals: [{ $group: { _id: null, total: { $sum: 1 }, attended: { $sum: { $cond: ["$attended", 1, 0] } } } }],
          bySource: [{ $group: { _id: "$source", count: { $sum: 1 } } }],
          byDay: [
            { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "Asia/Kolkata" } }, count: { $sum: 1 } } },
            { $sort: { _id: 1 } },
          ],
        },
      },
    ]);

    return res.status(200).json({
      total: result?.totals[0]?.total ?? 0,
      attended: result?.totals[0]?.attended ?? 0,
      bySource: Object.fromEntries(REGISTRATION_SOURCES.map((source) => [source, result?.bySource.find((row) => row._id === source)?.count ?? 0])),
      byDay: (result?.byDay ?? []).map((row) => ({ date: row._id, count: row.count })),
    });
  } catch (error) {
    return handleControllerError(res, "Registration stats", error);
  }
};

// ---------- GET /api/v1/registrations/export ----------
// Same filters (event or campaign required). CSV for the brand. Only people who gave consent are ever stored.

export const exportRegistrations = async (req: Request, res: Response): Promise<Response> => {
  try {
    if (!queryString(req.query.event) && !queryString(req.query.campaign)) {
      return res.status(400).json({ message: "Pick an event or a campaign to export" });
    }
    const filter = await buildRegistrationFilter(req);
    if (typeof filter === "string") return res.status(400).json({ message: filter });

    const registrations = await RegistrationModel.find(filter)
      .sort({ createdAt: 1 })
      .limit(EXPORT_LIMIT)
      .populate<{ event: { code: string } }>("event", "code")
      .populate<{ campus: { name: string; city: string } }>("campus", "name city")
      .lean();

    // One column per custom question (by label)
    const questionLabels = [...new Set(registrations.flatMap((item) => item.answers.map((answer) => answer.label)))];
    const header = ["Registered At", "Event", "Campus", "City", "Name", "Phone", "Email", "Course", "Year", "Source", "Attended", ...questionLabels, "Consent Text"];
    const rows = registrations.map((item) => [
      new Date((item as unknown as { createdAt: Date }).createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
      item.event?.code,
      item.campus?.name,
      item.campus?.city,
      item.name,
      item.phoneNumber,
      item.email,
      item.course,
      item.studyYear,
      item.source,
      item.attended ? "Yes" : "No",
      ...questionLabels.map((label) => item.answers.find((answer) => answer.label === label)?.answer ?? ""),
      item.consentText,
    ]);

    console.info(`Registrations exported by ${req.user!.userId}: ${registrations.length} rows`, req.query);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="registrations-${Date.now()}.csv"`);
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).send("﻿" + toCsv(header, rows));
  } catch (error) {
    return handleControllerError(res, "Export registrations", error);
  }
};

// ---------- POST /api/v1/registrations ----------
// Office adds someone by hand. Body: { event, name, phoneNumber, email?, course?, studyYear?, answers? }

export const addOfficeRegistration = async (req: Request, res: Response): Promise<Response> => {
  try {
    const body = req.body ?? {};
    const event = await loadOfficeEvent(req, body.event);
    if (!event) return res.status(404).json({ message: "Event not found" });

    const form = await RegistrationFormModel.findOne({ event: event._id });
    if (!form) return res.status(400).json({ message: "Create the registration form for this event first" });

    const input = parseRegistrationInput(form, body);
    if (typeof input === "string") return res.status(400).json({ message: input });

    const result = await saveRegistration(form, event, input, { source: "Manual", addedBy: req.user!.userId });
    return res.status(result.status).json(result.body);
  } catch (error) {
    return handleControllerError(res, "Add registration", error);
  }
};

// ---------- DELETE /api/v1/registrations/:id ----------  (Admin: e.g. a student asks to be removed)

export const deleteRegistration = async (req: Request, res: Response): Promise<Response> => {
  try {
    const registration = isValidId(req.params.id) ? await RegistrationModel.findById(req.params.id) : null;
    if (!registration) return res.status(404).json({ message: "Registration not found" });

    await registration.deleteOne();
    await RegistrationFormModel.updateOne(
      { _id: registration.form, registrationCount: { $gt: 0 } },
      { $inc: { registrationCount: -1 } }
    );
    return res.status(200).json({ message: "Registration deleted" });
  } catch (error) {
    return handleControllerError(res, "Delete registration", error);
  }
};

// ======================================================================
// Public (no login): the sign-up page at /r/<slug>
// ======================================================================

const loadPublicForm = async (slug: unknown): Promise<{ form: IRegistrationForm; event: IEvent | null } | null> => {
  if (typeof slug !== "string" || !/^[a-z0-9]{6,16}$/.test(slug)) return null;
  const form = await RegistrationFormModel.findOne({ slug });
  if (!form) return null;
  const event = await EventModel.findById(form.event);
  return { form, event };
};

// ---------- GET /api/v1/public/forms/:slug ----------

export const getPublicForm = async (req: Request, res: Response): Promise<Response> => {
  try {
    const loaded = await loadPublicForm(req.params.slug);
    if (!loaded?.event) return res.status(404).json({ message: "This registration link isn't valid" });
    const { form, event } = loaded;

    await event.populate([
      { path: "campus", select: "name city" },
      { path: "campaign", select: "brand name" },
    ]);
    const campus = event.campus as unknown as { name?: string; city?: string };
    const campaign = event.campaign as unknown as { brand?: string; name?: string };

    // Only what the public page needs: no ids of people, no counts, no internal notes
    return res.status(200).json({
      form: {
        title: form.title,
        description: form.description,
        askEmail: form.askEmail,
        requireEmail: form.requireEmail,
        askCourse: form.askCourse,
        questions: form.questions.map((question) => ({
          id: question._id,
          label: question.label,
          type: question.type,
          options: question.options,
          required: question.required,
        })),
        consentText: form.consentText,
      },
      event: {
        brand: campaign?.brand,
        campaign: campaign?.name,
        campus: campus?.name,
        city: campus?.city,
        date: event.date,
        reportTime: event.reportTime,
        venue: event.venue,
      },
      closedReason: formClosedReason(form, event),
    });
  } catch (error) {
    return handleControllerError(res, "Public form", error);
  }
};

// ---------- POST /api/v1/public/forms/:slug/register ----------
// Body: { name, phoneNumber, email?, course?, studyYear?, answers?: { "<questionId>": "answer" },
//         consent: true, src?: "qr", website?: "" (hidden honeypot field: must stay empty) }

export const submitPublicRegistration = async (req: Request, res: Response): Promise<Response> => {
  try {
    const body = req.body ?? {};

    // Bots fill every field, including the hidden "website" one. Pretend it worked.
    if (nonEmptyString(body.website)) return res.status(201).json({ message: "You're registered! See you at the event." });

    const loaded = await loadPublicForm(req.params.slug);
    if (!loaded?.event) return res.status(404).json({ message: "This registration link isn't valid" });
    const { form, event } = loaded;

    const closed = formClosedReason(form, event);
    if (closed) return res.status(400).json({ message: closed });

    if (body.consent !== true) return res.status(400).json({ message: "Please accept the consent to register" });

    const input = parseRegistrationInput(form, body);
    if (typeof input === "string") return res.status(400).json({ message: input });

    const ipHash = hashIp(req.ip);
    if (ipHash) {
      const recent = await RegistrationModel.countDocuments({
        event: event._id,
        ipHash,
        createdAt: { $gte: new Date(Date.now() - 60 * 60_000) },
      });
      if (recent >= IP_LIMIT_PER_HOUR) {
        return res.status(429).json({ message: "Too many registrations from this network. Please try again later." });
      }
    }

    const result = await saveRegistration(form, event, input, {
      source: body.src === "qr" ? "QR" : "Link",
      ipHash,
    });
    return res.status(result.status).json(result.body);
  } catch (error) {
    return handleControllerError(res, "Public registration", error);
  }
};

// ======================================================================
// Field portal: walk-ins and attendance (checked-in crew or the campus POC)
// ======================================================================

// Loads the event + form if this field user can work registrations on it
const loadFieldRegistrationEvent = async (
  req: Request,
  res: Response,
  eventId: unknown
): Promise<{ event: IEvent; form: IRegistrationForm | null } | null> => {
  const ctx = await getFieldContext(req);
  const event = ctx && isValidId(eventId) ? await EventModel.findById(eventId) : null;
  const access = ctx && event ? await getFieldEventAccess(ctx, event) : null;
  if (!event || !access?.hasAccess) {
    res.status(404).json({ message: "Event not found" });
    return null;
  }
  const onSite = access.assignments.some((item) => item.status === "CheckedIn");
  if (!access.isPoc && !onSite) {
    res.status(403).json({ message: "Check in at the event to manage registrations" });
    return null;
  }
  return { event, form: await RegistrationFormModel.findOne({ event: event._id }) };
};

// ---------- GET /api/v1/field/events/:id/registrations?search= ----------

export const listFieldRegistrations = async (req: Request, res: Response): Promise<Response> => {
  try {
    const loaded = await loadFieldRegistrationEvent(req, res, req.params.id);
    if (!loaded) return res;

    const filter: Record<string, unknown> = { event: loaded.event._id };
    const search = queryString(req.query.search);
    if (search) {
      const pattern = new RegExp(escapeRegex(search), "i");
      filter.$or = [{ name: pattern }, { phoneNumber: pattern }];
    }

    const registrations = await RegistrationModel.find(filter)
      .select("name phoneNumber attended attendedAt createdAt")
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    // Crew see masked phone numbers only
    return res.status(200).json({
      registrations: registrations.map((item) => ({ ...item, phoneNumber: maskPhone(item.phoneNumber) })),
      total: loaded.form?.registrationCount ?? 0,
      publicPath: loaded.form ? `/r/${loaded.form.slug}` : null,
    });
  } catch (error) {
    return handleControllerError(res, "Field registrations", error);
  }
};

// ---------- POST /api/v1/field/events/:id/registrations ----------
// Walk-in added on the crew's phone. Same body as the public form (consent must be confirmed by the student).

export const addFieldRegistration = async (req: Request, res: Response): Promise<Response> => {
  try {
    const loaded = await loadFieldRegistrationEvent(req, res, req.params.id);
    if (!loaded) return res;
    const { event, form } = loaded;
    if (!form) return res.status(400).json({ message: "This event has no registration form" });

    const closed = formClosedReason(form, event);
    if (closed) return res.status(400).json({ message: closed });
    if (req.body?.consent !== true) return res.status(400).json({ message: "The student must accept the consent" });

    const input = parseRegistrationInput(form, req.body ?? {});
    if (typeof input === "string") return res.status(400).json({ message: input });

    const result = await saveRegistration(form, event, input, { source: "Manual", addedBy: req.user!.userId });
    return res.status(result.status).json(result.body);
  } catch (error) {
    return handleControllerError(res, "Field add registration", error);
  }
};

// ---------- PATCH /api/v1/field/registrations/:id/attended ----------
// Body: { attended: true | false }

export const markAttended = async (req: Request, res: Response): Promise<Response> => {
  try {
    if (typeof req.body?.attended !== "boolean") return res.status(400).json({ message: "attended must be true or false" });

    const registration = isValidId(req.params.id) ? await RegistrationModel.findById(req.params.id) : null;
    if (!registration) return res.status(404).json({ message: "Registration not found" });

    const loaded = await loadFieldRegistrationEvent(req, res, registration.event);
    if (!loaded) return res;

    registration.attended = req.body.attended;
    if (req.body.attended) registration.attendedAt = new Date();
    else registration.set("attendedAt", undefined);
    await registration.save();

    return res.status(200).json({ message: req.body.attended ? "Marked as attended" : "Attendance removed", attended: registration.attended });
  } catch (error) {
    return handleControllerError(res, "Mark attended", error);
  }
};
