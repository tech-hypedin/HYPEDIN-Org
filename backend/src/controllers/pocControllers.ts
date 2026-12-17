import type { Request, Response } from "express";
import type { Types } from "mongoose";
import PocModel, { POC_TYPES, type IPoc, type PocType } from "../models/pocModel.js";
import CampusModel from "../models/campusModel.js";
import UserModel from "../models/userModel.js";
import EventModel from "../models/eventModel.js";
import { KYC_STATUS, type KycStatus } from "../models/schemas/payoutDetailsSchema.js";
import {
  queryString,
  nonEmptyString,
  escapeRegex,
  parsePagination,
  parseNumberInRange,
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

const DUPLICATE_MESSAGE = "A POC or user with this phone number or email already exists";
const CAMPUS_FIELDS = "name city state tier";

const SORT_OPTIONS: Record<string, Record<string, 1 | -1>> = {
  reliability: { reliabilityScore: -1, name: 1 },
  events: { eventsCompleted: -1, name: 1 },
  name: { name: 1 },
  recent: { createdAt: -1 },
  contacted: { lastContactedAt: 1, name: 1 }, // longest since last contact first
};

// ---------- helpers ----------

const isPocType = (value: unknown): value is PocType => POC_TYPES.includes(value as PocType);
const isKycStatus = (value: unknown): value is KycStatus => KYC_STATUS.includes(value as KycStatus);

const notFound = (res: Response): Response => res.status(404).json({ message: "POC not found" });

const findPoc = (id: unknown) => (isValidId(id) ? PocModel.findById(id) : null);

const campusExists = async (id: unknown): Promise<boolean> =>
  isValidId(id) && !!(await CampusModel.exists({ _id: id, isActive: true }));

const currentYear = (): number => new Date().getFullYear();

// Students only: a sensible graduation year, or null
const parseGraduationYear = (value: unknown): number | null => {
  const year = parseNumberInRange(value, 2000, currentYear() + 6);
  return year !== null && Number.isInteger(year) ? year : null;
};

// Today in India, as midnight UTC (the same way event dates are stored)
const todayIST = (): Date => new Date(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));

const linkLogin = async (poc: IPoc): Promise<void> => {
  poc.user = await createFieldLogin({
    name: poc.name,
    email: poc.email!,
    phoneNumber: poc.phoneNumber,
    role: "POC",
    profileId: poc._id as Types.ObjectId,
    profileModel: "Poc",
  });
  await poc.save();
};

// ---------- GET /api/v1/pocs ----------
// Query: ?campus=<id>&type=Student&kycStatus=Verified&search=rohan
//        &sort=reliability|events|name|recent|contacted&includeInactive=true&page=1&limit=20

export const listPocs = async (req: Request, res: Response): Promise<Response> => {
  try {
    const filter: Record<string, unknown> = {};

    const includeInactive = req.query.includeInactive === "true" && req.user?.role === "Admin";
    if (!includeInactive) filter.isActive = true;

    const campus = queryString(req.query.campus);
    if (campus) {
      if (!isValidId(campus)) return res.status(400).json({ message: "Invalid campus" });
      filter.campus = campus;
    }

    const type = queryString(req.query.type);
    if (type) {
      if (!isPocType(type)) return res.status(400).json({ message: `Type must be one of: ${POC_TYPES.join(", ")}` });
      filter.type = type;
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
      filter.$or = [{ name: pattern }, { designation: pattern }, { email: pattern }, { phoneNumber: pattern }];
    }

    const sort = SORT_OPTIONS[queryString(req.query.sort) ?? "reliability"] ?? SORT_OPTIONS.reliability!;
    const { page, limit, skip } = parsePagination(req.query);

    const [pocs, total] = await Promise.all([
      PocModel.find(filter).sort(sort).skip(skip).limit(limit).populate("campus", CAMPUS_FIELDS),
      PocModel.countDocuments(filter),
    ]);

    return res.status(200).json({
      pocs,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    return handleControllerError(res, "List POCs", error);
  }
};

// ---------- GET /api/v1/pocs/:id ----------

export const getPoc = async (req: Request, res: Response): Promise<Response> => {
  try {
    const poc = await findPoc(req.params.id)
      ?.populate("campus", CAMPUS_FIELDS)
      .populate("user", "email role isActive lastLoginAt")
      .populate("payoutDetails.kycVerifiedBy", "name");

    if (!poc) return notFound(res);
    return res.status(200).json({ poc });
  } catch (error) {
    return handleControllerError(res, "Get POC", error);
  }
};

// ---------- POST /api/v1/pocs ----------
// Body: { campus, name, type, designation, phoneNumber, whatsappNumber?, email?,
//         graduationYear?, notes?, createLogin? }

export const createPoc = async (req: Request, res: Response): Promise<Response> => {
  try {
    const body = req.body ?? {};

    if (!(await campusExists(body.campus))) {
      return res.status(400).json({ message: "Campus not found or hidden" });
    }

    const name = nonEmptyString(body.name);
    const designation = nonEmptyString(body.designation);
    if (!name || !designation) return res.status(400).json({ message: "Name and designation are required" });

    if (!isPocType(body.type)) {
      return res.status(400).json({ message: `Type must be one of: ${POC_TYPES.join(", ")}` });
    }

    const phoneNumber = parsePhone(body.phoneNumber);
    if (!phoneNumber) return res.status(400).json({ message: "A valid phone number is required" });

    const doc: Record<string, unknown> = {
      campus: body.campus,
      name,
      designation,
      type: body.type,
      phoneNumber,
      createdBy: req.user!.userId,
    };

    if (!isClearValue(body.whatsappNumber) && body.whatsappNumber !== undefined) {
      const whatsapp = parsePhone(body.whatsappNumber);
      if (!whatsapp) return res.status(400).json({ message: "Invalid WhatsApp number" });
      doc.whatsappNumber = whatsapp;
    }

    if (!isClearValue(body.email) && body.email !== undefined) {
      const email = parseEmail(body.email);
      if (!email) return res.status(400).json({ message: "Invalid email" });
      doc.email = email;
    }

    if (body.graduationYear !== undefined && body.graduationYear !== null && body.graduationYear !== "") {
      if (body.type !== "Student") {
        return res.status(400).json({ message: "Graduation year is only for student POCs" });
      }
      const year = parseGraduationYear(body.graduationYear);
      if (year === null) return res.status(400).json({ message: "Invalid graduation year" });
      doc.graduationYear = year;
    }

    if (!isClearValue(body.notes) && body.notes !== undefined) {
      const notes = nonEmptyString(body.notes);
      if (!notes) return res.status(400).json({ message: "Notes must be text" });
      doc.notes = notes;
    }

    if (body.createLogin === true && !doc.email) {
      return res.status(400).json({ message: "An email is required to create a login" });
    }

    const poc = await PocModel.create(doc);

    if (body.createLogin === true) {
      try {
        await linkLogin(poc);
      } catch (error) {
        // Don't leave a POC behind if their login couldn't be created
        await poc.deleteOne();
        throw error;
      }
    }

    await poc.populate("campus", CAMPUS_FIELDS);
    return res.status(201).json({ message: "POC added", poc });
  } catch (error) {
    return handleControllerError(res, "Create POC", error, DUPLICATE_MESSAGE);
  }
};

// ---------- PATCH /api/v1/pocs/:id ----------
// Body: any of the create fields (not payout details). null or "" clears optional fields.

export const updatePoc = async (req: Request, res: Response): Promise<Response> => {
  try {
    const poc = await findPoc(req.params.id);
    if (!poc) return notFound(res);

    const body = req.body ?? {};

    if (body.campus !== undefined && String(body.campus) !== String(poc.campus)) {
      if (!(await campusExists(body.campus))) return res.status(400).json({ message: "Campus not found or hidden" });

      // Events at the old campus would be left with a POC from another college
      const upcoming = await EventModel.countDocuments({
        poc: poc._id,
        date: { $gte: todayIST() },
        status: { $in: ["Scheduled", "Live"] },
      });
      if (upcoming > 0) {
        return res.status(400).json({
          message: `This POC is set on ${upcoming} upcoming event(s) at their campus. Change those events' POC first.`,
        });
      }
      poc.set("campus", body.campus);
    }

    for (const field of ["name", "designation"] as const) {
      if (body[field] !== undefined) {
        const value = nonEmptyString(body[field]);
        if (!value) return res.status(400).json({ message: `${field} can't be empty` });
        poc[field] = value;
      }
    }

    if (body.type !== undefined) {
      if (!isPocType(body.type)) {
        return res.status(400).json({ message: `Type must be one of: ${POC_TYPES.join(", ")}` });
      }
      poc.type = body.type;
      if (body.type === "Faculty") poc.set("graduationYear", undefined);
    }

    if (body.phoneNumber !== undefined) {
      const phone = parsePhone(body.phoneNumber);
      if (!phone) return res.status(400).json({ message: "Invalid phone number" });
      poc.phoneNumber = phone;
    }

    if (body.whatsappNumber !== undefined) {
      if (isClearValue(body.whatsappNumber)) {
        poc.set("whatsappNumber", undefined);
      } else {
        const whatsapp = parsePhone(body.whatsappNumber);
        if (!whatsapp) return res.status(400).json({ message: "Invalid WhatsApp number" });
        poc.whatsappNumber = whatsapp;
      }
    }

    if (body.email !== undefined) {
      if (isClearValue(body.email)) {
        if (poc.user) return res.status(400).json({ message: "This POC has a login, so the email can't be removed" });
        poc.set("email", undefined);
      } else {
        const email = parseEmail(body.email);
        if (!email) return res.status(400).json({ message: "Invalid email" });
        poc.email = email;
      }
    }

    if (body.graduationYear !== undefined) {
      if (isClearValue(body.graduationYear)) {
        poc.set("graduationYear", undefined);
      } else {
        if (poc.type !== "Student") {
          return res.status(400).json({ message: "Graduation year is only for student POCs" });
        }
        const year = parseGraduationYear(body.graduationYear);
        if (year === null) return res.status(400).json({ message: "Invalid graduation year" });
        poc.graduationYear = year;
      }
    }

    if (body.notes !== undefined) {
      if (isClearValue(body.notes)) {
        poc.set("notes", undefined);
      } else {
        const notes = nonEmptyString(body.notes);
        if (!notes) return res.status(400).json({ message: "Notes must be text" });
        poc.notes = notes;
      }
    }

    // Keep the login account's details the same as the POC's
    const userChanges: Record<string, string> = {};
    if (poc.isModified("name")) userChanges.name = poc.name;
    if (poc.isModified("phoneNumber")) userChanges.phoneNumber = poc.phoneNumber;
    if (poc.isModified("email") && poc.email) userChanges.email = poc.email;

    if (poc.user && Object.keys(userChanges).length > 0) {
      await UserModel.updateOne({ _id: poc.user }, { $set: userChanges }, { runValidators: true });
    }

    await poc.save();
    await poc.populate("campus", CAMPUS_FIELDS);
    return res.status(200).json({ message: "POC updated", poc });
  } catch (error) {
    return handleControllerError(res, "Update POC", error, DUPLICATE_MESSAGE);
  }
};

// ---------- POST /api/v1/pocs/:id/login ----------
// Creates a field-portal login for a POC who doesn't have one

export const createPocLogin = async (req: Request, res: Response): Promise<Response> => {
  try {
    const poc = await findPoc(req.params.id);
    if (!poc) return notFound(res);
    if (poc.user) return res.status(409).json({ message: "This POC already has a login" });
    if (!poc.isActive) return res.status(400).json({ message: "Restore this POC before creating a login" });
    if (!poc.email) return res.status(400).json({ message: "Add an email to this POC first" });

    await linkLogin(poc);
    return res.status(201).json({ message: "Login created. The POC can sign in with OTP on the Field portal.", poc });
  } catch (error) {
    return handleControllerError(res, "Create POC login", error, DUPLICATE_MESSAGE);
  }
};

// ---------- PATCH /api/v1/pocs/:id/payout-details ----------
// Body: { preferredMethod?, upiId?, bank?: { holderName, accountNumber, ifsc, bankName? }, pan? }
// Any change sends KYC back to "Submitted", so an Admin has to verify it again.

export const updatePocPayoutDetails = async (req: Request, res: Response): Promise<Response> => {
  try {
    const poc = await findPoc(req.params.id);
    if (!poc) return notFound(res);

    const error = applyPayoutDetailsChanges(poc, req.body ?? {});
    if (error) return res.status(400).json({ message: error });

    await poc.save();
    return res.status(200).json({ message: "Payout details saved. KYC needs to be verified again.", poc });
  } catch (error) {
    return handleControllerError(res, "Update POC payout details", error);
  }
};

// ---------- PATCH /api/v1/pocs/:id/kyc ----------
// Body: { status: "Verified" } or { status: "Rejected", reason }  (Admin only)

export const reviewPocKyc = async (req: Request, res: Response): Promise<Response> => {
  try {
    const poc = await findPoc(req.params.id);
    if (!poc) return notFound(res);

    const error = applyKycReview(poc, req.body ?? {}, req.user!.userId);
    if (error) return res.status(400).json({ message: error });

    await poc.save();
    return res.status(200).json({ message: `KYC ${poc.payoutDetails.kycStatus.toLowerCase()}`, poc });
  } catch (error) {
    return handleControllerError(res, "Review POC KYC", error);
  }
};

// ---------- POST /api/v1/pocs/:id/rating ----------
// Body: { rating } (0–5). Updates the "Reliability: 4.9 / 5.0" score.

export const ratePoc = async (req: Request, res: Response): Promise<Response> => {
  try {
    const rating = parseNumberInRange(req.body?.rating, 0, 5);
    if (rating === null) return res.status(400).json({ message: "Rating must be between 0 and 5" });

    const poc = await findPoc(req.params.id);
    if (!poc) return notFound(res);

    const total = poc.reliabilityScore * poc.ratingsCount + rating;
    poc.ratingsCount += 1;
    poc.reliabilityScore = Math.round((total / poc.ratingsCount) * 10) / 10;
    await poc.save();

    return res.status(200).json({
      message: "Rating added",
      reliabilityScore: poc.reliabilityScore,
      ratingsCount: poc.ratingsCount,
    });
  } catch (error) {
    return handleControllerError(res, "Rate POC", error);
  }
};

// ---------- PATCH /api/v1/pocs/:id/contacted ----------
// Records "last contacted: today"

export const markPocContacted = async (req: Request, res: Response): Promise<Response> => {
  try {
    if (!isValidId(req.params.id)) return notFound(res);

    const poc = await PocModel.findByIdAndUpdate(
      req.params.id,
      { $set: { lastContactedAt: new Date() } },
      { returnDocument: "after" }
    );
    if (!poc) return notFound(res);

    return res.status(200).json({ message: "Marked as contacted", lastContactedAt: poc.lastContactedAt });
  } catch (error) {
    return handleControllerError(res, "Mark POC contacted", error);
  }
};

// ---------- PATCH /api/v1/pocs/:id/status ----------
// Body: { isActive: true | false }  (Admin only). Also blocks or unblocks their login.

export const setPocActive = async (req: Request, res: Response): Promise<Response> => {
  try {
    const { isActive } = req.body ?? {};
    if (typeof isActive !== "boolean") return res.status(400).json({ message: "isActive must be true or false" });

    const poc = await findPoc(req.params.id);
    if (!poc) return notFound(res);

    if (isActive && !(await campusExists(poc.campus))) {
      return res.status(400).json({ message: "This POC's campus is hidden. Restore the campus first." });
    }

    // Don't hide a POC who is still the contact for an event that hasn't happened yet
    if (!isActive) {
      const upcoming = await EventModel.countDocuments({
        poc: poc._id,
        date: { $gte: todayIST() },
        status: { $in: ["Scheduled", "Live"] },
      });
      if (upcoming > 0) {
        return res.status(400).json({
          message: `This POC is the contact for ${upcoming} upcoming event(s). Change those events' POC first.`,
        });
      }
    }

    poc.isActive = isActive;
    await poc.save();

    if (poc.user) await UserModel.updateOne({ _id: poc.user }, { $set: { isActive } });

    return res.status(200).json({ message: isActive ? "POC restored" : "POC hidden and login blocked", poc });
  } catch (error) {
    return handleControllerError(res, "POC status", error);
  }
};
