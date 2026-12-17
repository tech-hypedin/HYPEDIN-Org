import mongoose, { Schema, Document, Model, Types } from "mongoose";
import { PAYOUT_METHODS, type PayoutMethod } from "./schemas/payoutDetailsSchema.js";

export const BATCH_STATUS = ["Exported", "PartiallyPaid", "Paid", "Closed"] as const;
export type BatchStatus = (typeof BATCH_STATUS)[number];

// One CSV export sent to finance. Also the audit log of who downloaded bank / UPI details and when.
export interface IPayoutBatch extends Document {
  code: string; // e.g. "PB-20261216-01"
  method: PayoutMethod; // one file per method: UPI or NEFT
  campaign?: Types.ObjectId; // set if the export was for one campaign only
  payoutCount: number;
  totalAmount: number; // ₹
  paidCount: number;
  paidAmount: number;
  status: BatchStatus;
  exportedBy: Types.ObjectId;
  exportedAt: Date;
  downloadCount: number; // the CSV can be downloaded again; every download is counted
  lastDownloadedBy?: Types.ObjectId;
  lastDownloadedAt?: Date;
  exportIp?: string;
  notes?: string;
}

const payoutBatchSchema = new Schema<IPayoutBatch>(
  {
    code: { type: String, required: true, uppercase: true, trim: true },
    method: { type: String, enum: PAYOUT_METHODS, required: true },
    campaign: { type: Schema.Types.ObjectId, ref: "Campaign" },
    payoutCount: { type: Number, required: true, min: 1 },
    totalAmount: { type: Number, required: true, min: 0 },
    paidCount: { type: Number, min: 0, default: 0 },
    paidAmount: { type: Number, min: 0, default: 0 },
    status: { type: String, enum: BATCH_STATUS, default: "Exported" },
    exportedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    exportedAt: { type: Date, default: Date.now },
    downloadCount: { type: Number, min: 0, default: 1 },
    lastDownloadedBy: { type: Schema.Types.ObjectId, ref: "User" },
    lastDownloadedAt: { type: Date },
    exportIp: { type: String, trim: true },
    notes: { type: String, trim: true },
  },
  { timestamps: true }
);

payoutBatchSchema.index({ code: 1 }, { unique: true });
payoutBatchSchema.index({ exportedAt: -1 });
payoutBatchSchema.index({ status: 1, exportedAt: -1 });

const PayoutBatchModel: Model<IPayoutBatch> = mongoose.model<IPayoutBatch>("PayoutBatch", payoutBatchSchema);

export default PayoutBatchModel;