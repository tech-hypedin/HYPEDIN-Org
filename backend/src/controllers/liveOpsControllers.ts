import type { Request, Response } from "express";
import { Types } from "mongoose";
import EventModel from "../models/eventModel.js";
import CampusModel from "../models/campusModel.js";
import AssignmentModel from "../models/assignmentModel.js";
import { accessibleCampaignIds, canAccessCampaign } from "../utils/campaignAccess.js";
import { handleControllerError, isValidId, queryString } from "../utils/requestHelpers.js";

// "2026-12-17" -> midnight UTC of that day (how event dates are stored)
const parseDay = (value: string): Date | null => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
};

const todayInIndia = (): string => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

type CrewCounts = { assigned: number; confirmed: number; onGround: number; checkedOut: number; noShow: number };
const emptyCrew = (): CrewCounts => ({ assigned: 0, confirmed: 0, onGround: 0, checkedOut: 0, noShow: 0 });

type PopulatedName = { _id: Types.ObjectId; name: string } | null | undefined;

// ---------- GET /api/v1/live-ops ----------
// Query: ?date=YYYY-MM-DD (default: today in India) &campaign= (optional)
// Everything the Live Operations map needs in one call: the day's events with campus
// coordinates and crew counts, a feed of check-ins / check-outs, and campuses per state.

export const getLiveOps = async (req: Request, res: Response): Promise<Response> => {
  try {
    const dateText = queryString(req.query.date) ?? todayInIndia();
    const day = parseDay(dateText);
    if (!day) return res.status(400).json({ message: "Date must be YYYY-MM-DD" });

    const allowed = await accessibleCampaignIds(req);
    const match: Record<string, unknown> = { date: day, status: { $ne: "Cancelled" } };
    if (allowed !== null) match.campaign = { $in: allowed };

    const campaign = queryString(req.query.campaign);
    if (campaign) {
      if (!isValidId(campaign)) return res.status(400).json({ message: "Invalid campaign" });
      if (!canAccessCampaign(allowed, campaign)) return res.status(404).json({ message: "Campaign not found" });
      match.campaign = new Types.ObjectId(campaign);
    }

    const [events, campusRows, cancelled] = await Promise.all([
      EventModel.find(match)
        .select("code status reportTime endTime venue metricType metricTarget metricCount footfall startedAt endedAt campaign campus")
        .sort({ reportTime: 1, code: 1 })
        .limit(500)
        .populate("campaign", "name code brand")
        .populate("campus", "name city state tier location")
        .lean(),
      CampusModel.aggregate<{ _id: string; count: number }>([
        { $match: { isActive: true } },
        { $group: { _id: "$state", count: { $sum: 1 } } },
      ]),
      EventModel.countDocuments({ ...match, status: "Cancelled" }),
    ]);

    const eventIds = events.map((event) => event._id);

    const [crewRows, feedRows] = await Promise.all([
      AssignmentModel.aggregate<{ _id: { event: Types.ObjectId; status: string }; count: number }>([
        { $match: { event: { $in: eventIds } } },
        { $group: { _id: { event: "$event", status: "$status" }, count: { $sum: 1 } } },
      ]),
      AssignmentModel.find({ event: { $in: eventIds }, checkInAt: { $exists: true } })
        .select("event assigneeType role service checkInAt checkOutAt volunteer vendor")
        .sort({ checkInAt: -1 })
        .limit(200)
        .populate("volunteer", "name")
        .populate("vendor", "name")
        .lean(),
    ]);

    // Crew counts per event
    const crew = new Map<string, CrewCounts>();
    for (const row of crewRows) {
      const key = String(row._id.event);
      const counts = crew.get(key) ?? emptyCrew();
      const { status } = row._id;
      if (["Invited", "Confirmed", "CheckedIn", "CheckedOut"].includes(status)) counts.assigned += row.count;
      if (["Confirmed", "CheckedIn", "CheckedOut"].includes(status)) counts.confirmed += row.count;
      if (status === "CheckedIn") counts.onGround += row.count;
      if (status === "CheckedOut") counts.checkedOut += row.count;
      if (status === "NoShow") counts.noShow += row.count;
      crew.set(key, counts);
    }

    // Newest check-ins and check-outs first
    const eventById = new Map(events.map((event) => [String(event._id), event]));
    const feed = feedRows
      .flatMap((row) => {
        const event = eventById.get(String(row.event));
        const campus = event?.campus as unknown as { name: string; city: string } | null;
        const person = (row.volunteer ?? row.vendor) as PopulatedName;
        const base = {
          assignment: String(row._id),
          name: person?.name ?? "Crew member",
          assigneeType: row.assigneeType,
          role: row.role ?? row.service ?? null,
          event: { _id: String(row.event), code: event?.code ?? "" },
          campus: campus ? `${campus.name}, ${campus.city}` : "",
        };
        const items: (typeof base & { kind: "CheckIn" | "CheckOut"; at: Date })[] = [];
        if (row.checkInAt) items.push({ ...base, kind: "CheckIn", at: row.checkInAt });
        if (row.checkOutAt) items.push({ ...base, kind: "CheckOut", at: row.checkOutAt });
        return items;
      })
      .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
      .slice(0, 40);

    const list = events.map((event) => ({ ...event, crew: crew.get(String(event._id)) ?? emptyCrew() }));
    const states = new Set(
      list.map((event) => (event.campus as unknown as { state?: string } | null)?.state).filter((state): state is string => !!state)
    );

    return res.status(200).json({
      date: dateText,
      serverTime: new Date().toISOString(),
      events: list,
      feed,
      campusesByState: Object.fromEntries(campusRows.filter((row) => row._id).map((row) => [row._id, row.count])),
      totals: {
        events: list.length,
        live: list.filter((event) => event.status === "Live").length,
        onGround: list.reduce((sum, event) => sum + event.crew.onGround, 0),
        states: states.size,
        cancelled,
      },
    });
  } catch (error) {
    return handleControllerError(res, "Live ops", error);
  }
};
