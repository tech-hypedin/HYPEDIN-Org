import type { Request, Response } from "express";
import mongoose, { Types } from "mongoose";
import CampaignModel, {
  CAMPAIGN_STATUS,
  CAMPAIGN_TIERS,
  CREW_ROLES,
  DEFAULT_CREW_TEMPLATE,
  type CampaignStatus,
  type CampaignTier,
  type ICrewSlot,
} from "../models/campaignModel.js";
import UserModel from "../models/userModel.js";
import EventModel from "../models/eventModel.js";

// Which status can move to which
const ALLOWED_NEXT_STATUS: Record<CampaignStatus, CampaignStatus[]> = {
  Setup: ["Upcoming", "Live"],
  Upcoming: ["Setup", "Live"],
  Live: ["Completed"],
  Completed: [],
};

// ---------- helpers ----------

const queryString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

const nonEmptyString = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Accepts 1500000, "1500000" or "₹15,00,000"
const parseAmount = (value: unknown): number | null => {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value === "string" && value.trim()) {
    const amount = Number(value.replace(/[₹,\s]/g, ""));
    return Number.isFinite(amount) && amount >= 0 ? amount : null;
  }
  return null;
};

const parseDate = (value: unknown): Date | null => {
  if (typeof value !== "string" && !(value instanceof Date)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const parseCrewTemplate = (value: unknown): ICrewSlot[] | null => {
  if (!Array.isArray(value) || value.length === 0) return null;

  const slots: ICrewSlot[] = [];
  for (const item of value) {
    if (!item || !CREW_ROLES.includes(item.role) || !Number.isInteger(item.count) || item.count < 1) {
      return null;
    }
    slots.push({ role: item.role, count: item.count });
  }
  return slots;
};

// ["mh", " KA ", "mh"] -> ["MH", "KA"]
const parseStates = (value: unknown): string[] | null => {
  if (!Array.isArray(value)) return null;
  if (!value.every((state) => typeof state === "string")) return null;
  return [...new Set(value.map((state: string) => state.trim().toUpperCase()).filter(Boolean))];
};

// Every id must be an active user with the Manager role
const parseManagers = async (value: unknown): Promise<Types.ObjectId[] | null> => {
  if (!Array.isArray(value)) return null;

  const ids = [...new Set(value.map(String))];
  if (!ids.every((id) => mongoose.isValidObjectId(id))) return null;
  if (ids.length === 0) return [];

  const found = await UserModel.countDocuments({ _id: { $in: ids }, role: "Manager", isActive: true });
  return found === ids.length ? ids.map((id) => new Types.ObjectId(id)) : null;
};

// Managers only see campaigns they're assigned to
const scopeFilter = (req: Request): Record<string, unknown> =>
  req.user?.role === "Manager" ? { managers: new Types.ObjectId(req.user.userId) } : {};

const findCampaign = (req: Request, id: unknown) => {
  if (typeof id !== "string" || !mongoose.isValidObjectId(id)) return null;
  return CampaignModel.findOne({ _id: id, ...scopeFilter(req) });
};

const handleError = (res: Response, where: string, error: unknown): Response => {
  if (error instanceof mongoose.Error.ValidationError) {
    const first = Object.values(error.errors)[0];
    return res.status(400).json({ message: first?.message ?? "Invalid campaign data" });
  }
  if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
    return res.status(409).json({ message: "A campaign with this code already exists" });
  }
  console.error(`${where} error:`, error);
  return res.status(500).json({ message: "Something went wrong. Please try again." });
};

// ---------- GET /api/v1/campaigns ----------
// Query: ?status=Live&tier=Tier1&search=thums&page=1&limit=12

export const listCampaigns = async (req: Request, res: Response): Promise<Response> => {
  try {
    const filter: Record<string, unknown> = { ...scopeFilter(req) };

    const status = queryString(req.query.status);
    if (status) {
      if (!CAMPAIGN_STATUS.includes(status as CampaignStatus)) {
        return res.status(400).json({ message: `Status must be one of: ${CAMPAIGN_STATUS.join(", ")}` });
      }
      filter.status = status;
    }

    const tier = queryString(req.query.tier);
    if (tier) {
      if (!CAMPAIGN_TIERS.includes(tier as CampaignTier)) {
        return res.status(400).json({ message: `Tier must be one of: ${CAMPAIGN_TIERS.join(", ")}` });
      }
      filter.tier = tier;
    }

    const search = queryString(req.query.search);
    if (search) {
      const pattern = new RegExp(escapeRegex(search), "i");
      filter.$or = [{ name: pattern }, { brand: pattern }, { code: pattern }];
    }

    const page = Math.max(1, Number.parseInt(queryString(req.query.page) ?? "1", 10) || 1);
    const limit = Math.min(50, Math.max(1, Number.parseInt(queryString(req.query.limit) ?? "12", 10) || 12));

    const [campaigns, total] = await Promise.all([
      CampaignModel.find(filter)
        .sort({ startDate: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("managers", "name email"),
      CampaignModel.countDocuments(filter),
    ]);

    return res.status(200).json({
      campaigns,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    return handleError(res, "List campaigns", error);
  }
};

// ---------- GET /api/v1/campaigns/stats ----------

export const getCampaignStats = async (req: Request, res: Response): Promise<Response> => {
  try {
    const rows = await CampaignModel.aggregate<{ _id: CampaignStatus; count: number }>([
      { $match: scopeFilter(req) },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]);

    const byStatus = Object.fromEntries(CAMPAIGN_STATUS.map((status) => [status, 0])) as Record<
      CampaignStatus,
      number
    >;
    for (const row of rows) byStatus[row._id] = row.count;

    const total = Object.values(byStatus).reduce((sum, count) => sum + count, 0);
    return res.status(200).json({ total, byStatus });
  } catch (error) {
    return handleError(res, "Campaign stats", error);
  }
};

// ---------- GET /api/v1/campaigns/:id ----------

export const getCampaign = async (req: Request, res: Response): Promise<Response> => {
  try {
    const campaign = await findCampaign(req, req.params.id)
      ?.populate("managers", "name email")
      .populate("createdBy", "name email");

    if (!campaign) return res.status(404).json({ message: "Campaign not found" });
    return res.status(200).json({ campaign });
  } catch (error) {
    return handleError(res, "Get campaign", error);
  }
};

// ---------- POST /api/v1/campaigns ----------
// Body: { name, code, brand, tier, startDate, endDate, budgetAllocated,
//         targetStates, useDefaultCrew, crewTemplate, managers }

export const createCampaign = async (req: Request, res: Response): Promise<Response> => {
  try {
    const body = req.body ?? {};

    const name = nonEmptyString(body.name);
    const code = nonEmptyString(body.code);
    const brand = nonEmptyString(body.brand);
    if (!name || !code || !brand) {
      return res.status(400).json({ message: "Name, code and brand are required" });
    }

    const tier = body.tier ?? "Both";
    if (!CAMPAIGN_TIERS.includes(tier)) {
      return res.status(400).json({ message: `Tier must be one of: ${CAMPAIGN_TIERS.join(", ")}` });
    }

    const startDate = parseDate(body.startDate);
    const endDate = parseDate(body.endDate);
    if (!startDate || !endDate) {
      return res.status(400).json({ message: "Valid start and end dates are required" });
    }
    if (endDate < startDate) {
      return res.status(400).json({ message: "End date must be on or after the start date" });
    }

    const budgetAllocated = parseAmount(body.budgetAllocated);
    if (budgetAllocated === null) {
      return res.status(400).json({ message: "A valid total budget is required" });
    }

    // "Auto-apply 6-Role Standard Crew Template" checkbox: on unless sent as false
    let crewTemplate: ICrewSlot[];
    if (body.useDefaultCrew === false) {
      const custom = parseCrewTemplate(body.crewTemplate);
      if (!custom) {
        return res.status(400).json({ message: "Crew template must be a list of { role, count }" });
      }
      crewTemplate = custom;
    } else {
      crewTemplate = DEFAULT_CREW_TEMPLATE.map((slot) => ({ ...slot }));
    }

    const targetStates = body.targetStates === undefined ? [] : parseStates(body.targetStates);
    if (!targetStates) {
      return res.status(400).json({ message: "Target states must be a list of state codes" });
    }

    const managers = body.managers === undefined ? [] : await parseManagers(body.managers);
    if (!managers) {
      return res.status(400).json({ message: "Every manager must be an active user with the Manager role" });
    }

    const campaign = await CampaignModel.create({
      name,
      code,
      brand,
      tier,
      startDate,
      endDate,
      budgetAllocated,
      targetStates,
      crewTemplate,
      managers,
      createdBy: req.user!.userId,
    });

    return res.status(201).json({ message: "Campaign created", campaign });
  } catch (error) {
    return handleError(res, "Create campaign", error);
  }
};

// ---------- PATCH /api/v1/campaigns/:id ----------
// Body: any of the create fields (status has its own route)

export const updateCampaign = async (req: Request, res: Response): Promise<Response> => {
  try {
    const campaign = await findCampaign(req, req.params.id);
    if (!campaign) return res.status(404).json({ message: "Campaign not found" });

    if (campaign.status === "Completed") {
      return res.status(400).json({ message: "Completed campaigns can't be edited" });
    }

    const body = req.body ?? {};

    for (const field of ["name", "code", "brand"] as const) {
      if (body[field] !== undefined) {
        const value = nonEmptyString(body[field]);
        if (!value) return res.status(400).json({ message: `${field} can't be empty` });
        campaign[field] = value;
      }
    }

    if (body.tier !== undefined) {
      if (!CAMPAIGN_TIERS.includes(body.tier)) {
        return res.status(400).json({ message: `Tier must be one of: ${CAMPAIGN_TIERS.join(", ")}` });
      }
      campaign.tier = body.tier;
    }

    if (body.startDate !== undefined) {
      const startDate = parseDate(body.startDate);
      if (!startDate) return res.status(400).json({ message: "Invalid start date" });
      campaign.startDate = startDate;
    }
    if (body.endDate !== undefined) {
      const endDate = parseDate(body.endDate);
      if (!endDate) return res.status(400).json({ message: "Invalid end date" });
      campaign.endDate = endDate;
    }

    if (body.budgetAllocated !== undefined) {
      const budget = parseAmount(body.budgetAllocated);
      if (budget === null) return res.status(400).json({ message: "Invalid budget" });
      if (budget < campaign.budgetUtilized) {
        return res
          .status(400)
          .json({ message: `Budget can't be less than the amount already used (₹${campaign.budgetUtilized})` });
      }
      campaign.budgetAllocated = budget;
    }

    if (body.targetStates !== undefined) {
      const states = parseStates(body.targetStates);
      if (!states) return res.status(400).json({ message: "Target states must be a list of state codes" });
      campaign.targetStates = states;
    }

    if (body.crewTemplate !== undefined) {
      const crew = parseCrewTemplate(body.crewTemplate);
      if (!crew) return res.status(400).json({ message: "Crew template must be a list of { role, count }" });
      campaign.set("crewTemplate", crew);
    }

    if (body.managers !== undefined) {
      const managers = await parseManagers(body.managers);
      if (!managers) {
        return res.status(400).json({ message: "Every manager must be an active user with the Manager role" });
      }
      campaign.set("managers", managers);
    }

    // Events must stay inside the campaign's dates
    if (body.startDate !== undefined || body.endDate !== undefined) {
      const dayStart = new Date(campaign.startDate.toISOString().slice(0, 10));
      const dayEnd = new Date(campaign.endDate.toISOString().slice(0, 10));
      const outside = await EventModel.countDocuments({
        campaign: campaign._id,
        $or: [{ date: { $lt: dayStart } }, { date: { $gt: dayEnd } }],
      });
      if (outside > 0) {
        return res.status(400).json({
          message: `${outside} event(s) fall outside these dates. Move or delete them first.`,
        });
      }
    }

    await campaign.save(); // runs the end-date check from the model
    return res.status(200).json({ message: "Campaign updated", campaign });
  } catch (error) {
    return handleError(res, "Update campaign", error);
  }
};

// ---------- PATCH /api/v1/campaigns/:id/status ----------
// Body: { status }

export const updateCampaignStatus = async (req: Request, res: Response): Promise<Response> => {
  try {
    const status = req.body?.status;
    if (!CAMPAIGN_STATUS.includes(status)) {
      return res.status(400).json({ message: `Status must be one of: ${CAMPAIGN_STATUS.join(", ")}` });
    }

    const campaign = await findCampaign(req, req.params.id);
    if (!campaign) return res.status(404).json({ message: "Campaign not found" });

    if (!ALLOWED_NEXT_STATUS[campaign.status].includes(status)) {
      return res.status(400).json({ message: `A ${campaign.status} campaign can't be moved to ${status}` });
    }

    campaign.status = status;
    await campaign.save();

    return res.status(200).json({ message: `Campaign is now ${status}`, campaign });
  } catch (error) {
    return handleError(res, "Update campaign status", error);
  }
};

// ---------- DELETE /api/v1/campaigns/:id ----------

export const deleteCampaign = async (req: Request, res: Response): Promise<Response> => {
  try {
    const campaign = await findCampaign(req, req.params.id);
    if (!campaign) return res.status(404).json({ message: "Campaign not found" });

    if (campaign.status === "Live" || campaign.status === "Completed") {
      return res.status(400).json({ message: "Live or completed campaigns can't be deleted" });
    }

    // Don't delete a campaign that still has events
    const eventCount = await EventModel.countDocuments({ campaign: campaign._id });
    if (eventCount > 0) {
      return res
        .status(400)
        .json({ message: `This campaign has ${eventCount} event(s). Delete them first.` });
    }

    await campaign.deleteOne();
    return res.status(200).json({ message: "Campaign deleted" });
  } catch (error) {
    return handleError(res, "Delete campaign", error);
  }
};