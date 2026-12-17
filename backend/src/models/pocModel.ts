import mongoose, { Schema, Document, Model, Types } from "mongoose";
import { payoutDetailsSchema, type IPayoutDetails } from "./schemas/payoutDetailsSchema.js";
import { maskUpi } from "../utils/encryption.js";

export const POC_TYPES = ["Student", "Faculty"] as const;
export type PocType = (typeof POC_TYPES)[number];

export interface IPoc extends Document {
  campus: Types.ObjectId;
  user?: Types.ObjectId; // login account, only if this POC uses the field portal
  name: string;
  type: PocType;
  designation: string;
  phoneNumber: string;
  whatsappNumber?: string;
  email?: string;
  graduationYear?: number; // students only: when they stop being a useful contact
  reliabilityScore: number; // average rating, 0–5
  ratingsCount: number;
  eventsCompleted: number;
  lastContactedAt?: Date;
  payoutDetails: IPayoutDetails;
  notes?: string;
  isActive: boolean;
  createdBy: Types.ObjectId;
}

const pocSchema = new Schema<IPoc>(
  {
    campus: { type: Schema.Types.ObjectId, ref: "Campus", required: true },
    user: { type: Schema.Types.ObjectId, ref: "User" },
    name: { type: String, required: true, trim: true },
    type: { type: String, enum: POC_TYPES, required: true },
    // "Techfest Head", "Cultural Sec", "Faculty Dean"
    designation: { type: String, required: true, trim: true },
    // Stored without spaces, e.g. "+919820411290", same as User
    phoneNumber: { type: String, required: true, unique: true, trim: true },
    whatsappNumber: { type: String, trim: true },
    email: { type: String, trim: true, lowercase: true },
    graduationYear: { type: Number, min: 2000, max: 2100 },
    // "Reliability: 4.9 / 5.0"
    reliabilityScore: { type: Number, min: 0, max: 5, default: 0 },
    ratingsCount: { type: Number, min: 0, default: 0 },
    eventsCompleted: { type: Number, min: 0, default: 0 },
    lastContactedAt: { type: Date },
    payoutDetails: { type: payoutDetailsSchema, default: () => ({}) },
    notes: { type: String, trim: true },
    isActive: { type: Boolean, default: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: (_doc, ret: Record<string, any>) => {
        // Never send full UPI, bank or PAN numbers to the frontend
        if (ret.payoutDetails?.upiId) ret.payoutDetails.upiId = maskUpi(ret.payoutDetails.upiId);
        delete ret.payoutDetails?.panEncrypted;
        delete ret.payoutDetails?.bank?.accountNumberEncrypted;
        return ret;
      },
    },
  }
);

// The "WhatsApp" button: falls back to the phone number
pocSchema.virtual("whatsappLink").get(function (this: IPoc) {
  const number = (this.whatsappNumber ?? this.phoneNumber).replace(/\D/g, "");
  return `https://wa.me/${number}`;
});

// Adds one event rating and updates the average
pocSchema.methods.addRating = function (this: IPoc, rating: number): void {
  if (rating < 0 || rating > 5) throw new Error("Rating must be between 0 and 5");
  const total = this.reliabilityScore * this.ratingsCount + rating;
  this.ratingsCount += 1;
  this.reliabilityScore = Math.round((total / this.ratingsCount) * 10) / 10;
};

// The POC Directory lists POCs per campus
pocSchema.index({ campus: 1, isActive: 1 });
pocSchema.index({ "payoutDetails.kycStatus": 1 });
// One login account can be linked to only one POC
pocSchema.index({ user: 1 }, { unique: true, sparse: true });

const PocModel: Model<IPoc> = mongoose.model<IPoc>("Poc", pocSchema);

export default PocModel;