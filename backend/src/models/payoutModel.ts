import mongoose, { Schema, Document, Model, Types } from "mongoose";
import { PAYOUT_METHODS, type PayoutMethod } from "./schemas/payoutDetailsSchema.js";

export const PAYEE_TYPES = ["Volunteer", "Vendor"] as const;
export const PAYOUT_STATUS = [
  "Pending", // created from a checked-out booking, waiting for approval
  "OnHold", // parked (missing KYC, dispute...)
  "Approved", // ready to be paid, counts against the campaign budget
  "Exported", // in a CSV sent to finance
  "Paid", // finance paid it, UTR recorded
  "Failed", // the bank / UPI transfer bounced
  "Cancelled", // won't be paid
] as const;

export type PayeeType = (typeof PAYEE_TYPES)[number];
export type PayoutStatus = (typeof PAYOUT_STATUS)[number];

// Which status can move to which (used by the Payout APIs)
export const ALLOWED_NEXT_PAYOUT_STATUS: Record<PayoutStatus, PayoutStatus[]> = {
  Pending: ["Approved", "OnHold", "Cancelled"],
  OnHold: ["Pending", "Cancelled"],
  Approved: ["Pending", "Exported", "Cancelled"],
  Exported: ["Paid", "Failed"],
  Paid: [],
  Failed: ["Approved", "Cancelled"], // fix the details, then approve again
  Cancelled: ["Pending"],
};

// Statuses whose amount counts towards the campaign's budgetUtilized
export const BUDGET_COUNTED_STATUS: PayoutStatus[] = ["Approved", "Exported", "Paid"];

// NEFT UTRs are 16-22 characters, UPI reference numbers 12 digits
export const UTR_PATTERN = /^[A-Za-z0-9]{10,22}$/;

export interface IPayout extends Document {
  assignment: Types.ObjectId; // one payout per booking
  event: Types.ObjectId;
  campaign: Types.ObjectId;
  payeeType: PayeeType;
  volunteer?: Types.ObjectId;
  vendor?: Types.ObjectId;
  // Money, copied from the booking when the payout is created (₹)
  rate: number;
  quantity: number;
  allowance: number;
  grossAmount: number; // rate * quantity + allowance
  deductions: number; // e.g. late arrival, damaged kit, TDS
  deductionNote?: string;
  amount: number; // grossAmount - deductions: what actually gets paid
  status: PayoutStatus;
  method?: PayoutMethod; // UPI / NEFT, fixed when it's exported
  payeeLabel?: string; // masked destination shown in the UI, e.g. "ra***@okaxis" or "A/c ••••4321"
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
  batch?: Types.ObjectId; // the CSV export it went out in
  exportedAt?: Date;
  utr?: string; // bank / UPI reference after payment
  paidAt?: Date;
  paidRecordedBy?: Types.ObjectId;
  failureReason?: string;
  holdReason?: string;
  notes?: string;
  createdBy: Types.ObjectId;
}

const payoutSchema = new Schema<IPayout>(
  {
    assignment: { type: Schema.Types.ObjectId, ref: "Assignment", required: true },
    event: { type: Schema.Types.ObjectId, ref: "Event", required: true },
    campaign: { type: Schema.Types.ObjectId, ref: "Campaign", required: true },
    payeeType: { type: String, enum: PAYEE_TYPES, required: true },
    volunteer: { type: Schema.Types.ObjectId, ref: "Volunteer" },
    vendor: { type: Schema.Types.ObjectId, ref: "Vendor" },
    rate: { type: Number, required: true, min: 0 },
    quantity: { type: Number, required: true, min: 0 },
    allowance: { type: Number, min: 0, default: 0 },
    grossAmount: { type: Number, required: true, min: 0 },
    deductions: { type: Number, min: 0, default: 0 },
    deductionNote: { type: String, trim: true },
    amount: { type: Number, required: true, min: 0 },
    status: { type: String, enum: PAYOUT_STATUS, default: "Pending" },
    method: { type: String, enum: PAYOUT_METHODS },
    payeeLabel: { type: String, trim: true },
    approvedBy: { type: Schema.Types.ObjectId, ref: "User" },
    approvedAt: { type: Date },
    batch: { type: Schema.Types.ObjectId, ref: "PayoutBatch" },
    exportedAt: { type: Date },
    utr: { type: String, trim: true, uppercase: true, match: [UTR_PATTERN, "UTR must be 10-22 letters or digits"] },
    paidAt: { type: Date },
    paidRecordedBy: { type: Schema.Types.ObjectId, ref: "User" },
    failureReason: { type: String, trim: true },
    holdReason: { type: String, trim: true },
    notes: { type: String, trim: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true }
);

const roundMoney = (value: number): number => Math.round(value * 100) / 100;

payoutSchema.pre("validate", function () {
  // Exactly one payee, matching payeeType
  if (this.payeeType === "Volunteer" && (!this.volunteer || this.vendor)) {
    this.invalidate("volunteer", "A volunteer payout needs a volunteer (and no vendor)");
  }
  if (this.payeeType === "Vendor" && (!this.vendor || this.volunteer)) {
    this.invalidate("vendor", "A vendor payout needs a vendor (and no volunteer)");
  }

  // The totals are always worked out here, never trusted from the request
  this.grossAmount = roundMoney(this.rate * this.quantity + (this.allowance ?? 0));
  this.deductions = roundMoney(this.deductions ?? 0);
  if (this.deductions > this.grossAmount) {
    this.invalidate("deductions", "Deductions can't be more than the gross amount");
  }
  if (this.deductions > 0 && !this.deductionNote) {
    this.invalidate("deductionNote", "Say why the amount was reduced");
  }
  this.amount = roundMoney(Math.max(0, this.grossAmount - this.deductions));

  if (this.status === "Paid" && !this.utr) this.invalidate("utr", "A UTR is required to mark a payout as paid");
  if (this.status === "Failed" && !this.failureReason) this.invalidate("failureReason", "Say why the payment failed");
  if (this.status === "OnHold" && !this.holdReason) this.invalidate("holdReason", "Say why the payout is on hold");
});

// One payout per booking
payoutSchema.index({ assignment: 1 }, { unique: true });
// A UTR belongs to one payment only
payoutSchema.index({ utr: 1 }, { unique: true, partialFilterExpression: { utr: { $type: "string" } } });
// Payout queue, campaign totals, a batch's lines, a person's payment history
payoutSchema.index({ status: 1, createdAt: -1 });
payoutSchema.index({ campaign: 1, status: 1 });
payoutSchema.index({ event: 1 });
payoutSchema.index({ batch: 1 });
payoutSchema.index({ volunteer: 1, createdAt: -1 });
payoutSchema.index({ vendor: 1, createdAt: -1 });

const PayoutModel: Model<IPayout> = mongoose.model<IPayout>("Payout", payoutSchema);

export default PayoutModel;