import type { Request, Response } from "express";
import { Types } from "mongoose";
import ProofModel, {
  PROOF_MAX_BYTES,
  PROOF_MIME_TYPES,
  PROOF_REQUIREMENTS,
  PROOF_TYPES,
  type IProof,
  type ProofType,
} from "../models/proofModel.js";
import type { IEvent } from "../models/eventModel.js";
import { discardTempFile, fileMatchesType, newStoragePath, openStoredFile, storeFile, deleteStoredFile, type StoredFile } from "./fileStorage.js";
import { nonEmptyString, parseNumberInRange } from "./requestHelpers.js";

export interface ProofSummary {
  types: { type: ProofType; count: number; required: number; met: boolean }[];
  total: number;
  pendingReview: number;
  allRequirementsMet: boolean;
  missing: string[]; // e.g. ["3 more CrowdPhoto"]
}

// Counts an event's proofs against PROOF_REQUIREMENTS (Rejected proofs don't count)
export const getProofSummary = async (eventId: Types.ObjectId): Promise<ProofSummary> => {
  const rows = await ProofModel.aggregate<{ _id: { type: ProofType; status: string }; count: number }>([
    { $match: { event: eventId } },
    { $group: { _id: { type: "$type", status: "$status" }, count: { $sum: 1 } } },
  ]);

  const counted = (type: ProofType) =>
    rows.filter((row) => row._id.type === type && row._id.status !== "Rejected").reduce((sum, row) => sum + row.count, 0);

  const types = PROOF_TYPES.map((type) => {
    const count = counted(type);
    const required = PROOF_REQUIREMENTS[type] ?? 0;
    return { type, count, required, met: count >= required };
  });

  return {
    types,
    total: types.reduce((sum, item) => sum + item.count, 0),
    pendingReview: rows.filter((row) => row._id.status === "Pending").reduce((sum, row) => sum + row.count, 0),
    allRequirementsMet: types.every((item) => item.met),
    missing: types.filter((item) => !item.met).map((item) => `${item.required - item.count} more ${item.type}`),
  };
};

// Turns the uploaded file + form fields into a Proof.
// Form fields: type, caption?, lat?, lng?, capturedAt? (ISO date)
// Always cleans up the temp file. Returns the status code and JSON body to send.
export const createProofFromUpload = async (
  req: Request,
  event: IEvent,
  assignmentId?: Types.ObjectId
): Promise<{ status: number; body: Record<string, unknown> }> => {
  const file = req.file;
  if (!file) return { status: 400, body: { message: "Attach a file in the \"file\" field" } };

  let stored: StoredFile | null = null; // set once the file is in Drive, so it can be removed if saving the record fails

  try {
    const body = req.body ?? {};
    const type = body.type as ProofType;
    if (!PROOF_TYPES.includes(type)) {
      return { status: 400, body: { message: `Type must be one of: ${PROOF_TYPES.join(", ")}` } };
    }
    if (!PROOF_MIME_TYPES[type].includes(file.mimetype)) {
      return { status: 400, body: { message: `${type} accepts: ${PROOF_MIME_TYPES[type].join(", ")}` } };
    }
    if (file.size > PROOF_MAX_BYTES[type]) {
      return { status: 400, body: { message: `File is too large for ${type} (max ${PROOF_MAX_BYTES[type] / 1024 / 1024} MB)` } };
    }
    if (file.size === 0 || !(await fileMatchesType(file.path, file.mimetype))) {
      return { status: 400, body: { message: "The file's contents don't match its type" } };
    }

    const caption = nonEmptyString(body.caption);
    if (caption && caption.length > 300) return { status: 400, body: { message: "Caption is too long (max 300)" } };

    const lat = parseNumberInRange(body.lat, -90, 90);
    const lng = parseNumberInRange(body.lng, -180, 180);

    let capturedAt: Date | undefined;
    if (nonEmptyString(body.capturedAt)) {
      const date = new Date(body.capturedAt);
      // Ignore missing / nonsense phone clocks rather than rejecting the photo
      if (!Number.isNaN(date.getTime()) && date.getTime() <= Date.now() + 5 * 60_000) capturedAt = date;
    }

    const _id = new Types.ObjectId();
    stored = await storeFile(file.path, newStoragePath("proofs", file.mimetype), file.mimetype);

    const proof = await ProofModel.create({
      _id,
      event: event._id,
      campaign: event.campaign,
      ...(assignmentId ? { assignment: assignmentId } : {}),
      uploadedBy: req.user!.userId,
      type,
      fileUrl: `/api/v1/proofs/${_id.toString()}/file`,
      driveFileId: stored.fileId,
      driveLink: stored.link,
      fileName: (file.originalname || "upload").slice(0, 200),
      mimeType: file.mimetype,
      size: file.size,
      ...(caption ? { caption } : {}),
      ...(lat !== null && lng !== null ? { location: { type: "Point", coordinates: [lng, lat] } } : {}),
      ...(capturedAt ? { capturedAt } : {}),
    });

    return { status: 201, body: { message: "Proof uploaded", proof } };
  } catch (error) {
    if (stored) await deleteStoredFile(stored.fileId).catch(() => undefined);
    throw error;
  } finally {
    await discardTempFile(file.path);
  }
};

// Sends a proof's file to the browser (after the caller has checked access)
export const sendProofFile = async (res: Response, proof: IProof): Promise<void> => {
  let stream;
  try {
    stream = await openStoredFile(proof.driveFileId);
  } catch (error) {
    console.error("Open proof file:", error instanceof Error ? error.message : error);
    res.status(404).json({ message: "File not found" });
    return;
  }

  const safeName = proof.fileName.replace(/[^\w.\- ]/g, "_");
  res.setHeader("Content-Type", proof.mimeType);
  res.setHeader("Content-Length", String(proof.size));
  res.setHeader("Content-Disposition", `inline; filename="${safeName}"`);
  res.setHeader("Cache-Control", "private, max-age=3600");
  // Lets the frontend (another port / subdomain of the same site) show it in <img>
  res.setHeader("Cross-Origin-Resource-Policy", "same-site");

  stream.on("error", () => res.end());
  stream.pipe(res);
};

// Removes a proof and its file
export const deleteProof = async (proof: IProof): Promise<void> => {
  await proof.deleteOne();
  await deleteStoredFile(proof.driveFileId).catch((error) => console.error("Delete proof file:", error));
};
