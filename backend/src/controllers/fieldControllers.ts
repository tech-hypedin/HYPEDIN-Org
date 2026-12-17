import type { Request, Response } from "express";
import { Types } from "mongoose";
import EventModel, { type EventStatus, type IEvent } from "../models/eventModel.js";
import AssignmentModel, { type IAssignment } from "../models/assignmentModel.js";
import ProofModel from "../models/proofModel.js";
import CampusModel from "../models/campusModel.js";
import PocModel from "../models/pocModel.js";
import VolunteerModel from "../models/volunteerModel.js";
import VendorModel from "../models/vendorModel.js";
import {
  assignmentOwnerFilter,
  getFieldContext,
  getFieldEventAccess,
  type FieldContext,
  type FieldEventAccess,
} from "../utils/fieldAccess.js";
import { createProofFromUpload, deleteProof, getProofSummary } from "../utils/proofHelpers.js";
import { discardTempFile } from "../utils/fileStorage.js";
import { handleControllerError, isValidId, nonEmptyString, parseNumberInRange, queryString } from "../utils/requestHelpers.js";

const ACTIVE_EVENT_STATUSES: EventStatus[] = ["Live", "ProofDue"];
const LEAD_ROLES = ["EventLead", "GroundManager"];
const MAX_COUNT = 10_000_000;
// How far from the campus pin a check-in may be (GPS on phones drifts, so keep some slack)
const CHECKIN_MAX_DISTANCE_METERS = Number(process.env.CHECKIN_MAX_DISTANCE_METERS ?? 1000);

// ---------- helpers ----------

const noProfile = (res: Response): Response =>
  res.status(403).json({ message: "Your login isn't linked to a field profile. Contact the HYPEDIN team." });

// Today's date in India as midnight UTC (how event dates are stored)
const todayIst = (): Date => new Date(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));

// Distance in metres between two [lng, lat] points
const distanceMeters = ([lng1, lat1]: [number, number], [lng2, lat2]: [number, number]): number => {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const a =
    Math.sin(toRad(lat2 - lat1) / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(toRad(lng2 - lng1) / 2) ** 2;
  return Math.round(6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
};

// What this person can do on the event right now (the field app shows / hides buttons from this)
const permissionsFor = (access: FieldEventAccess, event: IEvent) => {
  const active = ACTIVE_EVENT_STATUSES.includes(event.status);
  const onSite = access.assignments.some((item) => item.status === "CheckedIn");
  const worked = access.assignments.some((item) => item.status === "CheckedIn" || item.status === "CheckedOut");
  const isLead = access.assignments.some(
    (item) => item.status === "CheckedIn" && item.role !== undefined && LEAD_ROLES.includes(item.role)
  );
  const volunteerOnSite = access.assignments.some((item) => item.status === "CheckedIn" && item.assigneeType === "Volunteer");

  return {
    canUploadProof: active && (access.isPoc || worked),
    canUpdateMetrics: active && (access.isPoc || volunteerOnSite),
    canUpdateChecklist: active && (access.isPoc || isLead),
    isOnSite: onSite,
  };
};

// Loads an event and this person's access to it, or sends 404 / 403 and returns null
const loadFieldEvent = async (
  req: Request,
  res: Response,
  eventId: unknown
): Promise<{ ctx: FieldContext; event: IEvent; access: FieldEventAccess } | null> => {
  const ctx = await getFieldContext(req);
  if (!ctx) {
    noProfile(res);
    return null;
  }
  const event = isValidId(eventId) ? await EventModel.findById(eventId) : null;
  const access = event ? await getFieldEventAccess(ctx, event) : null;
  if (!event || !access?.hasAccess) {
    res.status(404).json({ message: "Event not found" });
    return null;
  }
  return { ctx, event, access };
};

// Loads one of this person's own assignments, or sends 404 / 403 and returns null
const loadOwnAssignment = async (req: Request, res: Response): Promise<IAssignment | null> => {
  const ctx = await getFieldContext(req);
  if (!ctx) {
    noProfile(res);
    return null;
  }
  const owner = assignmentOwnerFilter(ctx);
  const assignment =
    owner && isValidId(req.params.id) ? await AssignmentModel.findOne({ _id: req.params.id, ...owner }) : null;
  if (!assignment) {
    res.status(404).json({ message: "Booking not found" });
    return null;
  }
  return assignment;
};

// ---------- GET /api/v1/field/me ----------

export const getFieldProfile = async (req: Request, res: Response): Promise<Response> => {
  try {
    const ctx = await getFieldContext(req);
    if (!ctx) return noProfile(res);

    const profile =
      ctx.profileModel === "Poc"
        ? await PocModel.findById(ctx.profileId).populate("campus", "name city")
        : ctx.profileModel === "Volunteer"
          ? await VolunteerModel.findById(ctx.profileId)
          : await VendorModel.findById(ctx.profileId);
    if (!profile) return noProfile(res);

    const owner = assignmentOwnerFilter(ctx);
    const upcomingFilter: Record<string, unknown> | null = owner
      ? { ...owner, date: { $gte: todayIst() }, status: { $in: ["Invited", "Confirmed", "CheckedIn"] } }
      : null;
    const [upcoming, pendingInvites] = upcomingFilter
      ? await Promise.all([
          AssignmentModel.countDocuments(upcomingFilter),
          AssignmentModel.countDocuments({ ...upcomingFilter, status: "Invited" }),
        ])
      : await Promise.all([
          EventModel.countDocuments({ poc: ctx.profileId, date: { $gte: todayIst() }, status: { $ne: "Cancelled" } }),
          Promise.resolve(0),
        ]);

    return res.status(200).json({ type: ctx.profileModel, profile, upcoming, pendingInvites });
  } catch (error) {
    return handleControllerError(res, "Field profile", error);
  }
};

// ---------- GET /api/v1/field/events?when=upcoming|past ----------
// Volunteers / vendors: their bookings. POCs: events at their campus they're the contact for.

export const listFieldEvents = async (req: Request, res: Response): Promise<Response> => {
  try {
    const ctx = await getFieldContext(req);
    if (!ctx) return noProfile(res);

    const past = queryString(req.query.when) === "past";
    const today = todayIst();
    const dateFilter = past ? { $lt: today } : { $gte: today };
    const sortDir = past ? -1 : 1;
    const eventFields = "code date reportTime endTime venue status metricType campus campaign";
    const eventPopulate = [
      { path: "campus", select: "name city address" },
      { path: "campaign", select: "name brand" },
    ];

    const owner = assignmentOwnerFilter(ctx);
    if (owner) {
      const assignments = await AssignmentModel.find({ ...owner, date: dateFilter, status: { $ne: "Cancelled" } })
        .select("event role service status rate quantity allowance checkInAt checkOutAt rating")
        .sort({ date: sortDir })
        .limit(50)
        .populate({ path: "event", select: eventFields, populate: eventPopulate });
      return res.status(200).json({ type: ctx.profileModel, bookings: assignments });
    }

    const events = await EventModel.find({ poc: ctx.profileId, date: dateFilter, status: { $ne: "Cancelled" } })
      .select(eventFields)
      .sort({ date: sortDir })
      .limit(50)
      .populate(eventPopulate);
    return res.status(200).json({ type: ctx.profileModel, events });
  } catch (error) {
    return handleControllerError(res, "Field events", error);
  }
};

// ---------- GET /api/v1/field/events/:id ----------
// Everything the field app's event screen needs

export const getFieldEvent = async (req: Request, res: Response): Promise<Response> => {
  try {
    const loaded = await loadFieldEvent(req, res, req.params.id);
    if (!loaded) return res;
    const { event, access } = loaded;

    await event.populate([
      { path: "campaign", select: "name brand" },
      { path: "campus", select: "name city address location" },
      { path: "poc", select: "name phoneNumber whatsappNumber designation" },
    ]);

    // Crew list: names and roles; phone numbers only for the leads (who the crew should call)
    const crew = await AssignmentModel.find({
      event: event._id,
      assigneeType: "Volunteer",
      status: { $in: ["Confirmed", "CheckedIn", "CheckedOut"] },
    })
      .select("volunteer role status")
      .populate("volunteer", "name phoneNumber")
      .lean();
    const crewList = crew.map((item) => {
      const person = item.volunteer as unknown as { name?: string; phoneNumber?: string } | undefined;
      return {
        name: person?.name ?? "Crew member",
        role: item.role,
        status: item.status,
        ...(item.role && LEAD_ROLES.includes(item.role) && person?.phoneNumber ? { phoneNumber: person.phoneNumber } : {}),
      };
    });

    return res.status(200).json({
      event,
      myBookings: access.assignments,
      isPoc: access.isPoc,
      permissions: permissionsFor(access, event),
      crew: crewList,
      proofSummary: await getProofSummary(event._id as Types.ObjectId),
    });
  } catch (error) {
    return handleControllerError(res, "Field event", error);
  }
};

// ---------- PATCH /api/v1/field/assignments/:id/respond ----------
// Body: { accept: true } or { accept: false, reason? }

export const respondToInvite = async (req: Request, res: Response): Promise<Response> => {
  try {
    const assignment = await loadOwnAssignment(req, res);
    if (!assignment) return res;

    if (typeof req.body?.accept !== "boolean") {
      return res.status(400).json({ message: "accept must be true or false" });
    }
    if (assignment.status !== "Invited") {
      return res.status(400).json({ message: `This booking is already ${assignment.status}` });
    }

    const event = await EventModel.findById(assignment.event).select("status");
    if (!event || !["Scheduled", "Live"].includes(event.status)) {
      return res.status(400).json({ message: "This event is no longer open" });
    }

    assignment.respondedAt = new Date();
    if (req.body.accept) {
      assignment.status = "Confirmed";
    } else {
      assignment.status = "Declined";
      const reason = nonEmptyString(req.body.reason);
      if (reason) assignment.declineReason = reason.slice(0, 300);
    }

    await assignment.save();
    return res.status(200).json({
      message: req.body.accept ? "You're confirmed. See you there!" : "Invite declined",
      assignment,
    });
  } catch (error) {
    return handleControllerError(res, "Respond to invite", error);
  }
};

// ---------- POST /api/v1/field/assignments/:id/check-in ----------
// Body: { lat, lng }  (from the phone's GPS)

export const fieldCheckIn = async (req: Request, res: Response): Promise<Response> => {
  try {
    const assignment = await loadOwnAssignment(req, res);
    if (!assignment) return res;

    if (assignment.status !== "Confirmed") {
      return res.status(400).json({ message: assignment.status === "CheckedIn" ? "You're already checked in" : `Can't check in: booking is ${assignment.status}` });
    }

    const event = await EventModel.findById(assignment.event).select("status campus");
    if (event?.status !== "Live") return res.status(400).json({ message: "Check-in opens when the event goes live" });

    const lat = parseNumberInRange(req.body?.lat, -90, 90);
    const lng = parseNumberInRange(req.body?.lng, -180, 180);
    if (lat === null || lng === null) {
      return res.status(400).json({ message: "Turn on location so we can confirm you're at the venue" });
    }

    // Compare with the campus pin, if the campus has one
    const campus = await CampusModel.findById(event.campus).select("location").lean();
    const pin = campus?.location?.coordinates;
    let distance: number | null = null;
    if (pin && pin.length === 2) {
      distance = distanceMeters([lng, lat], pin);
      if (distance > CHECKIN_MAX_DISTANCE_METERS) {
        return res.status(400).json({
          message: `You seem to be ${(distance / 1000).toFixed(1)} km from the venue. Move closer or ask your Event Lead to check you in.`,
          distanceMeters: distance,
        });
      }
    }

    assignment.status = "CheckedIn";
    assignment.checkInAt = new Date();
    assignment.checkInLocation = { type: "Point", coordinates: [lng, lat] };
    await assignment.save();

    return res.status(200).json({ message: "Checked in", assignment, distanceMeters: distance });
  } catch (error) {
    return handleControllerError(res, "Field check-in", error);
  }
};

// ---------- POST /api/v1/field/assignments/:id/check-out ----------

export const fieldCheckOut = async (req: Request, res: Response): Promise<Response> => {
  try {
    const assignment = await loadOwnAssignment(req, res);
    if (!assignment) return res;

    if (assignment.status !== "CheckedIn") {
      return res.status(400).json({ message: "You need to be checked in to check out" });
    }

    const event = await EventModel.findById(assignment.event).select("status");
    if (!event || !ACTIVE_EVENT_STATUSES.includes(event.status)) {
      return res.status(400).json({ message: "This event is closed. Ask your Event Lead to check you out." });
    }

    assignment.status = "CheckedOut";
    assignment.checkOutAt = new Date();
    await assignment.save();

    if (assignment.volunteer) await VolunteerModel.updateOne({ _id: assignment.volunteer }, { $inc: { eventsCompleted: 1 } });
    else if (assignment.vendor) await VendorModel.updateOne({ _id: assignment.vendor }, { $inc: { eventsCompleted: 1 } });

    return res.status(200).json({ message: "Checked out. Thanks for today!", assignment });
  } catch (error) {
    return handleControllerError(res, "Field check-out", error);
  }
};

// ---------- GET /api/v1/field/events/:id/proofs ----------

export const listFieldProofs = async (req: Request, res: Response): Promise<Response> => {
  try {
    const loaded = await loadFieldEvent(req, res, req.params.id);
    if (!loaded) return res;

    const proofs = await ProofModel.find({ event: loaded.event._id })
      .select("type fileUrl caption status rejectReason uploadedBy createdAt mimeType")
      .sort({ createdAt: -1 })
      .limit(200)
      .populate("uploadedBy", "name");

    return res.status(200).json({ proofs, summary: await getProofSummary(loaded.event._id as Types.ObjectId) });
  } catch (error) {
    return handleControllerError(res, "Field proofs", error);
  }
};

// ---------- POST /api/v1/field/events/:id/proofs ----------
// multipart/form-data: file, type, caption?, lat?, lng?, capturedAt?

export const uploadFieldProof = async (req: Request, res: Response): Promise<Response> => {
  try {
    const loaded = await loadFieldEvent(req, res, req.params.id);
    if (!loaded) {
      await discardTempFile(req.file?.path);
      return res;
    }
    const { event, access } = loaded;

    if (!permissionsFor(access, event).canUploadProof) {
      await discardTempFile(req.file?.path);
      return res.status(403).json({ message: "Check in at the event to upload proof" });
    }

    // Link the proof to the booking they worked under (POCs have none)
    const booking = access.assignments.find((item) => item.status === "CheckedIn" || item.status === "CheckedOut");
    const result = await createProofFromUpload(req, event, booking?._id as Types.ObjectId | undefined);
    return res.status(result.status).json(result.body);
  } catch (error) {
    await discardTempFile(req.file?.path);
    return handleControllerError(res, "Field proof upload", error);
  }
};

// ---------- DELETE /api/v1/field/proofs/:id ----------
// Your own proof, while it's still Pending and the event is running

export const deleteFieldProof = async (req: Request, res: Response): Promise<Response> => {
  try {
    const proof = isValidId(req.params.id)
      ? await ProofModel.findOne({ _id: req.params.id, uploadedBy: req.user!.userId })
      : null;
    if (!proof) return res.status(404).json({ message: "Proof not found" });

    if (proof.status !== "Pending") {
      return res.status(400).json({ message: `This proof is already ${proof.status.toLowerCase()}` });
    }
    const event = await EventModel.findById(proof.event).select("status");
    if (!event || !ACTIVE_EVENT_STATUSES.includes(event.status)) {
      return res.status(400).json({ message: "This event is closed" });
    }

    await deleteProof(proof);
    return res.status(200).json({ message: "Proof deleted" });
  } catch (error) {
    return handleControllerError(res, "Field proof delete", error);
  }
};

// ---------- PATCH /api/v1/field/events/:id/metrics ----------
// Body: { metricCount?, footfall?, increment? }  (increment: true for the "+10" buttons)

export const updateFieldMetrics = async (req: Request, res: Response): Promise<Response> => {
  try {
    const loaded = await loadFieldEvent(req, res, req.params.id);
    if (!loaded) return res;
    const { event, access } = loaded;

    if (!permissionsFor(access, event).canUpdateMetrics) {
      return res.status(403).json({ message: "Only checked-in crew or the campus POC can update the count" });
    }

    const body = req.body ?? {};
    const increment = body.increment === true;
    const update: Record<string, number> = {};
    for (const field of ["metricCount", "footfall"] as const) {
      if (body[field] === undefined) continue;
      const value = parseNumberInRange(body[field], increment ? -MAX_COUNT : 0, MAX_COUNT);
      if (value === null) return res.status(400).json({ message: `${field} must be a valid number` });
      update[field] = Math.round(value);
    }
    if (Object.keys(update).length === 0) return res.status(400).json({ message: "Send metricCount and/or footfall" });

    // Atomic, so several phones tapping "+" at once don't overwrite each other; never below zero
    const filter: Record<string, unknown> = { _id: event._id, status: { $in: ACTIVE_EVENT_STATUSES } };
    if (increment) {
      for (const [field, value] of Object.entries(update)) if (value < 0) filter[field] = { $gte: -value };
    }
    const updated = await EventModel.findOneAndUpdate(filter, increment ? { $inc: update } : { $set: update }, {
      returnDocument: "after",
      runValidators: true,
    });
    if (!updated) return res.status(400).json({ message: "Count can't go below zero" });

    return res.status(200).json({
      metricCount: updated.metricCount,
      footfall: updated.footfall,
      metricTarget: updated.metricTarget,
      metricPercent: updated.get("metricPercent"),
    });
  } catch (error) {
    return handleControllerError(res, "Field metrics", error);
  }
};

// ---------- PATCH /api/v1/field/events/:id/checklist/:itemId ----------
// Body: { done: true | false }  (Event Lead, Ground Manager or the campus POC)

export const updateFieldChecklist = async (req: Request, res: Response): Promise<Response> => {
  try {
    const loaded = await loadFieldEvent(req, res, req.params.id);
    if (!loaded) return res;
    const { event, access } = loaded;

    if (!permissionsFor(access, event).canUpdateChecklist) {
      return res.status(403).json({ message: "Only the Event Lead, Ground Manager or campus POC can tick the checklist" });
    }
    if (typeof req.body?.done !== "boolean") return res.status(400).json({ message: "done must be true or false" });

    const item = isValidId(req.params.itemId) ? event.checklist.id(req.params.itemId) : null;
    if (!item) return res.status(404).json({ message: "Checklist item not found" });

    item.done = req.body.done;
    if (req.body.done) {
      item.doneBy = new Types.ObjectId(req.user!.userId);
      item.doneAt = new Date();
    } else {
      item.set("doneBy", undefined);
      item.set("doneAt", undefined);
    }

    await event.save();
    return res.status(200).json({ message: "Checklist updated", checklist: event.checklist });
  } catch (error) {
    return handleControllerError(res, "Field checklist", error);
  }
};
