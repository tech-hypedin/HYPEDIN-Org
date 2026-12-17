import { Types } from "mongoose";
import PayoutModel, {
  ALLOWED_NEXT_PAYOUT_STATUS,
  BUDGET_COUNTED_STATUS,
  type IPayout,
  type PayoutStatus,
} from "../models/payoutModel.js";
import PayoutBatchModel from "../models/payoutBatchModel.js";
import AssignmentModel from "../models/assignmentModel.js";
import CampaignModel from "../models/campaignModel.js";
import VolunteerModel from "../models/volunteerModel.js";
import VendorModel from "../models/vendorModel.js";
import type { IPayoutDetails, PayoutMethod } from "../models/schemas/payoutDetailsSchema.js";
import { maskUpi } from "./encryption.js";

const roundMoney = (value: number): number => Math.round(value * 100) / 100;

// Keeps campaign.budgetUtilized equal to the sum of its Approved / Exported / Paid payouts
export const adjustCampaignBudget = async (campaignId: Types.ObjectId, delta: number): Promise<void> => {
  if (delta === 0) return;
  await CampaignModel.updateOne({ _id: campaignId }, { $inc: { budgetUtilized: roundMoney(delta) } });
};

// How much a status change moves the budget by
export const budgetDelta = (from: PayoutStatus, to: PayoutStatus, amount: number): number => {
  const before = BUDGET_COUNTED_STATUS.includes(from);
  const after = BUDGET_COUNTED_STATUS.includes(to);
  if (before === after) return 0;
  return after ? amount : -amount;
};

// Creates a Pending payout for every checked-out booking on the event that doesn't have one yet
export const generatePayoutsForEvent = async (
  eventId: Types.ObjectId,
  userId: string
): Promise<{ created: number; skipped: number }> => {
  const bookings = await AssignmentModel.find({ event: eventId, status: "CheckedOut" });
  const existing = await PayoutModel.find({ assignment: { $in: bookings.map((item) => item._id) } })
    .select("assignment")
    .lean();
  const done = new Set(existing.map((item) => item.assignment.toString()));

  let created = 0;
  for (const booking of bookings) {
    if (done.has(String(booking._id))) continue;
    try {
      await PayoutModel.create({
        assignment: booking._id,
        event: booking.event,
        campaign: booking.campaign,
        payeeType: booking.assigneeType,
        ...(booking.volunteer ? { volunteer: booking.volunteer } : {}),
        ...(booking.vendor ? { vendor: booking.vendor } : {}),
        rate: booking.rate,
        quantity: booking.quantity,
        allowance: booking.allowance,
        grossAmount: 0, // worked out by the model
        amount: 0,
        createdBy: userId,
      });
      created += 1;
    } catch (error) {
      // Another request created it at the same moment: fine
      if (!(typeof error === "object" && error !== null && "code" in error && error.code === 11000)) throw error;
    }
  }
  return { created, skipped: bookings.length - created };
};

export interface PayeeDetails {
  name: string;
  payoutDetails: IPayoutDetails | undefined;
}

// The volunteer / vendor being paid, including the encrypted bank fields (for the CSV only)
export const loadPayee = async (payout: IPayout, withSecrets = false): Promise<PayeeDetails | null> => {
  // "+field" alone returns the whole document plus the hidden field (mixing it with a field list can clash)
  const projection = withSecrets ? "+payoutDetails.bank.accountNumberEncrypted" : "name payoutDetails";
  const payee = payout.volunteer
    ? await VolunteerModel.findById(payout.volunteer).select(projection).lean()
    : await VendorModel.findById(payout.vendor).select(projection).lean();
  return payee ? { name: payee.name, payoutDetails: payee.payoutDetails as IPayoutDetails | undefined } : null;
};

// Why this person can't be paid yet, or null if they can
export const payoutBlocker = (payee: PayeeDetails | null): string | null => {
  const details = payee?.payoutDetails;
  if (!payee || !details) return "No payout details on file";
  if (details.kycStatus !== "Verified") return `KYC is ${details.kycStatus}`;
  if (details.preferredMethod === "UPI" && !details.upiId) return "No UPI ID on file";
  if (details.preferredMethod === "NEFT" && !details.bank?.ifsc) return "No bank account on file";
  return null;
};

// "ravi•••@okaxis" or "A/c ••••4321 · HDFC0001234"
export const payeeLabel = (details: IPayoutDetails): string =>
  details.preferredMethod === "UPI" && details.upiId
    ? maskUpi(details.upiId)
    : `A/c ••••${details.bank?.accountLast4 ?? "????"} · ${details.bank?.ifsc ?? ""}`;

// Moves a payout to a new status, with all the checks. Returns an error message, or null when done.
// Paid / Failed / Exported are handled by the payment and export APIs, not here.
export const changePayoutStatus = async (
  payout: IPayout,
  next: PayoutStatus,
  options: { userId: string; isAdmin: boolean; reason?: string | null }
): Promise<string | null> => {
  if (!ALLOWED_NEXT_PAYOUT_STATUS[payout.status].includes(next)) {
    return `Can't move a payout from ${payout.status} to ${next}`;
  }
  if (next === "Exported" || next === "Paid" || next === "Failed") {
    return `Use the ${next === "Exported" ? "export" : "payment"} action for this`;
  }
  if ((next === "Approved" || payout.status === "Approved") && !options.isAdmin) {
    return "Only an Admin can approve or un-approve payouts";
  }

  const from = payout.status;
  switch (next) {
    case "Approved": {
      const blocker = payoutBlocker(await loadPayee(payout));
      if (blocker) return `Can't approve: ${blocker}`;
      payout.approvedBy = new Types.ObjectId(options.userId);
      payout.approvedAt = new Date();
      payout.set("failureReason", undefined);
      break;
    }
    case "OnHold":
      if (!options.reason) return "Say why the payout is on hold";
      payout.holdReason = options.reason;
      break;
    case "Cancelled":
      if (!options.reason) return "Say why the payout is cancelled";
      payout.notes = options.reason;
      break;
    case "Pending":
      payout.set("holdReason", undefined);
      payout.set("approvedBy", undefined);
      payout.set("approvedAt", undefined);
      break;
  }

  payout.status = next;
  await payout.save();
  await adjustCampaignBudget(payout.campaign, budgetDelta(from, next, payout.amount));
  return null;
};

// Recounts a batch's paid lines and its status
export const refreshBatch = async (batchId: Types.ObjectId): Promise<void> => {
  const rows = await PayoutModel.aggregate<{ _id: PayoutStatus; count: number; amount: number }>([
    { $match: { batch: batchId } },
    { $group: { _id: "$status", count: { $sum: 1 }, amount: { $sum: "$amount" } } },
  ]);
  const paid = rows.find((row) => row._id === "Paid");
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  const open = rows.filter((row) => row._id === "Exported").reduce((sum, row) => sum + row.count, 0);
  const paidCount = paid?.count ?? 0;

  await PayoutBatchModel.updateOne(
    { _id: batchId },
    {
      $set: {
        paidCount,
        paidAmount: roundMoney(paid?.amount ?? 0),
        status: open === 0 && total > 0 ? (paidCount === total ? "Paid" : "Closed") : paidCount > 0 ? "PartiallyPaid" : "Exported",
      },
    }
  );
};

// ---------- CSV ----------

// Quotes a value for CSV, and stops spreadsheet formula injection (=, +, -, @ at the start)
export const csvCell = (value: unknown): string => {
  let text = value === undefined || value === null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export const toCsv = (header: string[], rows: unknown[][]): string =>
  [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";

export type { PayoutMethod };
