import type { Request, Response } from "express";
import CampusModel, {
  CAMPUS_TIERS,
  PERMISSION_RATINGS,
  type CampusTier,
  type PermissionRating,
  type IGeoPoint,
} from "../models/campusModel.js";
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

const DUPLICATE_MESSAGE = "This college already exists in this city";

const SORT_OPTIONS: Record<string, Record<string, 1 | -1>> = {
  footfall: { footfallScore: -1, name: 1 },
  name: { name: 1 },
  recent: { createdAt: -1 },
};

// ---------- helpers ----------

const isTier = (value: unknown): value is CampusTier => CAMPUS_TIERS.includes(value as CampusTier);

const isPermission = (value: unknown): value is PermissionRating =>
  PERMISSION_RATINGS.includes(value as PermissionRating);

// The frontend sends { lat, lng }; MongoDB stores [lng, lat]
const parseLocation = (value: unknown): IGeoPoint | null => {
  if (!value || typeof value !== "object") return null;
  const { lat, lng } = value as { lat?: unknown; lng?: unknown };
  const latitude = parseNumberInRange(lat, -90, 90);
  const longitude = parseNumberInRange(lng, -180, 180);
  if (latitude === null || longitude === null) return null;
  return { type: "Point", coordinates: [longitude, latitude] };
};

const parsePincode = (value: unknown): string | null => {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  return /^\d{6}$/.test(text) ? text : null;
};

// null or "" means "clear this field"
const isClearValue = (value: unknown): boolean => value === null || (typeof value === "string" && !value.trim());

const invalidTier = { message: `Tier must be one of: ${CAMPUS_TIERS.join(", ")}` };
const invalidPermission = { message: `Permission rating must be one of: ${PERMISSION_RATINGS.join(", ")}` };
const invalidLocation = { message: "Location must be { lat, lng } with valid coordinates" };

// ---------- GET /api/v1/campuses ----------
// Query: ?tier=Tier1&state=MH&city=Mumbai&permission=Smooth&verified=true
//        &search=iit&sort=footfall|name|recent&includeInactive=true&page=1&limit=20

export const listCampuses = async (req: Request, res: Response): Promise<Response> => {
  try {
    const filter: Record<string, unknown> = {};

    // Hidden campuses are left out unless an Admin asks for them
    const includeInactive = req.query.includeInactive === "true" && req.user?.role === "Admin";
    if (!includeInactive) filter.isActive = true;

    const tier = queryString(req.query.tier);
    if (tier) {
      if (!isTier(tier)) return res.status(400).json(invalidTier);
      filter.tier = tier;
    }

    const state = queryString(req.query.state);
    if (state) filter.state = state.toUpperCase();

    const city = queryString(req.query.city);
    if (city) filter.city = new RegExp(`^${escapeRegex(city)}$`, "i");

    const permission = queryString(req.query.permission);
    if (permission) {
      if (!isPermission(permission)) return res.status(400).json(invalidPermission);
      filter.permissionRating = permission;
    }

    const verified = queryString(req.query.verified);
    if (verified === "true" || verified === "false") filter.isVerified = verified === "true";

    const search = queryString(req.query.search);
    if (search) {
      const pattern = new RegExp(escapeRegex(search), "i");
      filter.$or = [{ name: pattern }, { city: pattern }, { address: pattern }, { pastBrands: pattern }];
    }

    const sort = SORT_OPTIONS[queryString(req.query.sort) ?? "footfall"] ?? SORT_OPTIONS.footfall!;
    const { page, limit, skip } = parsePagination(req.query);

    const [campuses, total] = await Promise.all([
      CampusModel.find(filter).sort(sort).skip(skip).limit(limit),
      CampusModel.countDocuments(filter),
    ]);

    return res.status(200).json({
      campuses,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    return handleControllerError(res, "List campuses", error);
  }
};

// ---------- GET /api/v1/campuses/stats ----------

export const getCampusStats = async (_req: Request, res: Response): Promise<Response> => {
  try {
    const rows = await CampusModel.aggregate<{ _id: CampusTier; count: number }>([
      { $match: { isActive: true } },
      { $group: { _id: "$tier", count: { $sum: 1 } } },
    ]);

    const byTier = Object.fromEntries(CAMPUS_TIERS.map((tier) => [tier, 0])) as Record<CampusTier, number>;
    for (const row of rows) byTier[row._id] = row.count;

    const total = Object.values(byTier).reduce((sum, count) => sum + count, 0);
    return res.status(200).json({ total, byTier });
  } catch (error) {
    return handleControllerError(res, "Campus stats", error);
  }
};

// ---------- GET /api/v1/campuses/options ----------
// Query: ?search=iit&state=MH  (max 20 results, for dropdowns)

export const getCampusOptions = async (req: Request, res: Response): Promise<Response> => {
  try {
    const filter: Record<string, unknown> = { isActive: true };

    const state = queryString(req.query.state);
    if (state) filter.state = state.toUpperCase();

    const search = queryString(req.query.search);
    if (search) {
      const pattern = new RegExp(escapeRegex(search), "i");
      filter.$or = [{ name: pattern }, { city: pattern }];
    }

    const campuses = await CampusModel.find(filter)
      .select("name city state tier")
      .sort({ name: 1 })
      .limit(20);

    return res.status(200).json({ campuses });
  } catch (error) {
    return handleControllerError(res, "Campus options", error);
  }
};

// ---------- GET /api/v1/campuses/:id ----------

export const getCampus = async (req: Request, res: Response): Promise<Response> => {
  try {
    if (!isValidId(req.params.id)) return res.status(404).json({ message: "Campus not found" });

    const campus = await CampusModel.findById(req.params.id).populate("createdBy", "name email");
    if (!campus) return res.status(404).json({ message: "Campus not found" });

    return res.status(200).json({ campus });
  } catch (error) {
    return handleControllerError(res, "Get campus", error);
  }
};

// ---------- POST /api/v1/campuses ----------
// Body: { name, city, state, tier, address?, pincode?, location?: { lat, lng },
//         footfallScore?, permissionRating?, pastBrands?, notes? }

export const createCampus = async (req: Request, res: Response): Promise<Response> => {
  try {
    const body = req.body ?? {};

    const name = nonEmptyString(body.name);
    const city = nonEmptyString(body.city);
    const state = nonEmptyString(body.state);
    if (!name || !city || !state) {
      return res.status(400).json({ message: "Name, city and state are required" });
    }
    if (!isTier(body.tier)) return res.status(400).json(invalidTier);

    const campus: Record<string, unknown> = {
      name,
      city,
      state,
      tier: body.tier,
      // Added by office staff, so it counts as verified
      isVerified: true,
      createdBy: req.user!.userId,
    };

    if (!isClearValue(body.address)) {
      const address = nonEmptyString(body.address);
      if (!address) return res.status(400).json({ message: "Address must be text" });
      campus.address = address;
    }

    if (!isClearValue(body.pincode)) {
      const pincode = parsePincode(body.pincode);
      if (!pincode) return res.status(400).json({ message: "Pincode must be 6 digits" });
      campus.pincode = pincode;
    }

    if (body.location != null) {
      const location = parseLocation(body.location);
      if (!location) return res.status(400).json(invalidLocation);
      campus.location = location;
    }

    if (body.footfallScore !== undefined) {
      const score = parseNumberInRange(body.footfallScore, 0, 100);
      if (score === null) return res.status(400).json({ message: "Footfall score must be between 0 and 100" });
      campus.footfallScore = score;
    }

    if (body.permissionRating !== undefined) {
      if (!isPermission(body.permissionRating)) return res.status(400).json(invalidPermission);
      campus.permissionRating = body.permissionRating;
    }

    if (body.pastBrands !== undefined) {
      const brands = parseUniqueStrings(body.pastBrands);
      if (!brands) return res.status(400).json({ message: "Past brands must be a list of names" });
      campus.pastBrands = brands;
    }

    if (!isClearValue(body.notes)) {
      const notes = nonEmptyString(body.notes);
      if (!notes) return res.status(400).json({ message: "Notes must be text" });
      campus.notes = notes;
    }

    const created = await CampusModel.create(campus);
    return res.status(201).json({ message: "Campus added", campus: created });
  } catch (error) {
    return handleControllerError(res, "Create campus", error, DUPLICATE_MESSAGE);
  }
};

// ---------- PATCH /api/v1/campuses/:id ----------
// Body: any of the create fields. Send null or "" to clear address, pincode, location or notes.

export const updateCampus = async (req: Request, res: Response): Promise<Response> => {
  try {
    if (!isValidId(req.params.id)) return res.status(404).json({ message: "Campus not found" });

    const campus = await CampusModel.findById(req.params.id);
    if (!campus) return res.status(404).json({ message: "Campus not found" });

    const body = req.body ?? {};

    for (const field of ["name", "city", "state"] as const) {
      if (body[field] !== undefined) {
        const value = nonEmptyString(body[field]);
        if (!value) return res.status(400).json({ message: `${field} can't be empty` });
        campus[field] = value;
      }
    }

    if (body.tier !== undefined) {
      if (!isTier(body.tier)) return res.status(400).json(invalidTier);
      campus.tier = body.tier;
    }

    for (const field of ["address", "notes"] as const) {
      if (body[field] === undefined) continue;
      if (isClearValue(body[field])) {
        campus.set(field, undefined);
      } else {
        const value = nonEmptyString(body[field]);
        if (!value) return res.status(400).json({ message: `${field} must be text` });
        campus[field] = value;
      }
    }

    if (body.pincode !== undefined) {
      if (isClearValue(body.pincode)) {
        campus.set("pincode", undefined);
      } else {
        const pincode = parsePincode(body.pincode);
        if (!pincode) return res.status(400).json({ message: "Pincode must be 6 digits" });
        campus.pincode = pincode;
      }
    }

    if (body.location !== undefined) {
      if (body.location === null) {
        campus.set("location", undefined);
      } else {
        const location = parseLocation(body.location);
        if (!location) return res.status(400).json(invalidLocation);
        campus.set("location", location);
      }
    }

    if (body.footfallScore !== undefined) {
      const score = parseNumberInRange(body.footfallScore, 0, 100);
      if (score === null) return res.status(400).json({ message: "Footfall score must be between 0 and 100" });
      campus.footfallScore = score;
    }

    if (body.permissionRating !== undefined) {
      if (!isPermission(body.permissionRating)) return res.status(400).json(invalidPermission);
      campus.permissionRating = body.permissionRating;
    }

    if (body.pastBrands !== undefined) {
      const brands = parseUniqueStrings(body.pastBrands);
      if (!brands) return res.status(400).json({ message: "Past brands must be a list of names" });
      campus.pastBrands = brands;
    }

    await campus.save();
    return res.status(200).json({ message: "Campus updated", campus });
  } catch (error) {
    return handleControllerError(res, "Update campus", error, DUPLICATE_MESSAGE);
  }
};

// ---------- PATCH /api/v1/campuses/:id/verify ----------
// Body: { isVerified: true | false }

export const setCampusVerified = async (req: Request, res: Response): Promise<Response> => {
  try {
    if (typeof req.body?.isVerified !== "boolean") {
      return res.status(400).json({ message: "isVerified must be true or false" });
    }
    if (!isValidId(req.params.id)) return res.status(404).json({ message: "Campus not found" });

    const campus = await CampusModel.findByIdAndUpdate(
      req.params.id,
      { isVerified: req.body.isVerified },
      { new: true }
    );
    if (!campus) return res.status(404).json({ message: "Campus not found" });

    return res
      .status(200)
      .json({ message: campus.isVerified ? "Campus verified" : "Campus marked unverified", campus });
  } catch (error) {
    return handleControllerError(res, "Verify campus", error);
  }
};

// ---------- PATCH /api/v1/campuses/:id/status ----------
// Body: { isActive: true | false }

export const setCampusActive = async (req: Request, res: Response): Promise<Response> => {
  try {
    if (typeof req.body?.isActive !== "boolean") {
      return res.status(400).json({ message: "isActive must be true or false" });
    }
    if (!isValidId(req.params.id)) return res.status(404).json({ message: "Campus not found" });

    // TODO: once the Event model exists, block hiding a campus that has upcoming or live events
    const campus = await CampusModel.findByIdAndUpdate(
      req.params.id,
      { isActive: req.body.isActive },
      { new: true }
    );
    if (!campus) return res.status(404).json({ message: "Campus not found" });

    return res.status(200).json({ message: campus.isActive ? "Campus restored" : "Campus hidden", campus });
  } catch (error) {
    return handleControllerError(res, "Campus status", error);
  }
};