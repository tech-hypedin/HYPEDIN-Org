import type { Request, Response } from "express";
import type { Types } from "mongoose";
import VolunteerModel, { type IVolunteer } from "../models/volunteerModel.js";
import { CREW_ROLES, type CrewRole } from "../models/campaignModel.js";
import { KYC_STATUS, type KycStatus } from "../models/schemas/payoutDetailsSchema.js";
import UserModel from "../models/userModel.js";
import AssignmentModel from "../models/assignmentModel.js";
import EventModel from "../models/eventModel.js";
import {
  queryString,
  nonEmptyString,
  escapeRegex,
  parsePagination,
  parseNumberInRange,
  parseUniqueStrings,
  isValidId,
  handleControllerError,
} from "../utils/requestHelpers.js";
import {
  isClearValue,
  parsePhone,
  parseEmail,
  applyPayoutDetailsChanges,
  applyKycReview,
  createFieldLogin,
} from "../utils/fieldProfileHelpers.js";

const DUPLICATE_MESSAGE = "A volunteer or user with this phone number or email already exists";

const SORT_OPTIONS: Record<string, Record<string, 1 | -1>> = {
  rating: { ratingAverage: -1, eventsCompleted: -1 },
  events: { eventsCompleted: -1, name: 1 },
  name: { name: 1 },
  recent: { createdAt: -1 },
};

// ---------- helpers ----------

const isCrewRole = (value: unknown): value is CrewRole => CREW_ROLES.includes(value as CrewRole);
const isKycStatus = (value: unknown): value is KycStatus => KYC_STATUS.includes(value as KycStatus);

const invalidRole = { message: `Role must be one of: ${CREW_ROLES.join(", ")}` };

const notFound = (res: Response): Response => res.status(404).json({ message: "Volunteer not found" });

const findVolunteer = (id: unknown) => (isValidId(id) ? VolunteerModel.findById(id) : null);

// ["Sampling", "EventLead", "Sampling"] -> ["Sampling", "EventLead"], or null if any role is wrong
const parseRoleTags = (value: unknown): CrewRole[] | null => {
  if (!Array.isArray(value) || value.length === 0 || !value.every(isCrewRole)) return null;
  return [...new Set(value as CrewRole[])];
};

const parseEmergencyContact = (value: unknown): IVolunteer["emergencyContact"] | null => {
  if (!value || typeof value !== "object") return null;
  const { name, phoneNumber, relation } = value as Record<string, unknown>;
  const contactName = nonEmptyString(name);
  const phone = parsePhone(phoneNumber);
  if (!contactName || !phone) return null;
  const contactRelation = nonEmptyString(relation);
  return { name: contactName, phoneNumber: phone, ...(contactRelation ? { relation: contactRelation } : {}) };
};

const linkLogin = async (volunteer: IVolunteer): Promise<void> => {
  volunteer.user = await createFieldLogin({
    name: volunteer.name,
    email: volunteer.email!,
    phoneNumber: volunteer.phoneNumber,
    role: "Volunteer",
    profileId: volunteer._id as Types.ObjectId,
    profileModel: "Volunteer",
  });
  await volunteer.save();
};

// ---------- GET /api/v1/volunteers ----------
// Query: ?city=Mumbai&state=MH&role=EventLead&kycStatus=Verified&search=kabir
//        &sort=rating|events|name|recent&includeInactive=true&page=1&limit=20

export const listVolunteers = async (req: Request, res: Response): Promise<Response> => {
  try {
    const filter: Record<string, unknown> = {};

    const includeInactive = req.query.includeInactive === "true" && req.user?.role === "Admin";
    if (!includeInactive) filter.isActive = true;

    const city = queryString(req.query.city);
    if (city) filter.city = new RegExp(`^${escapeRegex(city)}$`, "i");

    const state = queryString(req.query.state);
    if (state) filter.state = state.toUpperCase();

    const role = queryString(req.query.role);
    if (role) {
      if (!isCrewRole(role)) return res.status(400).json(invalidRole);
      filter.roleTags = role;
    }

    const kycStatus = queryString(req.query.kycStatus);
    if (kycStatus) {
      if (!isKycStatus(kycStatus)) {
        return res.status(400).json({ message: `KYC status must be one of: ${KYC_STATUS.join(", ")}` });
      }
      filter["payoutDetails.kycStatus"] = kycStatus;
    }

    const search = queryString(req.query.search);
    if (search) {
      const pattern = new RegExp(escapeRegex(search), "i");
      filter.$or = [{ name: pattern }, { phoneNumber: pattern }, { email: pattern }, { city: pattern }];
    }

    const sort = SORT_OPTIONS[queryString(req.query.sort) ?? "rating"] ?? SORT_OPTIONS.rating!;
    const { page, limit, skip } = parsePagination(req.query);

    const [volunteers, total] = await Promise.all([
      VolunteerModel.find(filter).sort(sort).skip(skip).limit(limit),
      VolunteerModel.countDocuments(filter),
    ]);

    return res.status(200).json({
      volunteers,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    return handleControllerError(res, "List volunteers", error);
  }
};

// ---------- GET /api/v1/volunteers/available ----------
// Query: ?role=EventLead&city=Mumbai&event=<eventId>  (for the assignment modal, max 50)
// Only active, KYC-verified volunteers who can do that role.
// With ?event=, anyone already booked on that event's date is left out.

export const listAvailableVolunteers = async (req: Request, res: Response): Promise<Response> => {
  try {
    const role = queryString(req.query.role);
    if (!role || !isCrewRole(role)) return res.status(400).json(invalidRole);

    const filter: Record<string, unknown> = {
      isActive: true,
      roleTags: role,
      "payoutDetails.kycStatus": "Verified",
    };

    const city = queryString(req.query.city);
    if (city) filter.city = new RegExp(`^${escapeRegex(city)}$`, "i");

    const eventId = queryString(req.query.event);
    if (eventId) {
      if (!isValidId(eventId)) return res.status(400).json({ message: "Invalid event" });
      const event = await EventModel.findById(eventId).select("date").lean();
      if (!event) return res.status(404).json({ message: "Event not found" });
      const booked = await AssignmentModel.distinct("volunteer", { date: event.date, isBooked: true });
      filter._id = { $nin: booked };
    }

    const volunteers = await VolunteerModel.find(filter)
      .select("name city primaryRole roleTags defaultDayRate ratingAverage eventsCompleted noShowCount payoutDetails.preferredMethod")
      .sort({ ratingAverage: -1, eventsCompleted: -1 })
      .limit(50);

    return res.status(200).json({ volunteers });
  } catch (error) {
    return handleControllerError(res, "Available volunteers", error);
  }
};

// ---------- GET /api/v1/volunteers/:id ----------

export const getVolunteer = async (req: Request, res: Response): Promise<Response> => {
  try {
    const volunteer = await findVolunteer(req.params.id)
      ?.populate("user", "email role isActive lastLoginAt")
      .populate("payoutDetails.kycVerifiedBy", "name");

    if (!volunteer) return notFound(res);
    return res.status(200).json({ volunteer });
  } catch (error) {
    return handleControllerError(res, "Get volunteer", error);
  }
};

// ---------- POST /api/v1/volunteers ----------
// Body: { name, phoneNumber, city, state, roleTags, primaryRole?, email?, defaultDayRate?,
//         languages?, emergencyContact?: { name, phoneNumber, relation? }, notes?, createLogin? }

export const createVolunteer = async (req: Request, res: Response): Promise<Response> => {
  try {
    const body = req.body ?? {};

    const name = nonEmptyString(body.name);
    const city = nonEmptyString(body.city);
    const state = nonEmptyString(body.state);
    if (!name || !city || !state) return res.status(400).json({ message: "Name, city and state are required" });

    const phoneNumber = parsePhone(body.phoneNumber);
    if (!phoneNumber) return res.status(400).json({ message: "A valid phone number is required" });

    const roleTags = parseRoleTags(body.roleTags);
    if (!roleTags) return res.status(400).json({ message: `Pick at least one role from: ${CREW_ROLES.join(", ")}` });

    const doc: Record<string, unknown> = { name, phoneNumber, city, state, roleTags, createdBy: req.user!.userId };

    if (body.primaryRole !== undefined && body.primaryRole !== null) {
      if (!isCrewRole(body.primaryRole) || !roleTags.includes(body.primaryRole)) {
        return res.status(400).json({ message: "Primary role must be one of the chosen roles" });
      }
      doc.primaryRole = body.primaryRole;
    }

    if (!isClearValue(body.email)) {
      const email = parseEmail(body.email);
      if (!email) return res.status(400).json({ message: "Invalid email" });
      doc.email = email;
    }

    if (body.defaultDayRate !== undefined && body.defaultDayRate !== null) {
      const rate = parseNumberInRange(body.defaultDayRate, 0, 1_000_000);
      if (rate === null) return res.status(400).json({ message: "Invalid day rate" });
      doc.defaultDayRate = rate;
    }

    if (body.languages !== undefined) {
      const languages = parseUniqueStrings(body.languages);
      if (!languages) return res.status(400).json({ message: "Languages must be a list of names" });
      doc.languages = languages;
    }

    if (body.emergencyContact !== undefined && body.emergencyContact !== null) {
      const contact = parseEmergencyContact(body.emergencyContact);
      if (!contact) return res.status(400).json({ message: "Emergency contact needs a name and a valid phone number" });
      doc.emergencyContact = contact;
    }

    if (!isClearValue(body.notes)) {
      const notes = nonEmptyString(body.notes);
      if (!notes) return res.status(400).json({ message: "Notes must be text" });
      doc.notes = notes;
    }

    if (body.createLogin === true && !doc.email) {
      return res.status(400).json({ message: "An email is required to create a login" });
    }

    const volunteer = await VolunteerModel.create(doc);

    if (body.createLogin === true) {
      try {
        await linkLogin(volunteer);
      } catch (error) {
        // Don't leave a volunteer behind if their login couldn't be created
        await volunteer.deleteOne();
        throw error;
      }
    }

    return res.status(201).json({ message: "Volunteer added", volunteer });
  } catch (error) {
    return handleControllerError(res, "Create volunteer", error, DUPLICATE_MESSAGE);
  }
};

// ---------- PATCH /api/v1/volunteers/:id ----------
// Body: any of the create fields (not payout details). null or "" clears optional fields.

export const updateVolunteer = async (req: Request, res: Response): Promise<Response> => {
  try {
    const volunteer = await findVolunteer(req.params.id);
    if (!volunteer) return notFound(res);

    const body = req.body ?? {};

    for (const field of ["name", "city", "state"] as const) {
      if (body[field] !== undefined) {
        const value = nonEmptyString(body[field]);
        if (!value) return res.status(400).json({ message: `${field} can't be empty` });
        volunteer[field] = value;
      }
    }

    if (body.phoneNumber !== undefined) {
      const phone = parsePhone(body.phoneNumber);
      if (!phone) return res.status(400).json({ message: "Invalid phone number" });
      volunteer.phoneNumber = phone;
    }

    if (body.email !== undefined) {
      if (isClearValue(body.email)) {
        if (volunteer.user) {
          return res.status(400).json({ message: "This volunteer has a login, so the email can't be removed" });
        }
        volunteer.set("email", undefined);
      } else {
        const email = parseEmail(body.email);
        if (!email) return res.status(400).json({ message: "Invalid email" });
        volunteer.email = email;
      }
    }

    if (body.roleTags !== undefined) {
      const roleTags = parseRoleTags(body.roleTags);
      if (!roleTags) return res.status(400).json({ message: `Pick at least one role from: ${CREW_ROLES.join(", ")}` });
      volunteer.set("roleTags", roleTags);
      // Old primary role no longer in the list: let the model pick the first tag
      if (volunteer.primaryRole && !roleTags.includes(volunteer.primaryRole)) volunteer.set("primaryRole", undefined);
    }

    if (body.primaryRole !== undefined) {
      if (body.primaryRole === null) {
        volunteer.set("primaryRole", undefined);
      } else {
        if (!isCrewRole(body.primaryRole) || !volunteer.roleTags.includes(body.primaryRole)) {
          return res.status(400).json({ message: "Primary role must be one of the volunteer's roles" });
        }
        volunteer.primaryRole = body.primaryRole;
      }
    }

    if (body.defaultDayRate !== undefined) {
      if (body.defaultDayRate === null) {
        volunteer.set("defaultDayRate", undefined);
      } else {
        const rate = parseNumberInRange(body.defaultDayRate, 0, 1_000_000);
        if (rate === null) return res.status(400).json({ message: "Invalid day rate" });
        volunteer.defaultDayRate = rate;
      }
    }

    if (body.languages !== undefined) {
      const languages = parseUniqueStrings(body.languages);
      if (!languages) return res.status(400).json({ message: "Languages must be a list of names" });
      volunteer.set("languages", languages);
    }

    if (body.emergencyContact !== undefined) {
      if (body.emergencyContact === null) {
        volunteer.set("emergencyContact", undefined);
      } else {
        const contact = parseEmergencyContact(body.emergencyContact);
        if (!contact) return res.status(400).json({ message: "Emergency contact needs a name and a valid phone number" });
        volunteer.set("emergencyContact", contact);
      }
    }

    if (body.notes !== undefined) {
      if (isClearValue(body.notes)) {
        volunteer.set("notes", undefined);
      } else {
        const notes = nonEmptyString(body.notes);
        if (!notes) return res.status(400).json({ message: "Notes must be text" });
        volunteer.notes = notes;
      }
    }

    // Keep the login account's details the same as the volunteer's
    const userChanges: Record<string, string> = {};
    if (volunteer.isModified("name")) userChanges.name = volunteer.name;
    if (volunteer.isModified("phoneNumber")) userChanges.phoneNumber = volunteer.phoneNumber;
    if (volunteer.isModified("email") && volunteer.email) userChanges.email = volunteer.email;

    if (volunteer.user && Object.keys(userChanges).length > 0) {
      await UserModel.updateOne({ _id: volunteer.user }, { $set: userChanges }, { runValidators: true });
    }

    await volunteer.save();
    return res.status(200).json({ message: "Volunteer updated", volunteer });
  } catch (error) {
    return handleControllerError(res, "Update volunteer", error, DUPLICATE_MESSAGE);
  }
};

// ---------- POST /api/v1/volunteers/:id/login ----------

export const createVolunteerLogin = async (req: Request, res: Response): Promise<Response> => {
  try {
    const volunteer = await findVolunteer(req.params.id);
    if (!volunteer) return notFound(res);
    if (volunteer.user) return res.status(409).json({ message: "This volunteer already has a login" });
    if (!volunteer.isActive) return res.status(400).json({ message: "Restore this volunteer before creating a login" });
    if (!volunteer.email) return res.status(400).json({ message: "Add an email to this volunteer first" });

    await linkLogin(volunteer);
    return res
      .status(201)
      .json({ message: "Login created. The volunteer can sign in with OTP on the Field portal.", volunteer });
  } catch (error) {
    return handleControllerError(res, "Create volunteer login", error, DUPLICATE_MESSAGE);
  }
};

// ---------- PATCH /api/v1/volunteers/:id/payout-details ----------

export const updateVolunteerPayoutDetails = async (req: Request, res: Response): Promise<Response> => {
  try {
    const volunteer = await findVolunteer(req.params.id);
    if (!volunteer) return notFound(res);

    const error = applyPayoutDetailsChanges(volunteer, req.body ?? {});
    if (error) return res.status(400).json({ message: error });

    await volunteer.save();
    return res.status(200).json({ message: "Payout details saved. KYC needs to be verified again.", volunteer });
  } catch (error) {
    return handleControllerError(res, "Update volunteer payout details", error);
  }
};

// ---------- PATCH /api/v1/volunteers/:id/kyc ----------

export const reviewVolunteerKyc = async (req: Request, res: Response): Promise<Response> => {
  try {
    const volunteer = await findVolunteer(req.params.id);
    if (!volunteer) return notFound(res);

    const error = applyKycReview(volunteer, req.body ?? {}, req.user!.userId);
    if (error) return res.status(400).json({ message: error });

    await volunteer.save();
    return res.status(200).json({ message: `KYC ${volunteer.payoutDetails.kycStatus.toLowerCase()}`, volunteer });
  } catch (error) {
    return handleControllerError(res, "Review volunteer KYC", error);
  }
};

// ---------- POST /api/v1/volunteers/:id/rating ----------
// Body: { rating } (0–5)

export const rateVolunteer = async (req: Request, res: Response): Promise<Response> => {
  try {
    const rating = parseNumberInRange(req.body?.rating, 0, 5);
    if (rating === null) return res.status(400).json({ message: "Rating must be between 0 and 5" });

    const volunteer = await findVolunteer(req.params.id);
    if (!volunteer) return notFound(res);

    volunteer.addRating(rating);
    await volunteer.save();

    return res.status(200).json({
      message: "Rating added",
      ratingAverage: volunteer.ratingAverage,
      ratingsCount: volunteer.ratingsCount,
    });
  } catch (error) {
    return handleControllerError(res, "Rate volunteer", error);
  }
};

// ---------- PATCH /api/v1/volunteers/:id/status ----------
// Body: { isActive: true | false }. Also blocks or unblocks their login.

export const setVolunteerActive = async (req: Request, res: Response): Promise<Response> => {
  try {
    const { isActive } = req.body ?? {};
    if (typeof isActive !== "boolean") return res.status(400).json({ message: "isActive must be true or false" });

    const volunteer = await findVolunteer(req.params.id);
    if (!volunteer) return notFound(res);

    // Don't hide someone who is still booked on an event that hasn't finished
    if (!isActive) {
      const today = new Date(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));
      const upcoming = await AssignmentModel.countDocuments({
        volunteer: volunteer._id,
        date: { $gte: today },
        status: { $in: ["Invited", "Confirmed", "CheckedIn"] },
      });
      if (upcoming > 0) {
        return res.status(400).json({
          message: `This volunteer is booked on ${upcoming} upcoming event(s). Cancel those bookings first.`,
        });
      }
    }

    volunteer.isActive = isActive;
    await volunteer.save();

    if (volunteer.user) await UserModel.updateOne({ _id: volunteer.user }, { $set: { isActive } });

    return res
      .status(200)
      .json({ message: isActive ? "Volunteer restored" : "Volunteer hidden and login blocked", volunteer });
  } catch (error) {
    return handleControllerError(res, "Volunteer status", error);
  }
};