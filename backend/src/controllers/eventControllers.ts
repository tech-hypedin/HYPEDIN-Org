import type { Request, Response } from "express";
import { Types } from "mongoose";
import EventModel, {
  ALLOWED_NEXT_EVENT_STATUS,
  EVENT_STATUS,
  KIT_STATUS,
  METRIC_TYPES,
  NOC_STATUS,
  type EventStatus,
  type IEvent,
  type KitStatus,
  type MetricType,
  type NocStatus,
} from "../models/eventModel.js";
import CampaignModel from "../models/campaignModel.js";
import CampusModel from "../models/campusModel.js";
import PocModel from "../models/pocModel.js";
import AssignmentModel, { ACTIVE_ASSIGNMENT_STATUS } from "../models/assignmentModel.js";
import { accessibleCampaignIds, canAccessCampaign } from "../utils/campaignAccess.js";
import { getProofSummary } from "../utils/proofHelpers.js";
import { generatePayoutsForEvent } from "../utils/payoutHelpers.js";
import {
  escapeRegex,
  handleControllerError,
  isValidId,
  nonEmptyString,
  parseNumberInRange,
  parsePagination,
  queryString,
} from "../utils/requestHelpers.js";

const DUPLICATE_MESSAGE = "This campus already has an event on that date in this campaign";
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_COUNT = 10_000_000;

// Details (campus, date, venue, times) can only change before the event starts
const EDITABLE_STATUSES: EventStatus[] = ["Scheduled", "Cancelled"];
// The live counter can be updated while the event runs and while proofs are pending
const METRIC_STATUSES: EventStatus[] = ["Live", "ProofDue"];

// ---------- helpers ----------

const dayKey = (date: Date): string => date.toISOString().slice(0, 10);

// "2026-01-12" (or any date string) -> midnight UTC of that day
const parseEventDate = (value: unknown): Date | null => {
  if (typeof value !== "string" || !value.trim()) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  // Rejects dates like 2026-02-31 that JavaScript would roll over into March
  return Number.isNaN(date.getTime()) || dayKey(date) !== match[0] ? null : date;
};

// Loads an event the current user may work on, or sends 404 and returns null
const loadEvent = async (req: Request, res: Response): Promise<IEvent | null> => {
  const { id } = req.params;
  if (!isValidId(id)) {
    res.status(404).json({ message: "Event not found" });
    return null;
  }
  const event = await EventModel.findById(id);
  if (!event || !canAccessCampaign(await accessibleCampaignIds(req), event.campaign)) {
    res.status(404).json({ message: "Event not found" });
    return null;
  }
  return event;
};

// "Mumbai" -> "MUM", "Navi Mumbai" -> "NAV"
const cityPrefix = (city: string): string => {
  const letters = city.toUpperCase().replace(/[^A-Z]/g, "");
  return (letters.slice(0, 3) || "LOC").padEnd(3, "X");
};

// Next free code for this city in the campaign: LOC-MUM-01, LOC-MUM-02, ...
const nextEventCode = async (campaignId: Types.ObjectId, city: string): Promise<string> => {
  const prefix = `LOC-${cityPrefix(city)}-`;
  const existing = await EventModel.find({ campaign: campaignId, code: new RegExp(`^${prefix}\\d+$`) })
    .select("code")
    .lean();
  const highest = existing.reduce((max, event) => Math.max(max, Number(event.code.slice(prefix.length)) || 0), 0);
  return `${prefix}${String(highest + 1).padStart(2, "0")}`;
};

const isDuplicateKey = (error: unknown): error is { code: number; keyPattern?: Record<string, unknown> } =>
  typeof error === "object" && error !== null && "code" in error && error.code === 11000;

// The POC must belong to the event's campus and be active
const checkPoc = async (pocId: unknown, campusId: Types.ObjectId | string): Promise<string | null> => {
  if (!isValidId(pocId)) return "Invalid POC";
  const poc = await PocModel.findOne({ _id: pocId, campus: campusId, isActive: true }).select("_id").lean();
  return poc ? null : "The POC must be an active contact at this campus";
};

// What the event list and a newly created event show
const LIST_POPULATE = [
  { path: "campaign", select: "name code brand status" },
  { path: "campus", select: "name city state tier" },
  { path: "poc", select: "name phoneNumber designation" },
];

// ---------- GET /api/v1/events ----------
// Query: ?campaign=&campus=&status=Live&from=2026-01-01&to=2026-01-31&search=mum&page=1&limit=20

export const listEvents = async (req: Request, res: Response): Promise<Response> => {
  try {
    const allowed = await accessibleCampaignIds(req);
    const conditions: Record<string, unknown>[] = [];
    if (allowed !== null) conditions.push({ campaign: { $in: allowed } });

    const campaign = queryString(req.query.campaign);
    if (campaign) {
      if (!isValidId(campaign)) return res.status(400).json({ message: "Invalid campaign" });
      conditions.push({ campaign: new Types.ObjectId(campaign) });
    }

    const campus = queryString(req.query.campus);
    if (campus) {
      if (!isValidId(campus)) return res.status(400).json({ message: "Invalid campus" });
      conditions.push({ campus: new Types.ObjectId(campus) });
    }

    const status = queryString(req.query.status);
    if (status) {
      if (!EVENT_STATUS.includes(status as EventStatus)) {
        return res.status(400).json({ message: `Status must be one of: ${EVENT_STATUS.join(", ")}` });
      }
      conditions.push({ status });
    }

    const nocStatus = queryString(req.query.nocStatus);
    if (nocStatus) {
      if (!NOC_STATUS.includes(nocStatus as NocStatus)) {
        return res.status(400).json({ message: `NOC status must be one of: ${NOC_STATUS.join(", ")}` });
      }
      conditions.push({ nocStatus });
    }

    const fromRaw = queryString(req.query.from);
    const toRaw = queryString(req.query.to);
    const from = fromRaw ? parseEventDate(fromRaw) : null;
    const to = toRaw ? parseEventDate(toRaw) : null;
    if ((fromRaw && !from) || (toRaw && !to)) {
      return res.status(400).json({ message: "Dates must be YYYY-MM-DD" });
    }
    if (from || to) {
      conditions.push({ date: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } });
    }

    const search = queryString(req.query.search);
    if (search) {
      const pattern = new RegExp(escapeRegex(search), "i");
      conditions.push({ $or: [{ code: pattern }, { venue: pattern }] });
    }

    const filter = conditions.length ? { $and: conditions } : {};
    const { page, limit, skip } = parsePagination(req.query, 20, 100);

    const [events, total] = await Promise.all([
      EventModel.find(filter)
        .sort({ date: 1, reportTime: 1, code: 1 })
        .skip(skip)
        .limit(limit)
        .populate(LIST_POPULATE),
      EventModel.countDocuments(filter),
    ]);

    return res.status(200).json({
      events,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    return handleControllerError(res, "List events", error);
  }
};

// ---------- GET /api/v1/events/stats ----------
// Query: ?campaign= (optional). Counts by status, NOC pending, and today's events.

export const getEventStats = async (req: Request, res: Response): Promise<Response> => {
  try {
    const allowed = await accessibleCampaignIds(req);
    const match: Record<string, unknown> = {};
    if (allowed !== null) match.campaign = { $in: allowed };

    const campaign = queryString(req.query.campaign);
    if (campaign) {
      if (!isValidId(campaign)) return res.status(400).json({ message: "Invalid campaign" });
      if (!canAccessCampaign(allowed, campaign)) return res.status(404).json({ message: "Campaign not found" });
      match.campaign = new Types.ObjectId(campaign);
    }

    const today = parseEventDate(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));

    const [rows, nocPending, todayCount, totals] = await Promise.all([
      EventModel.aggregate<{ _id: EventStatus; count: number }>([
        { $match: match },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
      EventModel.countDocuments({ ...match, nocStatus: "Pending", status: { $ne: "Cancelled" } }),
      EventModel.countDocuments({ ...match, date: today }),
      EventModel.aggregate<{ _id: null; metricCount: number; footfall: number }>([
        { $match: { ...match, status: { $ne: "Cancelled" } } },
        { $group: { _id: null, metricCount: { $sum: "$metricCount" }, footfall: { $sum: "$footfall" } } },
      ]),
    ]);

    const byStatus = Object.fromEntries(EVENT_STATUS.map((status) => [status, 0])) as Record<EventStatus, number>;
    for (const row of rows) byStatus[row._id] = row.count;
    const total = Object.values(byStatus).reduce((sum, count) => sum + count, 0);

    return res.status(200).json({
      total,
      byStatus,
      nocPending,
      today: todayCount,
      metricCount: totals[0]?.metricCount ?? 0,
      footfall: totals[0]?.footfall ?? 0,
    });
  } catch (error) {
    return handleControllerError(res, "Event stats", error);
  }
};

// ---------- GET /api/v1/events/:id ----------

export const getEvent = async (req: Request, res: Response): Promise<Response> => {
  try {
    const event = await loadEvent(req, res);
    if (!event) return res;
    await event.populate([
      { path: "campaign", select: "name code brand status startDate endDate" },
      { path: "campus", select: "name city state tier address location" },
      { path: "poc", select: "name phoneNumber whatsappNumber designation" },
      { path: "createdBy", select: "name" },
      { path: "verifiedBy", select: "name" },
      { path: "checklist.doneBy", select: "name" },
    ]);
    return res.status(200).json({ event });
  } catch (error) {
    return handleControllerError(res, "Get event", error);
  }
};

// ---------- POST /api/v1/events ----------
// Body: { campaign, campus, date: "2026-01-12", venue, reportTime?, endTime?, poc?,
//         nocStatus?, metricType?, metricTarget?, checklist?: string[], notes? }

export const createEvent = async (req: Request, res: Response): Promise<Response> => {
  try {
    const body = req.body ?? {};

    if (!isValidId(body.campaign) || !isValidId(body.campus)) {
      return res.status(400).json({ message: "Campaign and campus are required" });
    }

    const allowed = await accessibleCampaignIds(req);
    const campaign = await CampaignModel.findById(body.campaign).select("status startDate endDate");
    if (!campaign || !canAccessCampaign(allowed, campaign._id as Types.ObjectId)) {
      return res.status(404).json({ message: "Campaign not found" });
    }
    if (campaign.status === "Completed") {
      return res.status(400).json({ message: "Can't add events to a completed campaign" });
    }

    const campus = await CampusModel.findById(body.campus).select("city isActive");
    if (!campus || !campus.isActive) {
      return res.status(400).json({ message: "Campus not found or hidden" });
    }

    const date = parseEventDate(body.date);
    if (!date) return res.status(400).json({ message: "A valid date (YYYY-MM-DD) is required" });
    if (dayKey(date) < dayKey(campaign.startDate) || dayKey(date) > dayKey(campaign.endDate)) {
      return res.status(400).json({
        message: `Date must be within the campaign (${dayKey(campaign.startDate)} to ${dayKey(campaign.endDate)})`,
      });
    }

    const venue = nonEmptyString(body.venue);
    if (!venue) return res.status(400).json({ message: "Venue is required" });

    const data: Record<string, unknown> = {
      campaign: campaign._id,
      campus: campus._id,
      date,
      venue,
      createdBy: req.user!.userId,
    };

    for (const field of ["reportTime", "endTime"] as const) {
      if (body[field] !== undefined && body[field] !== "") {
        if (typeof body[field] !== "string" || !TIME_PATTERN.test(body[field])) {
          return res.status(400).json({ message: `${field} must be HH:MM (24-hour)` });
        }
        data[field] = body[field];
      }
    }

    if (body.poc) {
      const pocError = await checkPoc(body.poc, campus._id as Types.ObjectId);
      if (pocError) return res.status(400).json({ message: pocError });
      data.poc = body.poc;
    }

    if (body.nocStatus !== undefined) {
      if (!NOC_STATUS.includes(body.nocStatus)) {
        return res.status(400).json({ message: `NOC status must be one of: ${NOC_STATUS.join(", ")}` });
      }
      data.nocStatus = body.nocStatus;
    }

    if (body.metricType !== undefined) {
      if (!METRIC_TYPES.includes(body.metricType)) {
        return res.status(400).json({ message: `Metric must be one of: ${METRIC_TYPES.join(", ")}` });
      }
      data.metricType = body.metricType;
    }

    if (body.metricTarget !== undefined && body.metricTarget !== null && body.metricTarget !== "") {
      const target = parseNumberInRange(body.metricTarget, 0, MAX_COUNT);
      if (target === null) return res.status(400).json({ message: "Metric target must be a positive number" });
      data.metricTarget = Math.round(target);
    }

    // Optional custom checklist (list of labels); otherwise the model's default is used
    if (body.checklist !== undefined) {
      if (!Array.isArray(body.checklist) || !body.checklist.every((label: unknown) => nonEmptyString(label))) {
        return res.status(400).json({ message: "Checklist must be a list of item names" });
      }
      data.checklist = body.checklist.map((label: string) => ({ label: label.trim() }));
    }

    const notes = nonEmptyString(body.notes);
    if (notes) data.notes = notes;

    // Two people creating events in the same city at once can pick the same code: retry
    for (let attempt = 0; attempt < 3; attempt++) {
      data.code = await nextEventCode(campaign._id as Types.ObjectId, campus.city);
      try {
        const event = await EventModel.create(data);
        await event.populate(LIST_POPULATE);
        return res.status(201).json({ message: "Event created", event });
      } catch (error) {
        if (isDuplicateKey(error) && error.keyPattern && "code" in error.keyPattern) continue;
        return handleControllerError(res, "Create event", error, DUPLICATE_MESSAGE);
      }
    }
    return res.status(409).json({ message: "Couldn't assign a location code. Please try again." });
  } catch (error) {
    return handleControllerError(res, "Create event", error, DUPLICATE_MESSAGE);
  }
};

// ---------- PATCH /api/v1/events/:id ----------
// Body: any of { campus, date, venue, reportTime, endTime, poc, metricType, metricTarget, notes }
// Send "" or null to clear endTime, poc, metricTarget or notes.

export const updateEvent = async (req: Request, res: Response): Promise<Response> => {
  try {
    const event = await loadEvent(req, res);
    if (!event) return res;
    const body = req.body ?? {};

    const editable = EDITABLE_STATUSES.includes(event.status);
    const detailFields = ["campus", "date", "venue", "reportTime", "endTime"];
    if (!editable && detailFields.some((field) => body[field] !== undefined)) {
      return res.status(400).json({ message: "Campus, date, venue and times can't change once the event has started" });
    }

    const clear = (value: unknown): boolean => value === null || value === "";
    let dateChanged = false;

    if (body.campus !== undefined) {
      if (!isValidId(body.campus)) return res.status(400).json({ message: "Invalid campus" });
      if (!event.campus.equals(body.campus)) {
        const campus = await CampusModel.findById(body.campus).select("city isActive");
        if (!campus || !campus.isActive) return res.status(400).json({ message: "Campus not found or hidden" });
        event.campus = campus._id as Types.ObjectId;
        // The old POC belongs to the old campus
        if (body.poc === undefined) event.set("poc", undefined);
        // Keep the code in step with the new city
        if (!event.code.startsWith(`LOC-${cityPrefix(campus.city)}-`)) {
          event.code = await nextEventCode(event.campaign, campus.city);
        }
      }
    }

    if (body.date !== undefined) {
      const date = parseEventDate(body.date);
      if (!date) return res.status(400).json({ message: "Date must be YYYY-MM-DD" });
      const campaign = await CampaignModel.findById(event.campaign).select("startDate endDate");
      if (campaign && (dayKey(date) < dayKey(campaign.startDate) || dayKey(date) > dayKey(campaign.endDate))) {
        return res.status(400).json({
          message: `Date must be within the campaign (${dayKey(campaign.startDate)} to ${dayKey(campaign.endDate)})`,
        });
      }
      // Crew move with the event: make sure none of them is booked elsewhere on the new day
      if (dayKey(date) !== dayKey(event.date)) {
        const crew = await AssignmentModel.find({ event: event._id, isBooked: true, volunteer: { $exists: true } })
          .select("volunteer")
          .lean();
        const clashes = await AssignmentModel.countDocuments({
          volunteer: { $in: crew.flatMap((item) => (item.volunteer ? [item.volunteer] : [])) },
          date,
          isBooked: true,
          event: { $ne: event._id },
        });
        if (clashes > 0) {
          return res.status(409).json({
            message: `${clashes} crew member(s) are already booked elsewhere on that day. Change their assignments first.`,
          });
        }
        dateChanged = true;
      }
      event.date = date;
    }

    if (body.venue !== undefined) {
      const venue = nonEmptyString(body.venue);
      if (!venue) return res.status(400).json({ message: "Venue can't be empty" });
      event.venue = venue;
    }

    if (body.reportTime !== undefined) {
      if (typeof body.reportTime !== "string" || !TIME_PATTERN.test(body.reportTime)) {
        return res.status(400).json({ message: "Report time must be HH:MM (24-hour)" });
      }
      event.reportTime = body.reportTime;
    }

    if (body.endTime !== undefined) {
      if (clear(body.endTime)) event.set("endTime", undefined);
      else if (typeof body.endTime !== "string" || !TIME_PATTERN.test(body.endTime)) {
        return res.status(400).json({ message: "End time must be HH:MM (24-hour)" });
      } else event.endTime = body.endTime;
    }

    if (body.poc !== undefined) {
      if (clear(body.poc)) event.set("poc", undefined);
      else {
        const pocError = await checkPoc(body.poc, event.campus);
        if (pocError) return res.status(400).json({ message: pocError });
        event.poc = new Types.ObjectId(String(body.poc));
      }
    }

    if (body.metricType !== undefined) {
      if (!METRIC_TYPES.includes(body.metricType)) {
        return res.status(400).json({ message: `Metric must be one of: ${METRIC_TYPES.join(", ")}` });
      }
      event.metricType = body.metricType as MetricType;
    }

    if (body.metricTarget !== undefined) {
      if (clear(body.metricTarget)) event.set("metricTarget", undefined);
      else {
        const target = parseNumberInRange(body.metricTarget, 0, MAX_COUNT);
        if (target === null) return res.status(400).json({ message: "Metric target must be a positive number" });
        event.metricTarget = Math.round(target);
      }
    }

    if (body.notes !== undefined) {
      const notes = nonEmptyString(body.notes);
      if (notes) event.notes = notes;
      else event.set("notes", undefined);
    }

    await event.save();
    // Assignments carry a copy of the date (used to stop double booking)
    if (dateChanged) await AssignmentModel.updateMany({ event: event._id }, { $set: { date: event.date } });
    return res.status(200).json({ message: "Event updated", event });
  } catch (error) {
    return handleControllerError(res, "Update event", error, DUPLICATE_MESSAGE);
  }
};

// ---------- PATCH /api/v1/events/:id/status ----------
// Body: { status, reason? }  (reason is required to cancel)

export const updateEventStatus = async (req: Request, res: Response): Promise<Response> => {
  try {
    const event = await loadEvent(req, res);
    if (!event) return res;

    const next = req.body?.status as EventStatus;
    if (!EVENT_STATUS.includes(next)) {
      return res.status(400).json({ message: `Status must be one of: ${EVENT_STATUS.join(", ")}` });
    }
    if (!ALLOWED_NEXT_EVENT_STATUS[event.status].includes(next)) {
      return res.status(400).json({ message: `Can't move an event from ${event.status} to ${next}` });
    }

    const now = new Date();
    switch (next) {
      case "Live":
        if (event.nocStatus === "Pending" || event.nocStatus === "Rejected") {
          return res.status(400).json({ message: "The campus NOC must be approved (or not required) before going live" });
        }
        event.startedAt = now;
        break;
      case "ProofDue":
        // From Live: the event just ended. From Completed: proofs were sent back.
        if (event.status === "Live") event.endedAt = now;
        break;
      case "Completed": {
        // The minimum proofs (PROOF_REQUIREMENTS) must be in first
        const summary = await getProofSummary(event._id as Types.ObjectId);
        if (!summary.allRequirementsMet) {
          return res.status(400).json({ message: `Proofs still needed: ${summary.missing.join(", ")}`, summary });
        }
        break;
      }
      case "Verified":
        // Only Admins verify, because it unlocks payouts
        if (req.user?.role !== "Admin") {
          return res.status(403).json({ message: "Only an Admin can verify an event" });
        }
        event.verifiedBy = new Types.ObjectId(req.user.userId);
        event.verifiedAt = now;
        break;
      case "Cancelled": {
        const reason = nonEmptyString(req.body?.reason);
        if (!reason) return res.status(400).json({ message: "A reason is required to cancel an event" });
        event.cancelReason = reason;
        break;
      }
      case "Scheduled":
        // Re-opening a cancelled event
        event.set("cancelReason", undefined);
        break;
    }

    event.status = next;
    await event.save();

    // Verifying the event creates a Pending payout for everyone who checked out
    if (next === "Verified") {
      const payouts = await generatePayoutsForEvent(event._id as Types.ObjectId, req.user!.userId);
      return res.status(200).json({ message: `Event is now Verified. ${payouts.created} payout(s) created.`, event, payouts });
    }

    // Cancelling the event cancels everyone who hadn't started work, and frees their day
    if (next === "Cancelled") {
      await AssignmentModel.updateMany(
        { event: event._id, status: { $in: ["Invited", "Confirmed"] } },
        { $set: { status: "Cancelled", isBooked: false, declineReason: "Event cancelled" } }
      );
    }

    return res.status(200).json({ message: `Event is now ${next}`, event });
  } catch (error) {
    return handleControllerError(res, "Update event status", error, DUPLICATE_MESSAGE);
  }
};

// ---------- PATCH /api/v1/events/:id/noc ----------
// Body: { nocStatus, note? }

export const updateEventNoc = async (req: Request, res: Response): Promise<Response> => {
  try {
    const event = await loadEvent(req, res);
    if (!event) return res;

    const nocStatus = req.body?.nocStatus as NocStatus;
    if (!NOC_STATUS.includes(nocStatus)) {
      return res.status(400).json({ message: `NOC status must be one of: ${NOC_STATUS.join(", ")}` });
    }
    if (!EDITABLE_STATUSES.includes(event.status)) {
      return res.status(400).json({ message: "The NOC can't change once the event has started" });
    }

    const note = nonEmptyString(req.body?.note);
    if (nocStatus === "Rejected" && !note) {
      return res.status(400).json({ message: "Add a note explaining why the NOC was rejected" });
    }

    event.nocStatus = nocStatus;
    if (note) event.nocNote = note;
    else if (req.body?.note !== undefined) event.set("nocNote", undefined);

    await event.save();
    return res.status(200).json({ message: "NOC updated", event });
  } catch (error) {
    return handleControllerError(res, "Update event NOC", error);
  }
};

// ---------- PATCH /api/v1/events/:id/metrics ----------
// Body: { metricCount?, footfall?, increment? }
// increment: true adds to the current numbers instead of replacing them (for the "+50" buttons)

export const updateEventMetrics = async (req: Request, res: Response): Promise<Response> => {
  try {
    const event = await loadEvent(req, res);
    if (!event) return res;

    if (!METRIC_STATUSES.includes(event.status)) {
      return res.status(400).json({ message: "Numbers can only be updated while the event is live or awaiting proofs" });
    }

    const body = req.body ?? {};
    const increment = body.increment === true;
    const min = increment ? -MAX_COUNT : 0;
    const update: Record<string, number> = {};

    for (const field of ["metricCount", "footfall"] as const) {
      if (body[field] === undefined) continue;
      const value = parseNumberInRange(body[field], min, MAX_COUNT);
      if (value === null) return res.status(400).json({ message: `${field} must be a valid number` });
      update[field] = Math.round(value);
    }
    if (Object.keys(update).length === 0) {
      return res.status(400).json({ message: "Send metricCount and/or footfall" });
    }

    // Atomic, so two people tapping "+" at once don't overwrite each other
    const filter: Record<string, unknown> = { _id: event._id, status: { $in: METRIC_STATUSES } };
    if (increment) {
      // Never let a count drop below zero
      for (const [field, value] of Object.entries(update)) {
        if (value < 0) filter[field] = { $gte: -value };
      }
    }

    const updated = await EventModel.findOneAndUpdate(filter, increment ? { $inc: update } : { $set: update }, {
      returnDocument: "after",
      runValidators: true,
    });
    if (!updated) return res.status(400).json({ message: "Count can't go below zero" });

    return res.status(200).json({
      message: "Numbers updated",
      metricCount: updated.metricCount,
      footfall: updated.footfall,
      metricPercent: updated.get("metricPercent"),
    });
  } catch (error) {
    return handleControllerError(res, "Update event metrics", error);
  }
};

// ---------- Checklist ----------
// POST   /api/v1/events/:id/checklist            { label }
// PATCH  /api/v1/events/:id/checklist/:itemId    { done?, label? }
// DELETE /api/v1/events/:id/checklist/:itemId

const isClosed = (event: IEvent): boolean => event.status === "Verified" || event.status === "Cancelled";

export const addChecklistItem = async (req: Request, res: Response): Promise<Response> => {
  try {
    const event = await loadEvent(req, res);
    if (!event) return res;
    if (isClosed(event)) return res.status(400).json({ message: `This event is ${event.status}` });

    const label = nonEmptyString(req.body?.label);
    if (!label) return res.status(400).json({ message: "Item name is required" });
    if (event.checklist.some((item) => item.label.toLowerCase() === label.toLowerCase())) {
      return res.status(409).json({ message: "This item is already on the checklist" });
    }
    if (event.checklist.length >= 30) {
      return res.status(400).json({ message: "A checklist can have at most 30 items" });
    }

    event.checklist.push({ label });
    await event.save();
    return res.status(201).json({ message: "Item added", checklist: event.checklist });
  } catch (error) {
    return handleControllerError(res, "Add checklist item", error);
  }
};

export const updateChecklistItem = async (req: Request, res: Response): Promise<Response> => {
  try {
    const event = await loadEvent(req, res);
    if (!event) return res;
    if (isClosed(event)) return res.status(400).json({ message: `This event is ${event.status}` });

    const item = isValidId(req.params.itemId) ? event.checklist.id(req.params.itemId) : null;
    if (!item) return res.status(404).json({ message: "Checklist item not found" });

    const body = req.body ?? {};
    if (body.label !== undefined) {
      const label = nonEmptyString(body.label);
      if (!label) return res.status(400).json({ message: "Item name can't be empty" });
      item.label = label;
    }

    if (body.done !== undefined) {
      if (typeof body.done !== "boolean") return res.status(400).json({ message: "done must be true or false" });
      item.done = body.done;
      if (body.done) {
        item.doneBy = new Types.ObjectId(req.user!.userId);
        item.doneAt = new Date();
      } else {
        item.set("doneBy", undefined);
        item.set("doneAt", undefined);
      }
    }

    await event.save();
    return res.status(200).json({ message: "Checklist updated", checklist: event.checklist });
  } catch (error) {
    return handleControllerError(res, "Update checklist item", error);
  }
};

export const removeChecklistItem = async (req: Request, res: Response): Promise<Response> => {
  try {
    const event = await loadEvent(req, res);
    if (!event) return res;
    if (isClosed(event)) return res.status(400).json({ message: `This event is ${event.status}` });

    const item = isValidId(req.params.itemId) ? event.checklist.id(req.params.itemId) : null;
    if (!item) return res.status(404).json({ message: "Checklist item not found" });

    item.deleteOne();
    await event.save();
    return res.status(200).json({ message: "Item removed", checklist: event.checklist });
  } catch (error) {
    return handleControllerError(res, "Remove checklist item", error);
  }
};

// ---------- Kit / inventory ----------
// POST   /api/v1/events/:id/inventory            { item, quantity?, status? }
// PATCH  /api/v1/events/:id/inventory/:itemId    { item?, quantity?, status? }
// DELETE /api/v1/events/:id/inventory/:itemId

const parseKitFields = (
  body: Record<string, unknown>,
  requireItem: boolean
): { error: string } | { item?: string; quantity?: number; status?: KitStatus } => {
  const result: { item?: string; quantity?: number; status?: KitStatus } = {};

  if (body.item !== undefined || requireItem) {
    const item = nonEmptyString(body.item);
    if (!item) return { error: "Item name is required" };
    result.item = item;
  }
  if (body.quantity !== undefined) {
    const quantity = parseNumberInRange(body.quantity, 1, 100_000);
    if (quantity === null || !Number.isInteger(quantity)) return { error: "Quantity must be a whole number of 1 or more" };
    result.quantity = quantity;
  }
  if (body.status !== undefined) {
    if (!KIT_STATUS.includes(body.status as KitStatus)) {
      return { error: `Kit status must be one of: ${KIT_STATUS.join(", ")}` };
    }
    result.status = body.status as KitStatus;
  }
  return result;
};

export const addInventoryItem = async (req: Request, res: Response): Promise<Response> => {
  try {
    const event = await loadEvent(req, res);
    if (!event) return res;
    if (isClosed(event)) return res.status(400).json({ message: `This event is ${event.status}` });

    const fields = parseKitFields(req.body ?? {}, true);
    if ("error" in fields) return res.status(400).json({ message: fields.error });
    if (event.inventory.some((kit) => kit.item.toLowerCase() === fields.item!.toLowerCase())) {
      return res.status(409).json({ message: "This item is already in the kit list" });
    }

    event.inventory.push(fields);
    await event.save();
    return res.status(201).json({ message: "Item added", inventory: event.inventory });
  } catch (error) {
    return handleControllerError(res, "Add kit item", error);
  }
};

export const updateInventoryItem = async (req: Request, res: Response): Promise<Response> => {
  try {
    const event = await loadEvent(req, res);
    if (!event) return res;
    // Kit can still be marked Returned after verification, but not on a cancelled event
    if (event.status === "Cancelled") return res.status(400).json({ message: "This event is Cancelled" });

    const kit = isValidId(req.params.itemId) ? event.inventory.id(req.params.itemId) : null;
    if (!kit) return res.status(404).json({ message: "Kit item not found" });

    const fields = parseKitFields(req.body ?? {}, false);
    if ("error" in fields) return res.status(400).json({ message: fields.error });
    if (fields.item !== undefined) kit.item = fields.item;
    if (fields.quantity !== undefined) kit.quantity = fields.quantity;
    if (fields.status !== undefined) kit.status = fields.status;

    await event.save();
    return res.status(200).json({ message: "Kit updated", inventory: event.inventory });
  } catch (error) {
    return handleControllerError(res, "Update kit item", error);
  }
};

export const removeInventoryItem = async (req: Request, res: Response): Promise<Response> => {
  try {
    const event = await loadEvent(req, res);
    if (!event) return res;
    if (isClosed(event)) return res.status(400).json({ message: `This event is ${event.status}` });

    const kit = isValidId(req.params.itemId) ? event.inventory.id(req.params.itemId) : null;
    if (!kit) return res.status(404).json({ message: "Kit item not found" });

    kit.deleteOne();
    await event.save();
    return res.status(200).json({ message: "Item removed", inventory: event.inventory });
  } catch (error) {
    return handleControllerError(res, "Remove kit item", error);
  }
};

// ---------- DELETE /api/v1/events/:id ----------
// Only events that never ran (Scheduled or Cancelled) can be deleted. Use Cancel otherwise.

export const deleteEvent = async (req: Request, res: Response): Promise<Response> => {
  try {
    const event = await loadEvent(req, res);
    if (!event) return res;

    if (!EDITABLE_STATUSES.includes(event.status)) {
      return res.status(400).json({ message: "Only scheduled or cancelled events can be deleted" });
    }
    const activeCrew = await AssignmentModel.countDocuments({
      event: event._id,
      status: { $in: ACTIVE_ASSIGNMENT_STATUS },
    });
    if (activeCrew > 0) {
      return res.status(400).json({ message: `${activeCrew} crew member(s) are on this event. Cancel or remove them first.` });
    }

    // Declined / cancelled invites go with the event
    await AssignmentModel.deleteMany({ event: event._id });
    await event.deleteOne();
    return res.status(200).json({ message: "Event deleted" });
  } catch (error) {
    return handleControllerError(res, "Delete event", error);
  }
};
