import type { Request, Response } from "express";
import type { Types } from "mongoose";
import VendorModel, {
  VENDOR_SERVICES,
  RATE_UNITS,
  type IVendor,
  type IContactPerson,
  type IRateCardItem,
  type RateUnit,
  type VendorService,
} from "../models/vendorModel.js";
import { KYC_STATUS, type KycStatus } from "../models/schemas/payoutDetailsSchema.js";
import UserModel from "../models/userModel.js";
import AssignmentModel, { ACTIVE_ASSIGNMENT_STATUS } from "../models/assignmentModel.js";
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

const DUPLICATE_MESSAGE = "A vendor or user with this phone number or email already exists";
const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const SORT_OPTIONS: Record<string, Record<string, 1 | -1>> = {
  rating: { ratingAverage: -1, eventsCompleted: -1 },
  events: { eventsCompleted: -1, name: 1 },
  rate: { dayRate: 1, name: 1 },
  name: { name: 1 },
  recent: { createdAt: -1 },
};

// ---------- helpers ----------

const isService = (value: unknown): value is VendorService => VENDOR_SERVICES.includes(value as VendorService);
const isRateUnit = (value: unknown): value is RateUnit => RATE_UNITS.includes(value as RateUnit);
const isKycStatus = (value: unknown): value is KycStatus => KYC_STATUS.includes(value as KycStatus);

const invalidService = { message: `Service must be one of: ${VENDOR_SERVICES.join(", ")}` };
const invalidServices = { message: `Pick at least one service from: ${VENDOR_SERVICES.join(", ")}` };

const notFound = (res: Response): Response => res.status(404).json({ message: "Vendor not found" });

const findVendor = (id: unknown) => (isValidId(id) ? VendorModel.findById(id) : null);

// A vendor matches a city if it's their base city or one they deliver to
const cityFilter = (city: string): Record<string, unknown> => {
  const pattern = new RegExp(`^${escapeRegex(city)}$`, "i");
  return { $or: [{ city: pattern }, { serviceCities: pattern }] };
};

// ["Printing", "Fabrication", "Printing"] -> ["Printing", "Fabrication"], or null if any is wrong
const parseServices = (value: unknown): VendorService[] | null => {
  if (!Array.isArray(value) || value.length === 0 || !value.every(isService)) return null;
  return [...new Set(value as VendorService[])];
};

// [{ item, unit, rate }] -> clean list, or an error message
const parseRateCard = (value: unknown): IRateCardItem[] | string => {
  if (!Array.isArray(value)) return "Rate card must be a list of { item, unit, rate }";
  const items: IRateCardItem[] = [];
  for (const entry of value) {
    const item = nonEmptyString(entry?.item);
    const rate = parseNumberInRange(entry?.rate, 0, 100_000_000);
    if (!item || !isRateUnit(entry?.unit) || rate === null) {
      return `Each rate card line needs an item, a unit (${RATE_UNITS.join(", ")}) and a rate`;
    }
    items.push({ item, unit: entry.unit, rate });
  }
  return items;
};

const parseContactPerson = (value: unknown): IContactPerson | null => {
  if (!value || typeof value !== "object") return null;
  const { name, phoneNumber, designation } = value as Record<string, unknown>;
  const contactName = nonEmptyString(name);
  const phone = parsePhone(phoneNumber);
  if (!contactName || !phone) return null;
  const title = nonEmptyString(designation);
  return { name: contactName, phoneNumber: phone, ...(title ? { designation: title } : {}) };
};

const parseGstin = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const gstin = value.trim().toUpperCase();
  return GSTIN_PATTERN.test(gstin) ? gstin : null;
};

const linkLogin = async (vendor: IVendor): Promise<void> => {
  vendor.user = await createFieldLogin({
    name: vendor.name,
    email: vendor.email!,
    phoneNumber: vendor.phoneNumber,
    role: "Vendor",
    profileId: vendor._id as Types.ObjectId,
    profileModel: "Vendor",
  });
  await vendor.save();
};

// ---------- GET /api/v1/vendors ----------
// Query: ?city=Mumbai&state=MH&service=Fabrication&kycStatus=Verified&search=apex
//        &sort=rating|events|rate|name|recent&includeInactive=true&page=1&limit=20

export const listVendors = async (req: Request, res: Response): Promise<Response> => {
  try {
    const conditions: Record<string, unknown>[] = [];

    const includeInactive = req.query.includeInactive === "true" && req.user?.role === "Admin";
    if (!includeInactive) conditions.push({ isActive: true });

    const city = queryString(req.query.city);
    if (city) conditions.push(cityFilter(city));

    const state = queryString(req.query.state);
    if (state) conditions.push({ state: state.toUpperCase() });

    const service = queryString(req.query.service);
    if (service) {
      if (!isService(service)) return res.status(400).json(invalidService);
      conditions.push({ services: service });
    }

    const kycStatus = queryString(req.query.kycStatus);
    if (kycStatus) {
      if (!isKycStatus(kycStatus)) {
        return res.status(400).json({ message: `KYC status must be one of: ${KYC_STATUS.join(", ")}` });
      }
      conditions.push({ "payoutDetails.kycStatus": kycStatus });
    }

    const search = queryString(req.query.search);
    if (search) {
      const pattern = new RegExp(escapeRegex(search), "i");
      conditions.push({
        $or: [{ name: pattern }, { phoneNumber: pattern }, { email: pattern }, { "contactPerson.name": pattern }, { "rateCard.item": pattern }],
      });
    }

    // City and search both use $or, so the conditions are combined with $and
    const filter = conditions.length > 0 ? { $and: conditions } : {};
    const sort = SORT_OPTIONS[queryString(req.query.sort) ?? "rating"] ?? SORT_OPTIONS.rating!;
    const { page, limit, skip } = parsePagination(req.query);

    const [vendors, total] = await Promise.all([
      VendorModel.find(filter).sort(sort).skip(skip).limit(limit),
      VendorModel.countDocuments(filter),
    ]);

    return res.status(200).json({
      vendors,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    return handleControllerError(res, "List vendors", error);
  }
};

// ---------- GET /api/v1/vendors/available ----------
// Query: ?service=Fabrication&city=Pune&event=<eventId>  (for the assignment modal, max 50)
// Only active, KYC-verified vendors offering that service.
// With ?event=, vendors already on that event for this service are left out.
// (Vendors can serve several events on the same day, so other events don't block them.)

export const listAvailableVendors = async (req: Request, res: Response): Promise<Response> => {
  try {
    const service = queryString(req.query.service);
    if (!service || !isService(service)) return res.status(400).json(invalidService);

    const conditions: Record<string, unknown>[] = [
      { isActive: true, services: service, "payoutDetails.kycStatus": "Verified" },
    ];
    const city = queryString(req.query.city);
    if (city) conditions.push(cityFilter(city));

    const eventId = queryString(req.query.event);
    if (eventId) {
      if (!isValidId(eventId)) return res.status(400).json({ message: "Invalid event" });
      const taken = await AssignmentModel.distinct("vendor", { event: eventId, service, isBooked: true });
      conditions.push({ _id: { $nin: taken } });
    }

    const vendors = await VendorModel.find({ $and: conditions })
      .select("name services city serviceCities dayRate rateCard ratingAverage eventsCompleted payoutDetails.preferredMethod")
      .sort({ ratingAverage: -1, eventsCompleted: -1 })
      .limit(50);

    return res.status(200).json({ vendors });
  } catch (error) {
    return handleControllerError(res, "Available vendors", error);
  }
};

// ---------- GET /api/v1/vendors/:id ----------

export const getVendor = async (req: Request, res: Response): Promise<Response> => {
  try {
    const vendor = await findVendor(req.params.id)
      ?.populate("user", "email role isActive lastLoginAt")
      .populate("payoutDetails.kycVerifiedBy", "name");

    if (!vendor) return notFound(res);
    return res.status(200).json({ vendor });
  } catch (error) {
    return handleControllerError(res, "Get vendor", error);
  }
};

// ---------- POST /api/v1/vendors ----------
// Body: { name, services, phoneNumber, city, state, email?, contactPerson?: { name, phoneNumber, designation? },
//         serviceCities?, dayRate?, rateCard?: [{ item, unit, rate }], gstin?, notes?, createLogin? }

export const createVendor = async (req: Request, res: Response): Promise<Response> => {
  try {
    const body = req.body ?? {};

    const name = nonEmptyString(body.name);
    const city = nonEmptyString(body.city);
    const state = nonEmptyString(body.state);
    if (!name || !city || !state) return res.status(400).json({ message: "Name, city and state are required" });

    const phoneNumber = parsePhone(body.phoneNumber);
    if (!phoneNumber) return res.status(400).json({ message: "A valid phone number is required" });

    const services = parseServices(body.services);
    if (!services) return res.status(400).json(invalidServices);

    const doc: Record<string, unknown> = { name, phoneNumber, city, state, services, createdBy: req.user!.userId };

    if (!isClearValue(body.email)) {
      const email = parseEmail(body.email);
      if (!email) return res.status(400).json({ message: "Invalid email" });
      doc.email = email;
    }

    if (body.contactPerson !== undefined && body.contactPerson !== null) {
      const contact = parseContactPerson(body.contactPerson);
      if (!contact) return res.status(400).json({ message: "Contact person needs a name and a valid phone number" });
      doc.contactPerson = contact;
    }

    if (body.serviceCities !== undefined) {
      const cities = parseUniqueStrings(body.serviceCities);
      if (!cities) return res.status(400).json({ message: "Service cities must be a list of names" });
      doc.serviceCities = cities;
    }

    if (body.dayRate !== undefined && body.dayRate !== null) {
      const rate = parseNumberInRange(body.dayRate, 0, 100_000_000);
      if (rate === null) return res.status(400).json({ message: "Invalid day rate" });
      doc.dayRate = rate;
    }

    if (body.rateCard !== undefined) {
      const rateCard = parseRateCard(body.rateCard);
      if (typeof rateCard === "string") return res.status(400).json({ message: rateCard });
      doc.rateCard = rateCard;
    }

    if (!isClearValue(body.gstin)) {
      const gstin = parseGstin(body.gstin);
      if (!gstin) return res.status(400).json({ message: "Invalid GSTIN" });
      doc.gstin = gstin;
    }

    if (!isClearValue(body.notes)) {
      const notes = nonEmptyString(body.notes);
      if (!notes) return res.status(400).json({ message: "Notes must be text" });
      doc.notes = notes;
    }

    if (body.createLogin === true && !doc.email) {
      return res.status(400).json({ message: "An email is required to create a login" });
    }

    const vendor = await VendorModel.create(doc);

    if (body.createLogin === true) {
      try {
        await linkLogin(vendor);
      } catch (error) {
        // Don't leave a vendor behind if their login couldn't be created
        await vendor.deleteOne();
        throw error;
      }
    }

    return res.status(201).json({ message: "Vendor added", vendor });
  } catch (error) {
    return handleControllerError(res, "Create vendor", error, DUPLICATE_MESSAGE);
  }
};

// ---------- PATCH /api/v1/vendors/:id ----------
// Body: any of the create fields (not payout details). null or "" clears optional fields.

export const updateVendor = async (req: Request, res: Response): Promise<Response> => {
  try {
    const vendor = await findVendor(req.params.id);
    if (!vendor) return notFound(res);

    const body = req.body ?? {};

    for (const field of ["name", "city", "state"] as const) {
      if (body[field] !== undefined) {
        const value = nonEmptyString(body[field]);
        if (!value) return res.status(400).json({ message: `${field} can't be empty` });
        vendor[field] = value;
      }
    }

    if (body.phoneNumber !== undefined) {
      const phone = parsePhone(body.phoneNumber);
      if (!phone) return res.status(400).json({ message: "Invalid phone number" });
      vendor.phoneNumber = phone;
    }

    if (body.services !== undefined) {
      const services = parseServices(body.services);
      if (!services) return res.status(400).json(invalidServices);
      vendor.set("services", services);
    }

    if (body.email !== undefined) {
      if (isClearValue(body.email)) {
        if (vendor.user) return res.status(400).json({ message: "This vendor has a login, so the email can't be removed" });
        vendor.set("email", undefined);
      } else {
        const email = parseEmail(body.email);
        if (!email) return res.status(400).json({ message: "Invalid email" });
        vendor.email = email;
      }
    }

    if (body.contactPerson !== undefined) {
      if (body.contactPerson === null) {
        vendor.set("contactPerson", undefined);
      } else {
        const contact = parseContactPerson(body.contactPerson);
        if (!contact) return res.status(400).json({ message: "Contact person needs a name and a valid phone number" });
        vendor.set("contactPerson", contact);
      }
    }

    if (body.serviceCities !== undefined) {
      const cities = parseUniqueStrings(body.serviceCities);
      if (!cities) return res.status(400).json({ message: "Service cities must be a list of names" });
      vendor.set("serviceCities", cities);
    }

    if (body.dayRate !== undefined) {
      if (body.dayRate === null) {
        vendor.set("dayRate", undefined);
      } else {
        const rate = parseNumberInRange(body.dayRate, 0, 100_000_000);
        if (rate === null) return res.status(400).json({ message: "Invalid day rate" });
        vendor.dayRate = rate;
      }
    }

    if (body.rateCard !== undefined) {
      const rateCard = parseRateCard(body.rateCard);
      if (typeof rateCard === "string") return res.status(400).json({ message: rateCard });
      vendor.set("rateCard", rateCard);
    }

    if (body.gstin !== undefined) {
      if (isClearValue(body.gstin)) {
        vendor.set("gstin", undefined);
      } else {
        const gstin = parseGstin(body.gstin);
        if (!gstin) return res.status(400).json({ message: "Invalid GSTIN" });
        vendor.gstin = gstin;
      }
    }

    if (body.notes !== undefined) {
      if (isClearValue(body.notes)) {
        vendor.set("notes", undefined);
      } else {
        const notes = nonEmptyString(body.notes);
        if (!notes) return res.status(400).json({ message: "Notes must be text" });
        vendor.notes = notes;
      }
    }

    // Keep the login account's details the same as the vendor's
    const userChanges: Record<string, string> = {};
    if (vendor.isModified("name")) userChanges.name = vendor.name;
    if (vendor.isModified("phoneNumber")) userChanges.phoneNumber = vendor.phoneNumber;
    if (vendor.isModified("email") && vendor.email) userChanges.email = vendor.email;

    if (vendor.user && Object.keys(userChanges).length > 0) {
      await UserModel.updateOne({ _id: vendor.user }, { $set: userChanges }, { runValidators: true });
    }

    await vendor.save();
    return res.status(200).json({ message: "Vendor updated", vendor });
  } catch (error) {
    return handleControllerError(res, "Update vendor", error, DUPLICATE_MESSAGE);
  }
};

// ---------- POST /api/v1/vendors/:id/login ----------

export const createVendorLogin = async (req: Request, res: Response): Promise<Response> => {
  try {
    const vendor = await findVendor(req.params.id);
    if (!vendor) return notFound(res);
    if (vendor.user) return res.status(409).json({ message: "This vendor already has a login" });
    if (!vendor.isActive) return res.status(400).json({ message: "Restore this vendor before creating a login" });
    if (!vendor.email) return res.status(400).json({ message: "Add an email to this vendor first" });

    await linkLogin(vendor);
    return res.status(201).json({ message: "Login created. The vendor can sign in with OTP on the Field portal.", vendor });
  } catch (error) {
    return handleControllerError(res, "Create vendor login", error, DUPLICATE_MESSAGE);
  }
};

// ---------- PATCH /api/v1/vendors/:id/payout-details ----------

export const updateVendorPayoutDetails = async (req: Request, res: Response): Promise<Response> => {
  try {
    const vendor = await findVendor(req.params.id);
    if (!vendor) return notFound(res);

    const error = applyPayoutDetailsChanges(vendor, req.body ?? {});
    if (error) return res.status(400).json({ message: error });

    await vendor.save();
    return res.status(200).json({ message: "Payout details saved. KYC needs to be verified again.", vendor });
  } catch (error) {
    return handleControllerError(res, "Update vendor payout details", error);
  }
};

// ---------- PATCH /api/v1/vendors/:id/kyc ----------

export const reviewVendorKyc = async (req: Request, res: Response): Promise<Response> => {
  try {
    const vendor = await findVendor(req.params.id);
    if (!vendor) return notFound(res);

    const error = applyKycReview(vendor, req.body ?? {}, req.user!.userId);
    if (error) return res.status(400).json({ message: error });

    await vendor.save();
    return res.status(200).json({ message: `KYC ${vendor.payoutDetails.kycStatus.toLowerCase()}`, vendor });
  } catch (error) {
    return handleControllerError(res, "Review vendor KYC", error);
  }
};

// ---------- POST /api/v1/vendors/:id/rating ----------
// Body: { rating } (0–5)

export const rateVendor = async (req: Request, res: Response): Promise<Response> => {
  try {
    const rating = parseNumberInRange(req.body?.rating, 0, 5);
    if (rating === null) return res.status(400).json({ message: "Rating must be between 0 and 5" });

    const vendor = await findVendor(req.params.id);
    if (!vendor) return notFound(res);

    vendor.addRating(rating);
    await vendor.save();

    return res.status(200).json({
      message: "Rating added",
      ratingAverage: vendor.ratingAverage,
      ratingsCount: vendor.ratingsCount,
    });
  } catch (error) {
    return handleControllerError(res, "Rate vendor", error);
  }
};

// ---------- PATCH /api/v1/vendors/:id/status ----------
// Body: { isActive: true | false }. Also blocks or unblocks their login.

export const setVendorActive = async (req: Request, res: Response): Promise<Response> => {
  try {
    const { isActive } = req.body ?? {};
    if (typeof isActive !== "boolean") return res.status(400).json({ message: "isActive must be true or false" });

    const vendor = await findVendor(req.params.id);
    if (!vendor) return notFound(res);

    // Don't hide a vendor who is still booked on an event that hasn't finished
    if (!isActive) {
      const today = new Date(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));
      const upcoming = await AssignmentModel.countDocuments({
        vendor: vendor._id,
        date: { $gte: today },
        status: { $in: ACTIVE_ASSIGNMENT_STATUS.filter((status) => status !== "CheckedOut") },
      });
      if (upcoming > 0) {
        return res.status(400).json({
          message: `This vendor is booked on ${upcoming} upcoming event(s). Cancel those bookings first.`,
        });
      }
    }

    vendor.isActive = isActive;
    await vendor.save();

    if (vendor.user) await UserModel.updateOne({ _id: vendor.user }, { $set: { isActive } });

    return res.status(200).json({ message: isActive ? "Vendor restored" : "Vendor hidden and login blocked", vendor });
  } catch (error) {
    return handleControllerError(res, "Vendor status", error);
  }
};