import type { Request, Response } from "express";
import { Types } from "mongoose";
import ProofModel, { PROOF_STATUS, PROOF_TYPES, type ProofStatus, type ProofType } from "../models/proofModel.js";
import EventModel, { type EventStatus } from "../models/eventModel.js";
import { OFFICE_ROLES } from "../models/userModel.js";
import { accessibleCampaignIds, canAccessCampaign } from "../utils/campaignAccess.js";
import { getFieldContext, getFieldEventAccess } from "../utils/fieldAccess.js";
import { createProofFromUpload, deleteProof, getProofSummary, sendProofFile } from "../utils/proofHelpers.js";
import { discardTempFile } from "../utils/fileStorage.js";
import {
  handleControllerError,
  isValidId,
  nonEmptyString,
  parsePagination,
  queryString,
} from "../utils/requestHelpers.js";

// Office staff can add proofs while the event runs and until it's verified
const OFFICE_UPLOAD_STATUSES: EventStatus[] = ["Live", "ProofDue", "Completed"];

// ---------- GET /api/v1/proofs ----------
// Query: ?event=&campaign=&type=CrowdPhoto&status=Pending&page=1&limit=40  (newest first: the live feed)

export const listProofs = async (req: Request, res: Response): Promise<Response> => {
  try {
    const allowed = await accessibleCampaignIds(req);
    const conditions: Record<string, unknown>[] = [];
    if (allowed !== null) conditions.push({ campaign: { $in: allowed } });

    for (const field of ["event", "campaign"] as const) {
      const value = queryString(req.query[field]);
      if (!value) continue;
      if (!isValidId(value)) return res.status(400).json({ message: `Invalid ${field}` });
      conditions.push({ [field]: new Types.ObjectId(value) });
    }

    const type = queryString(req.query.type);
    if (type) {
      if (!PROOF_TYPES.includes(type as ProofType)) {
        return res.status(400).json({ message: `Type must be one of: ${PROOF_TYPES.join(", ")}` });
      }
      conditions.push({ type });
    }

    const status = queryString(req.query.status);
    if (status) {
      if (!PROOF_STATUS.includes(status as ProofStatus)) {
        return res.status(400).json({ message: `Status must be one of: ${PROOF_STATUS.join(", ")}` });
      }
      conditions.push({ status });
    }

    const filter = conditions.length ? { $and: conditions } : {};
    const { page, limit, skip } = parsePagination(req.query, 40, 100);

    const [proofs, total] = await Promise.all([
      ProofModel.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("uploadedBy", "name role")
        .populate({ path: "event", select: "code venue campus", populate: { path: "campus", select: "name city" } }),
      ProofModel.countDocuments(filter),
    ]);

    return res.status(200).json({
      proofs,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    return handleControllerError(res, "List proofs", error);
  }
};

// ---------- GET /api/v1/proofs/summary?event=<id> ----------
// "Crowd Photos: 3/5", what's missing before the event can be Completed

export const getEventProofSummary = async (req: Request, res: Response): Promise<Response> => {
  try {
    const eventId = queryString(req.query.event);
    if (!isValidId(eventId)) return res.status(400).json({ message: "Event is required" });

    const event = await EventModel.findById(eventId).select("campaign");
    if (!event || !canAccessCampaign(await accessibleCampaignIds(req), event.campaign)) {
      return res.status(404).json({ message: "Event not found" });
    }

    return res.status(200).json({ summary: await getProofSummary(event._id as Types.ObjectId) });
  } catch (error) {
    return handleControllerError(res, "Proof summary", error);
  }
};

// ---------- GET /api/v1/proofs/:id/file ----------
// The image / video itself. Office staff on the campaign, or field users on that event.

export const getProofFile = async (req: Request, res: Response): Promise<void> => {
  try {
    const notFound = () => void res.status(404).json({ message: "Proof not found" });
    if (!isValidId(req.params.id)) return notFound();

    const proof = await ProofModel.findById(req.params.id);
    if (!proof) return notFound();

    if (OFFICE_ROLES.includes(req.user!.role)) {
      if (!canAccessCampaign(await accessibleCampaignIds(req), proof.campaign)) return notFound();
    } else {
      const ctx = await getFieldContext(req);
      const event = await EventModel.findById(proof.event);
      if (!ctx || !event || !(await getFieldEventAccess(ctx, event)).hasAccess) return notFound();
    }

    await sendProofFile(res, proof);
  } catch (error) {
    handleControllerError(res, "Proof file", error);
  }
};

// ---------- POST /api/v1/proofs ----------
// multipart/form-data: file, event, type, caption?, lat?, lng?, capturedAt?

export const uploadOfficeProof = async (req: Request, res: Response): Promise<Response> => {
  try {
    const eventId = req.body?.event;
    const event = isValidId(eventId) ? await EventModel.findById(eventId) : null;
    if (!event || !canAccessCampaign(await accessibleCampaignIds(req), event.campaign)) {
      await discardTempFile(req.file?.path);
      return res.status(404).json({ message: "Event not found" });
    }
    if (!OFFICE_UPLOAD_STATUSES.includes(event.status)) {
      await discardTempFile(req.file?.path);
      return res.status(400).json({ message: `Proofs can't be added to a ${event.status} event` });
    }

    const result = await createProofFromUpload(req, event);
    return res.status(result.status).json(result.body);
  } catch (error) {
    await discardTempFile(req.file?.path);
    return handleControllerError(res, "Upload proof", error);
  }
};

// ---------- PATCH /api/v1/proofs/:id/review ----------
// Body: { status: "Approved" | "Rejected" | "Pending", reason? }  (reason required to reject)

export const reviewProof = async (req: Request, res: Response): Promise<Response> => {
  try {
    const proof = isValidId(req.params.id) ? await ProofModel.findById(req.params.id) : null;
    if (!proof || !canAccessCampaign(await accessibleCampaignIds(req), proof.campaign)) {
      return res.status(404).json({ message: "Proof not found" });
    }

    const status = req.body?.status as ProofStatus;
    if (!PROOF_STATUS.includes(status)) {
      return res.status(400).json({ message: `Status must be one of: ${PROOF_STATUS.join(", ")}` });
    }

    const event = await EventModel.findById(proof.event).select("status");
    if (event?.status === "Verified") {
      return res.status(400).json({ message: "This event is verified. Its proofs are locked." });
    }

    if (status === "Rejected") {
      const reason = nonEmptyString(req.body?.reason);
      if (!reason) return res.status(400).json({ message: "A reason is required to reject a proof" });
      proof.rejectReason = reason;
    } else {
      proof.set("rejectReason", undefined);
    }

    proof.status = status;
    if (status === "Pending") {
      proof.set("reviewedBy", undefined);
      proof.set("reviewedAt", undefined);
    } else {
      proof.reviewedBy = new Types.ObjectId(req.user!.userId);
      proof.reviewedAt = new Date();
    }

    await proof.save();
    return res.status(200).json({
      message: `Proof ${status.toLowerCase()}`,
      proof,
      summary: await getProofSummary(proof.event),
    });
  } catch (error) {
    return handleControllerError(res, "Review proof", error);
  }
};

// ---------- DELETE /api/v1/proofs/:id ----------

export const deleteOfficeProof = async (req: Request, res: Response): Promise<Response> => {
  try {
    const proof = isValidId(req.params.id) ? await ProofModel.findById(req.params.id) : null;
    if (!proof || !canAccessCampaign(await accessibleCampaignIds(req), proof.campaign)) {
      return res.status(404).json({ message: "Proof not found" });
    }

    const event = await EventModel.findById(proof.event).select("status");
    if (event?.status === "Verified") {
      return res.status(400).json({ message: "This event is verified. Its proofs are locked." });
    }

    await deleteProof(proof);
    return res.status(200).json({ message: "Proof deleted" });
  } catch (error) {
    return handleControllerError(res, "Delete proof", error);
  }
};
