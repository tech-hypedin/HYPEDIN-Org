import type { Request, Response } from "express";
import { Types } from "mongoose";
import AssignmentModel, {
  ALLOWED_NEXT_ASSIGNMENT_STATUS,
  ASSIGNEE_TYPES,
  ASSIGNMENT_STATUS,
  CONFIRMED_ASSIGNMENT_STATUS,
  type AssigneeType,
  type AssignmentStatus,
  type IAssignment,
} from "../models/assignmentModel.js";
import EventModel, { type EventStatus, type IEvent } from "../models/eventModel.js";
import CampaignModel, { CREW_ROLES, type CrewRole } from "../models/campaignModel.js";
import VolunteerModel from "../models/volunteerModel.js";
import VendorModel, { VENDOR_SERVICES, type VendorService } from "../models/vendorModel.js";
import { accessibleCampaignIds, canAccessCampaign } from "../utils/campaignAccess.js";
import {
  handleControllerError,
  isValidId,
  nonEmptyString,
  parseNumberInRange,
  parsePagination,
  queryString,
} from "../utils/requestHelpers.js";

const DUPLICATE_MESSAGE = "Already booked: this person is on this event, or has another event that day";
const MAX_AMOUNT = 10_000_000;

// Crew can only be invited to events that haven't finished
const OPEN_EVENT_STATUSES: EventStatus[] = ["Scheduled", "Live"];
// Assignments that never turned into work can be deleted
const DELETABLE_STATUSES: AssignmentStatus[] = ["Invited", "Declined", "Cancelled"];
// Rate, quantity and allowance can change until the event is verified (payouts lock them later)
const LOCKED_EVENT_STATUSES: EventStatus[] = ["Verified"];

const isCrewRole = (value: unknown): value is CrewRole => CREW_ROLES.includes(value as CrewRole);
const isService = (value: unknown): value is VendorService => VENDOR_SERVICES.includes(value as VendorService);

const parseMoney = (value: unknown): number | null => {
  const amount = parseNumberInRange(value, 0, MAX_AMOUNT);
  return amount === null ? null : Math.round(amount * 100) / 100;
};

const POPULATE = [
  { path: "volunteer", select: "name phoneNumber city primaryRole ratingAverage" },
  { path: "vendor", select: "name phoneNumber city services ratingAverage" },
  {
    path: "event",
    select: "code date reportTime venue status campus",
    populate: { path: "campus", select: "name city" },
  },
];

// Loads an assignment the current user may work on, or sends 404 and returns null
const loadAssignment = async (req: Request, res: Response): Promise<IAssignment | null> => {
  const { id } = req.params;
  if (!isValidId(id)) {
    res.status(404).json({ message: "Assignment not found" });
    return null;
  }
  const assignment = await AssignmentModel.findById(id);
  if (!assignment || !canAccessCampaign(await accessibleCampaignIds(req), assignment.campaign)) {
    res.status(404).json({ message: "Assignment not found" });
    return null;
  }
  return assignment;
};

// Loads an event the current user may work on (for creating crew), or null
const loadAccessibleEvent = async (req: Request, eventId: unknown): Promise<IEvent | null> => {
  if (!isValidId(eventId)) return null;
  const event = await EventModel.findById(eventId);
  if (!event || !canAccessCampaign(await accessibleCampaignIds(req), event.campaign)) return null;
  return event;
};

// Another booking for this volunteer on the same day, e.g. "LOC-MUM-02", or null if free
const findClash = async (
  volunteerId: Types.ObjectId | string,
  date: Date,
  exceptAssignment?: Types.ObjectId
): Promise<string | null> => {
  const clash = await AssignmentModel.findOne({
    volunteer: volunteerId,
    date,
    isBooked: true,
    ...(exceptAssignment ? { _id: { $ne: exceptAssignment } } : {}),
  })
    .populate<{ event: { code: string } }>("event", "code")
    .lean();
  return clash ? clash.event?.code ?? "another event" : null;
};

// ---------- GET /api/v1/assignments ----------
// Query: ?event=&campaign=&volunteer=&vendor=&status=Confirmed&assigneeType=Volunteer&page=1&limit=50

export const listAssignments = async (req: Request, res: Response): Promise<Response> => {
  try {
    const allowed = await accessibleCampaignIds(req);
    const conditions: Record<string, unknown>[] = [];
    if (allowed !== null) conditions.push({ campaign: { $in: allowed } });

    for (const field of ["event", "campaign", "volunteer", "vendor"] as const) {
      const value = queryString(req.query[field]);
      if (!value) continue;
      if (!isValidId(value)) return res.status(400).json({ message: `Invalid ${field}` });
      conditions.push({ [field]: new Types.ObjectId(value) });
    }

    const status = queryString(req.query.status);
    if (status) {
      if (!ASSIGNMENT_STATUS.includes(status as AssignmentStatus)) {
        return res.status(400).json({ message: `Status must be one of: ${ASSIGNMENT_STATUS.join(", ")}` });
      }
      conditions.push({ status });
    }

    const assigneeType = queryString(req.query.assigneeType);
    if (assigneeType) {
      if (!ASSIGNEE_TYPES.includes(assigneeType as AssigneeType)) {
        return res.status(400).json({ message: "assigneeType must be Volunteer or Vendor" });
      }
      conditions.push({ assigneeType });
    }

    const filter = conditions.length ? { $and: conditions } : {};
    const { page, limit, skip } = parsePagination(req.query, 50, 200);

    const [assignments, total] = await Promise.all([
      AssignmentModel.find(filter)
        .sort({ date: 1, assigneeType: -1, role: 1, service: 1 })
        .skip(skip)
        .limit(limit)
        .populate(POPULATE),
      AssignmentModel.countDocuments(filter),
    ]);

    return res.status(200).json({
      assignments,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    return handleControllerError(res, "List assignments", error);
  }
};

// ---------- GET /api/v1/assignments/crew?event=<id> ----------
// The "Crew: 6/6 Confirmed" card: needed vs confirmed vs invited, per role

export const getCrewSummary = async (req: Request, res: Response): Promise<Response> => {
  try {
    const event = await loadAccessibleEvent(req, queryString(req.query.event));
    if (!event) return res.status(404).json({ message: "Event not found" });

    const campaign = await CampaignModel.findById(event.campaign).select("crewTemplate").lean();
    const rows = await AssignmentModel.aggregate<{ _id: { role: CrewRole; status: AssignmentStatus }; count: number }>([
      { $match: { event: event._id, assigneeType: "Volunteer" } },
      { $group: { _id: { role: "$role", status: "$status" }, count: { $sum: 1 } } },
    ]);

    const required = new Map<CrewRole, number>();
    for (const slot of campaign?.crewTemplate ?? []) required.set(slot.role, (required.get(slot.role) ?? 0) + slot.count);

    const roles = new Set<CrewRole>([...required.keys(), ...rows.map((row) => row._id.role)]);
    const slots = [...roles].map((role) => {
      const count = (statuses: AssignmentStatus[]) =>
        rows
          .filter((row) => row._id.role === role && statuses.includes(row._id.status))
          .reduce((sum, row) => sum + row.count, 0);
      return {
        role,
        required: required.get(role) ?? 0,
        confirmed: count(CONFIRMED_ASSIGNMENT_STATUS),
        invited: count(["Invited"]),
        declined: count(["Declined"]),
        noShow: count(["NoShow"]),
      };
    });

    const totals = slots.reduce(
      (sum, slot) => ({
        required: sum.required + slot.required,
        confirmed: sum.confirmed + slot.confirmed,
        invited: sum.invited + slot.invited,
      }),
      { required: 0, confirmed: 0, invited: 0 }
    );

    const vendors = await AssignmentModel.find({ event: event._id, assigneeType: "Vendor" })
      .select("vendor service status rate quantity allowance")
      .populate("vendor", "name phoneNumber");

    return res.status(200).json({
      event: { _id: event._id, code: event.code, status: event.status },
      label: `${totals.confirmed}/${totals.required}`,
      isFullyStaffed: slots.every((slot) => slot.confirmed >= slot.required),
      totals,
      slots,
      vendors,
    });
  } catch (error) {
    return handleControllerError(res, "Crew summary", error);
  }
};

// ---------- GET /api/v1/assignments/:id ----------

export const getAssignment = async (req: Request, res: Response): Promise<Response> => {
  try {
    const assignment = await loadAssignment(req, res);
    if (!assignment) return res;
    await assignment.populate([...POPULATE, { path: "assignedBy", select: "name" }, { path: "ratedBy", select: "name" }]);
    return res.status(200).json({ assignment });
  } catch (error) {
    return handleControllerError(res, "Get assignment", error);
  }
};

// ---------- POST /api/v1/assignments ----------
// Volunteer: { event, volunteer, role, rate?, quantity?, allowance?, notes? }
// Vendor:    { event, vendor, service, rate?, quantity?, allowance?, notes? }
// rate defaults to the volunteer's defaultDayRate / the vendor's dayRate.
// Someone who declined or was cancelled on this event is invited again on the same record.

export const createAssignment = async (req: Request, res: Response): Promise<Response> => {
  try {
    const body = req.body ?? {};

    const event = await loadAccessibleEvent(req, body.event);
    if (!event) return res.status(404).json({ message: "Event not found" });
    if (!OPEN_EVENT_STATUSES.includes(event.status)) {
      return res.status(400).json({ message: `Can't add crew to a ${event.status} event` });
    }

    if (Boolean(body.volunteer) === Boolean(body.vendor)) {
      return res.status(400).json({ message: "Send either a volunteer or a vendor" });
    }
    const assigneeType: AssigneeType = body.volunteer ? "Volunteer" : "Vendor";

    // Who, in which role, and their default rate
    let defaultRate: number | undefined;
    let kycVerified = false;
    let existing: IAssignment | null;
    const data: Record<string, unknown> = {};

    if (assigneeType === "Volunteer") {
      if (!isValidId(body.volunteer)) return res.status(400).json({ message: "Invalid volunteer" });
      if (!isCrewRole(body.role)) {
        return res.status(400).json({ message: `Role must be one of: ${CREW_ROLES.join(", ")}` });
      }
      const volunteer = await VolunteerModel.findById(body.volunteer).select(
        "name roleTags defaultDayRate isActive payoutDetails.kycStatus"
      );
      if (!volunteer || !volunteer.isActive) return res.status(400).json({ message: "Volunteer not found or hidden" });
      if (!volunteer.roleTags.includes(body.role)) {
        return res.status(400).json({ message: `${volunteer.name} isn't tagged for ${body.role}` });
      }

      const clash = await findClash(volunteer._id as Types.ObjectId, event.date);
      if (clash) return res.status(409).json({ message: `${volunteer.name} is already booked at ${clash} that day` });

      defaultRate = volunteer.defaultDayRate;
      kycVerified = volunteer.payoutDetails?.kycStatus === "Verified";
      data.volunteer = volunteer._id;
      data.role = body.role;
      existing = await AssignmentModel.findOne({ event: event._id, volunteer: volunteer._id });
    } else {
      if (!isValidId(body.vendor)) return res.status(400).json({ message: "Invalid vendor" });
      if (!isService(body.service)) {
        return res.status(400).json({ message: `Service must be one of: ${VENDOR_SERVICES.join(", ")}` });
      }
      const vendor = await VendorModel.findById(body.vendor).select("name services dayRate isActive payoutDetails.kycStatus");
      if (!vendor || !vendor.isActive) return res.status(400).json({ message: "Vendor not found or hidden" });
      if (!vendor.services.includes(body.service)) {
        return res.status(400).json({ message: `${vendor.name} doesn't offer ${body.service}` });
      }

      defaultRate = vendor.dayRate;
      kycVerified = vendor.payoutDetails?.kycStatus === "Verified";
      data.vendor = vendor._id;
      data.service = body.service;
      existing = await AssignmentModel.findOne({ event: event._id, vendor: vendor._id, service: body.service });
    }

    if (existing && !["Declined", "Cancelled"].includes(existing.status)) {
      return res.status(409).json({ message: "Already on this event's crew" });
    }

    // Money
    const rate = body.rate !== undefined && body.rate !== "" ? parseMoney(body.rate) : defaultRate ?? null;
    if (rate === null) return res.status(400).json({ message: "Rate is required (no default rate on file)" });

    let quantity = 1;
    if (body.quantity !== undefined) {
      const parsed = parseNumberInRange(body.quantity, 0, 100_000);
      if (parsed === null) return res.status(400).json({ message: "Quantity must be a positive number" });
      quantity = parsed;
    }

    let allowance = 0;
    if (body.allowance !== undefined && body.allowance !== "") {
      const parsed = parseMoney(body.allowance);
      if (parsed === null) return res.status(400).json({ message: "Allowance must be a positive amount" });
      allowance = parsed;
    }

    const notes = nonEmptyString(body.notes);
    const warning = kycVerified ? undefined : "KYC isn't verified yet. They can't be paid until it is.";

    // Re-invite on the old record
    if (existing) {
      existing.set({
        ...data,
        status: "Invited",
        rate,
        quantity,
        allowance,
        invitedAt: new Date(),
        assignedBy: req.user!.userId,
        respondedAt: undefined,
        declineReason: undefined,
      });
      if (notes) existing.notes = notes;
      await existing.save();
      await existing.populate(POPULATE);
      return res.status(200).json({ message: "Invited again", assignment: existing, warning });
    }

    const assignment = await AssignmentModel.create({
      ...data,
      event: event._id,
      campaign: event.campaign,
      date: event.date,
      assigneeType,
      rate,
      quantity,
      allowance,
      ...(notes ? { notes } : {}),
      assignedBy: req.user!.userId,
    });
    await assignment.populate(POPULATE);
    return res.status(201).json({ message: "Invited", assignment, warning });
  } catch (error) {
    return handleControllerError(res, "Create assignment", error, DUPLICATE_MESSAGE);
  }
};

// ---------- PATCH /api/v1/assignments/:id ----------
// Body: any of { role (volunteers), rate, quantity, allowance, notes }

export const updateAssignment = async (req: Request, res: Response): Promise<Response> => {
  try {
    const assignment = await loadAssignment(req, res);
    if (!assignment) return res;
    const body = req.body ?? {};

    const event = await EventModel.findById(assignment.event).select("status");
    if (event && LOCKED_EVENT_STATUSES.includes(event.status)) {
      return res.status(400).json({ message: "This event is verified. Its crew can't be changed." });
    }

    if (body.role !== undefined) {
      if (assignment.assigneeType !== "Volunteer") {
        return res.status(400).json({ message: "Only volunteers have a crew role" });
      }
      if (!isCrewRole(body.role)) {
        return res.status(400).json({ message: `Role must be one of: ${CREW_ROLES.join(", ")}` });
      }
      const volunteer = await VolunteerModel.findById(assignment.volunteer).select("name roleTags");
      if (volunteer && !volunteer.roleTags.includes(body.role)) {
        return res.status(400).json({ message: `${volunteer.name} isn't tagged for ${body.role}` });
      }
      assignment.role = body.role;
    }

    for (const field of ["rate", "allowance"] as const) {
      if (body[field] === undefined) continue;
      const value = parseMoney(body[field]);
      if (value === null) return res.status(400).json({ message: `${field} must be a positive amount` });
      assignment[field] = value;
    }

    if (body.quantity !== undefined) {
      const quantity = parseNumberInRange(body.quantity, 0, 100_000);
      if (quantity === null) return res.status(400).json({ message: "Quantity must be a positive number" });
      assignment.quantity = quantity;
    }

    if (body.notes !== undefined) {
      const notes = nonEmptyString(body.notes);
      if (notes) assignment.notes = notes;
      else assignment.set("notes", undefined);
    }

    await assignment.save();
    await assignment.populate(POPULATE);
    return res.status(200).json({ message: "Assignment updated", assignment });
  } catch (error) {
    return handleControllerError(res, "Update assignment", error, DUPLICATE_MESSAGE);
  }
};

// ---------- PATCH /api/v1/assignments/:id/status ----------
// Body: { status, reason?, location?: { lat, lng } }
// Office staff can record any step on someone's behalf (e.g. they confirmed on a call).

export const updateAssignmentStatus = async (req: Request, res: Response): Promise<Response> => {
  try {
    const assignment = await loadAssignment(req, res);
    if (!assignment) return res;
    const body = req.body ?? {};

    const next = body.status as AssignmentStatus;
    if (!ASSIGNMENT_STATUS.includes(next)) {
      return res.status(400).json({ message: `Status must be one of: ${ASSIGNMENT_STATUS.join(", ")}` });
    }
    if (!ALLOWED_NEXT_ASSIGNMENT_STATUS[assignment.status].includes(next)) {
      return res.status(400).json({ message: `Can't move from ${assignment.status} to ${next}` });
    }

    const event = await EventModel.findById(assignment.event).select("status");
    if (!event) return res.status(404).json({ message: "Event not found" });

    const now = new Date();
    const reason = nonEmptyString(body.reason);

    switch (next) {
      case "Confirmed":
        assignment.respondedAt = now;
        break;

      case "Declined":
        assignment.respondedAt = now;
        if (reason) assignment.declineReason = reason;
        break;

      case "Cancelled":
        if (!reason) return res.status(400).json({ message: "A reason is required to cancel" });
        assignment.declineReason = reason;
        break;

      case "Invited": {
        // Inviting again after a decline / cancel
        if (!OPEN_EVENT_STATUSES.includes(event.status)) {
          return res.status(400).json({ message: `Can't invite crew to a ${event.status} event` });
        }
        if (assignment.volunteer) {
          const clash = await findClash(assignment.volunteer, assignment.date, assignment._id as Types.ObjectId);
          if (clash) return res.status(409).json({ message: `Already booked at ${clash} that day` });
        }
        assignment.invitedAt = now;
        assignment.set("respondedAt", undefined);
        assignment.set("declineReason", undefined);
        break;
      }

      case "CheckedIn": {
        if (event.status !== "Live") {
          return res.status(400).json({ message: "Check-in opens when the event goes live" });
        }
        assignment.checkInAt = now;
        const lat = parseNumberInRange(body.location?.lat, -90, 90);
        const lng = parseNumberInRange(body.location?.lng, -180, 180);
        if (lat !== null && lng !== null) {
          assignment.checkInLocation = { type: "Point", coordinates: [lng, lat] };
        }
        break;
      }

      case "CheckedOut":
        if (event.status !== "Live" && event.status !== "ProofDue") {
          return res.status(400).json({ message: "Check-out is only possible while the event is live or awaiting proofs" });
        }
        assignment.checkOutAt = now;
        break;

      case "NoShow":
        if (event.status === "Scheduled" || event.status === "Cancelled") {
          return res.status(400).json({ message: "A no-show can only be marked once the event has started" });
        }
        break;
    }

    assignment.status = next;
    await assignment.save();

    // Keep the person's track record up to date
    if (next === "CheckedOut" || next === "NoShow") {
      const inc = next === "CheckedOut" ? { eventsCompleted: 1 } : { noShowCount: 1 };
      if (assignment.volunteer) await VolunteerModel.updateOne({ _id: assignment.volunteer }, { $inc: inc });
      else if (assignment.vendor && next === "CheckedOut") {
        await VendorModel.updateOne({ _id: assignment.vendor }, { $inc: inc });
      }
    }

    await assignment.populate(POPULATE);
    return res.status(200).json({ message: `Now ${next}`, assignment });
  } catch (error) {
    return handleControllerError(res, "Update assignment status", error, DUPLICATE_MESSAGE);
  }
};

// ---------- POST /api/v1/assignments/:id/rating ----------
// Body: { rating: 1-5, note? }  (once per assignment, after check-out)

export const rateAssignment = async (req: Request, res: Response): Promise<Response> => {
  try {
    const assignment = await loadAssignment(req, res);
    if (!assignment) return res;

    if (assignment.status !== "CheckedOut") {
      return res.status(400).json({ message: "Crew can be rated after they check out" });
    }
    if (assignment.rating) return res.status(409).json({ message: "Already rated" });

    const rating = parseNumberInRange(req.body?.rating, 1, 5);
    if (rating === null || !Number.isInteger(rating)) {
      return res.status(400).json({ message: "Rating must be a whole number from 1 to 5" });
    }

    // Add to the volunteer's / vendor's average
    const profile = assignment.volunteer
      ? await VolunteerModel.findById(assignment.volunteer)
      : await VendorModel.findById(assignment.vendor);
    if (profile) {
      profile.addRating(rating);
      await profile.save();
    }

    assignment.rating = rating;
    assignment.ratedBy = new Types.ObjectId(req.user!.userId);
    const note = nonEmptyString(req.body?.note);
    if (note) assignment.ratingNote = note;
    await assignment.save();

    return res.status(200).json({ message: "Rating saved", assignment });
  } catch (error) {
    return handleControllerError(res, "Rate assignment", error);
  }
};

// ---------- DELETE /api/v1/assignments/:id ----------
// Only invites that never turned into work (Invited / Declined / Cancelled)

export const deleteAssignment = async (req: Request, res: Response): Promise<Response> => {
  try {
    const assignment = await loadAssignment(req, res);
    if (!assignment) return res;

    if (!DELETABLE_STATUSES.includes(assignment.status)) {
      return res.status(400).json({ message: `A ${assignment.status} assignment can't be deleted. Cancel it instead.` });
    }

    await assignment.deleteOne();
    return res.status(200).json({ message: "Removed from crew" });
  } catch (error) {
    return handleControllerError(res, "Delete assignment", error);
  }
};
