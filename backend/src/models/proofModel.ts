import mongoose, { Schema, Document, Model, Types } from "mongoose";

export const PROOF_TYPES = [
  "CrowdPhoto", // crowd / engagement shots ("Crowd Photos (Min 5)")
  "SetupPhoto", // backdrop, stall, branding in place
  "ProductPhoto", // sampling station, product in hand
  "Video", // short clips / reels
  "Document", // signed NOC, attendance sheet, invoice
] as const;
export const PROOF_STATUS = ["Pending", "Approved", "Rejected"] as const;

export type ProofType = (typeof PROOF_TYPES)[number];
export type ProofStatus = (typeof PROOF_STATUS)[number];

// What an event needs before it can be marked Completed (Rejected proofs don't count)
export const PROOF_REQUIREMENTS: Partial<Record<ProofType, number>> = {
  CrowdPhoto: 5,
  SetupPhoto: 1,
};

// Accepted files and size limits, per type (checked by the upload API)
export const PROOF_MIME_TYPES: Record<ProofType, string[]> = {
  CrowdPhoto: ["image/jpeg", "image/png", "image/webp", "image/heic"],
  SetupPhoto: ["image/jpeg", "image/png", "image/webp", "image/heic"],
  ProductPhoto: ["image/jpeg", "image/png", "image/webp", "image/heic"],
  Video: ["video/mp4", "video/quicktime"],
  Document: ["application/pdf", "image/jpeg", "image/png"],
};
export const PROOF_MAX_BYTES: Record<ProofType, number> = {
  CrowdPhoto: 10 * 1024 * 1024, // 10 MB
  SetupPhoto: 10 * 1024 * 1024,
  ProductPhoto: 10 * 1024 * 1024,
  Video: 100 * 1024 * 1024, // 100 MB
  Document: 10 * 1024 * 1024,
};

export interface IGeoPoint {
  type: "Point";
  coordinates: [number, number]; // [lng, lat]
}

export interface IProof extends Document {
  event: Types.ObjectId;
  campaign: Types.ObjectId; // copied from the event, for the campaign-wide live feed
  assignment?: Types.ObjectId; // the uploader's crew booking (field uploads)
  uploadedBy: Types.ObjectId; // User
  type: ProofType;
  fileUrl: string; // the app's address for the file: /api/v1/proofs/<id>/file (checks login, then streams it from Drive)
  driveFileId: string; // Google Drive file id, used to read and delete it
  driveLink: string; // Google Drive link to open it in Drive
  fileName: string; // original name from the phone
  mimeType: string;
  size: number; // bytes
  caption?: string;
  location?: IGeoPoint; // where it was taken, if the phone shared it
  capturedAt?: Date; // when it was taken (from the phone), else upload time is used
  status: ProofStatus;
  reviewedBy?: Types.ObjectId;
  reviewedAt?: Date;
  rejectReason?: string;
}

const geoPointSchema = new Schema<IGeoPoint>(
  {
    type: { type: String, enum: ["Point"], default: "Point" },
    coordinates: {
      type: [Number],
      validate: {
        validator: (value: number[]) =>
          value.length === 2 &&
          value[0]! >= -180 && value[0]! <= 180 &&
          value[1]! >= -90 && value[1]! <= 90,
        message: "Location must be [longitude, latitude]",
      },
    },
  },
  { _id: false }
);

const proofSchema = new Schema<IProof>(
  {
    event: { type: Schema.Types.ObjectId, ref: "Event", required: true },
    campaign: { type: Schema.Types.ObjectId, ref: "Campaign", required: true },
    assignment: { type: Schema.Types.ObjectId, ref: "Assignment" },
    uploadedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, enum: PROOF_TYPES, required: true },
    fileUrl: { type: String, required: true, trim: true },
    driveFileId: { type: String, required: true, trim: true },
    driveLink: { type: String, required: true, trim: true },
    fileName: { type: String, required: true, trim: true },
    mimeType: { type: String, required: true, trim: true },
    size: { type: Number, required: true, min: 1 },
    caption: { type: String, trim: true, maxlength: 300 },
    location: { type: geoPointSchema },
    capturedAt: { type: Date },
    status: { type: String, enum: PROOF_STATUS, default: "Pending" },
    reviewedBy: { type: Schema.Types.ObjectId, ref: "User" },
    reviewedAt: { type: Date },
    rejectReason: { type: String, trim: true },
  },
  { timestamps: true }
);

proofSchema.pre("validate", function () {
  // The file must be an accepted kind and size for its type
  if (this.type && this.mimeType && !PROOF_MIME_TYPES[this.type].includes(this.mimeType)) {
    this.invalidate("mimeType", `This file type isn't allowed for ${this.type}`);
  }
  if (this.type && this.size > PROOF_MAX_BYTES[this.type]) {
    this.invalidate("size", `File is too large for ${this.type}`);
  }
  if (this.status === "Rejected" && !this.rejectReason) {
    this.invalidate("rejectReason", "A reason is required to reject a proof");
  }
});

// Proof gallery per event, the requirement counts, the live feed, "My uploads"
proofSchema.index({ event: 1, type: 1, status: 1 });
proofSchema.index({ campaign: 1, createdAt: -1 });
proofSchema.index({ status: 1, createdAt: -1 });
proofSchema.index({ uploadedBy: 1, createdAt: -1 });

const ProofModel: Model<IProof> = mongoose.model<IProof>("Proof", proofSchema);

export default ProofModel;