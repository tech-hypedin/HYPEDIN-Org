import type { Request, Response } from "express";
import { Types } from "mongoose";
import PayoutModel, {
  PAYEE_TYPES,
  PAYOUT_STATUS,
  UTR_PATTERN,
  type IPayout,
  type PayeeType,
  type PayoutStatus,
} from "../models/payoutModel.js";
import PayoutBatchModel, { type IPayoutBatch } from "../models/payoutBatchModel.js";
import EventModel from "../models/eventModel.js";
import { PAYOUT_METHODS, type PayoutMethod } from "../models/schemas/payoutDetailsSchema.js";
import { accessibleCampaignIds, canAccessCampaign } from "../utils/campaignAccess.js";
import { decrypt } from "../utils/encryption.js";
import {
  adjustCampaignBudget,
  budgetDelta,
  changePayoutStatus,
  generatePayoutsForEvent,
  loadPayee,
  payeeLabel,
  payoutBlocker,
  refreshBatch,
  toCsv,
} from "../utils/payoutHelpers.js";
import {
  handleControllerError,
  isValidId,
  nonEmptyString,
  parseNumberInRange,
  parsePagination,
  queryString,
} from "../utils/requestHelpers.js";

const MAX_BULK = 500;
const EDITABLE_STATUSES: PayoutStatus[] = ["Pending", "OnHold"];

const POPULATE = [
  { path: "volunteer", select: "name phoneNumber city" },
  { path: "vendor", select: "name phoneNumber city" },
  { path: "event", select: "code date campus", populate: { path: "campus", select: "name city" } },
  { path: "campaign", select: "name code brand" },
];

const isAdmin = (req: Request): boolean => req.user?.role === "Admin";

// Loads a payout the current user may see, or sends 404 and returns null
const loadPayout = async (req: Request, res: Response, id: unknown = req.params.id): Promise<IPayout | null> => {
  const payout = isValidId(id) ? await PayoutModel.findById(id) : null;
  if (!payout || !canAccessCampaign(await accessibleCampaignIds(req), payout.campaign)) {
    res.status(404).json({ message: "Payout not found" });
    return null;
  }
  return payout;
};

// Builds the list filter from the query string (shared by the list and the stats)
const buildFilter = async (req: Request): Promise<Record<string, unknown> | string> => {
  const allowed = await accessibleCampaignIds(req);
  const conditions: Record<string, unknown>[] = [];
  if (allowed !== null) conditions.push({ campaign: { $in: allowed } });

  for (const field of ["campaign", "event", "volunteer", "vendor", "batch"] as const) {
    const value = queryString(req.query[field]);
    if (!value) continue;
    if (!isValidId(value)) return `Invalid ${field}`;
    conditions.push({ [field]: new Types.ObjectId(value) });
  }

  const status = queryString(req.query.status);
  if (status) {
    if (!PAYOUT_STATUS.includes(status as PayoutStatus)) return `Status must be one of: ${PAYOUT_STATUS.join(", ")}`;
    conditions.push({ status });
  }

  const payeeType = queryString(req.query.payeeType);
  if (payeeType) {
    if (!PAYEE_TYPES.includes(payeeType as PayeeType)) return "payeeType must be Volunteer or Vendor";
    conditions.push({ payeeType });
  }

  return conditions.length ? { $and: conditions } : {};
};

// ---------- GET /api/v1/payouts ----------
// Query: ?status=Pending&campaign=&event=&payeeType=&volunteer=&vendor=&batch=&page=1&limit=50

export const listPayouts = async (req: Request, res: Response): Promise<Response> => {
  try {
    const filter = await buildFilter(req);
    if (typeof filter === "string") return res.status(400).json({ message: filter });
    const { page, limit, skip } = parsePagination(req.query, 50, 200);

    const [payouts, total] = await Promise.all([
      PayoutModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate(POPULATE),
      PayoutModel.countDocuments(filter),
    ]);

    return res.status(200).json({
      payouts,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    return handleControllerError(res, "List payouts", error);
  }
};

// ---------- GET /api/v1/payouts/stats ----------
// Same filters as the list. Count and ₹ per status, for the Payments page cards.

export const getPayoutStats = async (req: Request, res: Response): Promise<Response> => {
  try {
    const filter = await buildFilter(req);
    if (typeof filter === "string") return res.status(400).json({ message: filter });

    const rows = await PayoutModel.aggregate<{ _id: PayoutStatus; count: number; amount: number }>([
      { $match: filter },
      { $group: { _id: "$status", count: { $sum: 1 }, amount: { $sum: "$amount" } } },
    ]);

    const byStatus = Object.fromEntries(
      PAYOUT_STATUS.map((status) => {
        const row = rows.find((item) => item._id === status);
        return [status, { count: row?.count ?? 0, amount: Math.round((row?.amount ?? 0) * 100) / 100 }];
      })
    ) as Record<PayoutStatus, { count: number; amount: number }>;

    return res.status(200).json({ byStatus });
  } catch (error) {
    return handleControllerError(res, "Payout stats", error);
  }
};

// ---------- GET /api/v1/payouts/:id ----------

export const getPayout = async (req: Request, res: Response): Promise<Response> => {
  try {
    const payout = await loadPayout(req, res);
    if (!payout) return res;
    await payout.populate([
      ...POPULATE,
      { path: "assignment", select: "role service checkInAt checkOutAt rating" },
      { path: "approvedBy", select: "name" },
      { path: "paidRecordedBy", select: "name" },
      { path: "batch", select: "code method exportedAt" },
    ]);

    // Can it be approved right now? (shown next to the Approve button)
    const blocker = payoutBlocker(await loadPayee(payout));
    return res.status(200).json({ payout, payoutBlocker: blocker });
  } catch (error) {
    return handleControllerError(res, "Get payout", error);
  }
};

// ---------- POST /api/v1/payouts/generate ----------
// Body: { event }. Creates payouts for the event's checked-out crew (runs automatically on Verified too).

export const generateEventPayouts = async (req: Request, res: Response): Promise<Response> => {
  try {
    const event = isValidId(req.body?.event) ? await EventModel.findById(req.body.event).select("campaign status") : null;
    if (!event || !canAccessCampaign(await accessibleCampaignIds(req), event.campaign)) {
      return res.status(404).json({ message: "Event not found" });
    }
    if (event.status !== "Verified") {
      return res.status(400).json({ message: "Payouts are created once the event is Verified" });
    }

    const result = await generatePayoutsForEvent(event._id as Types.ObjectId, req.user!.userId);
    return res.status(200).json({ message: `${result.created} payout(s) created`, ...result });
  } catch (error) {
    return handleControllerError(res, "Generate payouts", error);
  }
};

// ---------- PATCH /api/v1/payouts/:id ----------
// Body: any of { quantity, allowance, deductions, deductionNote, notes }  (only while Pending / On hold)

export const updatePayout = async (req: Request, res: Response): Promise<Response> => {
  try {
    const payout = await loadPayout(req, res);
    if (!payout) return res;
    if (!EDITABLE_STATUSES.includes(payout.status)) {
      return res.status(400).json({ message: `A ${payout.status} payout can't be edited. Move it back to Pending first.` });
    }

    const body = req.body ?? {};
    for (const field of ["quantity", "allowance", "deductions"] as const) {
      if (body[field] === undefined) continue;
      const value = parseNumberInRange(body[field], 0, 10_000_000);
      if (value === null) return res.status(400).json({ message: `${field} must be a positive number` });
      payout[field] = Math.round(value * 100) / 100;
    }

    for (const field of ["deductionNote", "notes"] as const) {
      if (body[field] === undefined) continue;
      const text = nonEmptyString(body[field]);
      if (text) payout[field] = text.slice(0, 500);
      else payout.set(field, undefined);
    }

    await payout.save(); // the model recalculates gross and amount
    return res.status(200).json({ message: "Payout updated", payout });
  } catch (error) {
    return handleControllerError(res, "Update payout", error);
  }
};

// ---------- PATCH /api/v1/payouts/:id/status ----------
// Body: { status: "Approved" | "OnHold" | "Pending" | "Cancelled", reason? }

export const updatePayoutStatus = async (req: Request, res: Response): Promise<Response> => {
  try {
    const payout = await loadPayout(req, res);
    if (!payout) return res;

    const next = req.body?.status as PayoutStatus;
    if (!PAYOUT_STATUS.includes(next)) {
      return res.status(400).json({ message: `Status must be one of: ${PAYOUT_STATUS.join(", ")}` });
    }

    const error = await changePayoutStatus(payout, next, {
      userId: req.user!.userId,
      isAdmin: isAdmin(req),
      reason: nonEmptyString(req.body?.reason),
    });
    if (error) return res.status(400).json({ message: error });

    return res.status(200).json({ message: `Payout is now ${next}`, payout });
  } catch (error) {
    return handleControllerError(res, "Payout status", error);
  }
};

// ---------- POST /api/v1/payouts/bulk-status ----------
// Body: { ids: [...], status, reason? }  e.g. "Approve all" on the payout queue

export const bulkUpdatePayoutStatus = async (req: Request, res: Response): Promise<Response> => {
  try {
    const ids: unknown = req.body?.ids;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_BULK || !ids.every(isValidId)) {
      return res.status(400).json({ message: `Send 1 to ${MAX_BULK} payout ids` });
    }
    const next = req.body?.status as PayoutStatus;
    if (!PAYOUT_STATUS.includes(next)) {
      return res.status(400).json({ message: `Status must be one of: ${PAYOUT_STATUS.join(", ")}` });
    }

    const allowed = await accessibleCampaignIds(req);
    const reason = nonEmptyString(req.body?.reason);
    const payouts = await PayoutModel.find({ _id: { $in: [...new Set(ids as string[])] } });

    const failed: { id: string; message: string }[] = [];
    let updated = 0;
    for (const payout of payouts) {
      if (!canAccessCampaign(allowed, payout.campaign)) {
        failed.push({ id: String(payout._id), message: "Not found" });
        continue;
      }
      const error = await changePayoutStatus(payout, next, { userId: req.user!.userId, isAdmin: isAdmin(req), reason });
      if (error) failed.push({ id: String(payout._id), message: error });
      else updated += 1;
    }

    return res.status(200).json({ message: `${updated} payout(s) moved to ${next}`, updated, failed });
  } catch (error) {
    return handleControllerError(res, "Bulk payout status", error);
  }
};

// ---------- CSV export (Admin only) ----------

const CSV_HEADERS: Record<PayoutMethod, string[]> = {
  UPI: ["Payout ID", "Batch", "Payee Name", "UPI ID", "Amount (INR)", "Event", "Campaign", "Narration"],
  NEFT: ["Payout ID", "Batch", "Beneficiary Name", "Account Number", "IFSC", "Bank", "Amount (INR)", "Event", "Campaign", "Narration"],
};

// Builds the CSV for a batch from its payouts, decrypting bank details. Returns the CSV or an error.
const buildBatchCsv = async (batchId: Types.ObjectId, code: string, method: PayoutMethod): Promise<{ csv: string } | { error: string }> => {
  const payouts = await PayoutModel.find({ batch: batchId, status: "Exported" })
    .sort({ createdAt: 1 })
    .populate<{ event: { code: string } }>("event", "code")
    .populate<{ campaign: { code: string } }>("campaign", "code");

  const rows: unknown[][] = [];
  const problems: string[] = [];

  for (const payout of payouts) {
    const payee = await loadPayee(payout as unknown as IPayout, true);
    const blocker = payoutBlocker(payee);
    const details = payee?.payoutDetails;
    if (blocker || !details || details.preferredMethod !== method) {
      problems.push(`${payee?.name ?? String(payout._id)}: ${blocker ?? `now prefers ${details?.preferredMethod}`}`);
      continue;
    }

    const narration = `HYPEDIN ${payout.campaign?.code ?? ""} ${payout.event?.code ?? ""}`.trim().slice(0, 30);
    if (method === "UPI") {
      rows.push([payout._id, code, payee!.name, details.upiId, payout.amount.toFixed(2), payout.event?.code, payout.campaign?.code, narration]);
    } else {
      const bank = details.bank!;
      rows.push([
        payout._id,
        code,
        bank.holderName,
        decrypt(bank.accountNumberEncrypted),
        bank.ifsc,
        bank.bankName ?? "",
        payout.amount.toFixed(2),
        payout.event?.code,
        payout.campaign?.code,
        narration,
      ]);
    }
  }

  // Never hand finance a file where someone's details changed after approval
  if (problems.length > 0) {
    return { error: `Payout details changed for: ${problems.join("; ")}. Mark those payouts Failed and re-approve them after checking KYC.` };
  }
  return { csv: toCsv(CSV_HEADERS[method], rows) };
};

const sendCsv = (res: Response, fileName: string, csv: string): Response => {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
  res.setHeader("Cache-Control", "no-store");
  return res.status(200).send("﻿" + csv); // BOM so Excel reads ₹ / names correctly
};

// Next free batch code for today: PB-20261216-01, -02, ...
const nextBatchCode = async (): Promise<string> => {
  const day = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).replace(/-/g, "");
  const prefix = `PB-${day}-`;
  const existing = await PayoutBatchModel.find({ code: new RegExp(`^${prefix}\\d+$`) }).select("code").lean();
  const highest = existing.reduce((max, batch) => Math.max(max, Number(batch.code.slice(prefix.length)) || 0), 0);
  return `${prefix}${String(highest + 1).padStart(2, "0")}`;
};

// Creates a batch with the next free code (retries if two exports pick the same code)
const createBatch = async (input: {
  method: PayoutMethod;
  payoutCount: number;
  userId: string;
  campaignId?: Types.ObjectId;
  ip?: string;
}): Promise<IPayoutBatch> => {
  for (let attempt = 0; ; attempt++) {
    try {
      return await PayoutBatchModel.create({
        code: await nextBatchCode(),
        method: input.method,
        ...(input.campaignId ? { campaign: input.campaignId } : {}),
        payoutCount: input.payoutCount,
        totalAmount: 0,
        exportedBy: input.userId,
        lastDownloadedBy: input.userId,
        lastDownloadedAt: new Date(),
        ...(input.ip ? { exportIp: input.ip } : {}),
      });
    } catch (error) {
      const duplicate = typeof error === "object" && error !== null && "code" in error && error.code === 11000;
      if (!duplicate || attempt >= 4) throw error;
    }
  }
};

// ---------- POST /api/v1/payouts/export ----------
// Body: { method: "UPI" | "NEFT", campaign? }
// Takes every Approved payout whose payee prefers that method, marks them Exported in a new batch,
// and downloads the CSV. Payees whose KYC / details aren't ready are skipped (listed in a header).

export const exportPayouts = async (req: Request, res: Response): Promise<Response> => {
  try {
    const method = req.body?.method as PayoutMethod;
    if (!PAYOUT_METHODS.includes(method)) {
      return res.status(400).json({ message: `Method must be one of: ${PAYOUT_METHODS.join(", ")}` });
    }

    let campaignId: Types.ObjectId | undefined;
    const campaign = req.body?.campaign;
    if (campaign !== undefined && campaign !== "") {
      if (!isValidId(campaign)) return res.status(400).json({ message: "Invalid campaign" });
      campaignId = new Types.ObjectId(campaign);
    }
    const filter: Record<string, unknown> = { status: "Approved", ...(campaignId ? { campaign: campaignId } : {}) };

    // Pick the payouts that can go in this file
    const candidates = await PayoutModel.find(filter).limit(2000);
    const chosen: { payout: IPayout; label: string }[] = [];
    const skipped: string[] = [];
    for (const payout of candidates) {
      const payee = await loadPayee(payout);
      const blocker = payoutBlocker(payee);
      if (blocker) {
        skipped.push(`${payee?.name ?? payout._id}: ${blocker}`);
        continue;
      }
      if (payee!.payoutDetails!.preferredMethod !== method) continue;
      chosen.push({ payout, label: payeeLabel(payee!.payoutDetails!) });
    }
    if (chosen.length === 0) {
      return res.status(400).json({ message: `No approved payouts ready for ${method}`, skipped });
    }

    // Create the batch, then claim the payouts (only ones still Approved, in case of a parallel export)
    const batch = await createBatch({
      method,
      payoutCount: chosen.length,
      userId: req.user!.userId,
      ...(campaignId ? { campaignId } : {}),
      ...(req.ip ? { ip: req.ip } : {}),
    });

    const now = new Date();
    for (const { payout, label } of chosen) {
      await PayoutModel.updateOne(
        { _id: payout._id, status: "Approved" },
        { $set: { status: "Exported", batch: batch._id, method, payeeLabel: label, exportedAt: now } }
      );
    }

    const totals = await PayoutModel.aggregate<{ count: number; amount: number }>([
      { $match: { batch: batch._id } },
      { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: "$amount" } } },
    ]);
    if (!totals[0]) {
      await batch.deleteOne();
      return res.status(409).json({ message: "These payouts were just exported by someone else" });
    }
    batch.payoutCount = totals[0].count;
    batch.totalAmount = Math.round(totals[0].amount * 100) / 100;
    await batch.save();

    const result = await buildBatchCsv(batch._id as Types.ObjectId, batch.code, method);
    if ("error" in result) return res.status(409).json({ message: result.error, batch });

    res.setHeader("X-Batch-Code", batch.code);
    res.setHeader("X-Skipped-Count", String(skipped.length));
    res.setHeader("Access-Control-Expose-Headers", "X-Batch-Code, X-Skipped-Count, Content-Disposition");
    return sendCsv(res, `${batch.code}-${method}.csv`, result.csv);
  } catch (error) {
    return handleControllerError(res, "Export payouts", error);
  }
};

// ---------- GET /api/v1/payouts/batches ----------

export const listBatches = async (req: Request, res: Response): Promise<Response> => {
  try {
    const { page, limit, skip } = parsePagination(req.query, 20, 100);
    const [batches, total] = await Promise.all([
      PayoutBatchModel.find()
        .sort({ exportedAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("exportedBy", "name")
        .populate("campaign", "name code"),
      PayoutBatchModel.countDocuments(),
    ]);
    return res.status(200).json({ batches, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) {
    return handleControllerError(res, "List batches", error);
  }
};

// ---------- GET /api/v1/payouts/batches/:id ----------

export const getBatch = async (req: Request, res: Response): Promise<Response> => {
  try {
    const batch = isValidId(req.params.id)
      ? await PayoutBatchModel.findById(req.params.id).populate("exportedBy", "name").populate("lastDownloadedBy", "name")
      : null;
    if (!batch) return res.status(404).json({ message: "Batch not found" });

    const payouts = await PayoutModel.find({ batch: batch._id }).sort({ createdAt: 1 }).populate(POPULATE);
    return res.status(200).json({ batch, payouts });
  } catch (error) {
    return handleControllerError(res, "Get batch", error);
  }
};

// ---------- GET /api/v1/payouts/batches/:id/csv ----------
// Download the batch's file again (every download is counted on the batch)

export const downloadBatchCsv = async (req: Request, res: Response): Promise<Response> => {
  try {
    const batch = isValidId(req.params.id) ? await PayoutBatchModel.findById(req.params.id) : null;
    if (!batch) return res.status(404).json({ message: "Batch not found" });

    const result = await buildBatchCsv(batch._id as Types.ObjectId, batch.code, batch.method);
    if ("error" in result) return res.status(409).json({ message: result.error });

    batch.downloadCount += 1;
    batch.lastDownloadedBy = new Types.ObjectId(req.user!.userId);
    batch.lastDownloadedAt = new Date();
    await batch.save();

    return sendCsv(res, `${batch.code}-${batch.method}.csv`, result.csv);
  } catch (error) {
    return handleControllerError(res, "Download batch", error);
  }
};

// Records the result of one payment. Returns an error message or null.
const recordPayment = async (
  payout: IPayout,
  input: { result: unknown; utr: unknown; paidAt: unknown; reason: unknown },
  userId: string
): Promise<string | null> => {
  if (payout.status !== "Exported") return `This payout is ${payout.status}, not Exported`;

  if (input.result === "Paid") {
    const utr = typeof input.utr === "string" ? input.utr.trim().toUpperCase() : "";
    if (!UTR_PATTERN.test(utr)) return "UTR must be 10-22 letters or digits";
    const taken = await PayoutModel.exists({ utr, _id: { $ne: payout._id } });
    if (taken) return `UTR ${utr} is already recorded on another payout`;

    let paidAt = new Date();
    if (typeof input.paidAt === "string" && input.paidAt) {
      const date = new Date(input.paidAt);
      if (Number.isNaN(date.getTime()) || date.getTime() > Date.now() + 60_000) return "Invalid payment date";
      paidAt = date;
    }
    payout.status = "Paid";
    payout.utr = utr;
    payout.paidAt = paidAt;
    payout.paidRecordedBy = new Types.ObjectId(userId);
  } else if (input.result === "Failed") {
    const reason = nonEmptyString(input.reason);
    if (!reason) return "Say why the payment failed";
    payout.status = "Failed";
    payout.failureReason = reason;
    payout.set("utr", undefined);
    await adjustCampaignBudget(payout.campaign, budgetDelta("Exported", "Failed", payout.amount));
  } else {
    return "result must be Paid or Failed";
  }

  await payout.save();
  return null;
};

// ---------- POST /api/v1/payouts/:id/payment ----------
// Body: { result: "Paid", utr, paidAt? } or { result: "Failed", reason }

export const recordPayoutPayment = async (req: Request, res: Response): Promise<Response> => {
  try {
    const payout = await loadPayout(req, res);
    if (!payout) return res;

    const body = req.body ?? {};
    const error = await recordPayment(payout, { result: body.result, utr: body.utr, paidAt: body.paidAt, reason: body.reason }, req.user!.userId);
    if (error) return res.status(400).json({ message: error });

    if (payout.batch) await refreshBatch(payout.batch);
    return res.status(200).json({ message: `Payout marked ${payout.status}`, payout });
  } catch (error) {
    return handleControllerError(res, "Record payment", error, "This UTR is already recorded on another payout");
  }
};

// ---------- POST /api/v1/payouts/batches/:id/payments ----------
// Body: { rows: [{ payoutId, utr, paidAt? } | { payoutId, failed: true, reason }] }
// For pasting back finance's bank statement (the frontend reads their CSV and sends rows).

export const recordBatchPayments = async (req: Request, res: Response): Promise<Response> => {
  try {
    const batch = isValidId(req.params.id) ? await PayoutBatchModel.findById(req.params.id) : null;
    if (!batch) return res.status(404).json({ message: "Batch not found" });

    const rows: unknown = req.body?.rows;
    if (!Array.isArray(rows) || rows.length === 0 || rows.length > MAX_BULK) {
      return res.status(400).json({ message: `Send 1 to ${MAX_BULK} rows` });
    }

    const failed: { payoutId: unknown; message: string }[] = [];
    let recorded = 0;
    for (const row of rows as Record<string, unknown>[]) {
      const payout = isValidId(row?.payoutId) ? await PayoutModel.findOne({ _id: row.payoutId, batch: batch._id }) : null;
      if (!payout) {
        failed.push({ payoutId: row?.payoutId, message: "Not in this batch" });
        continue;
      }
      try {
        const error = await recordPayment(
          payout,
          { result: row.failed === true ? "Failed" : "Paid", utr: row.utr, paidAt: row.paidAt, reason: row.reason },
          req.user!.userId
        );
        if (error) failed.push({ payoutId: row.payoutId, message: error });
        else recorded += 1;
      } catch {
        failed.push({ payoutId: row.payoutId, message: "Couldn't save (duplicate UTR?)" });
      }
    }

    await refreshBatch(batch._id as Types.ObjectId);
    return res.status(200).json({ message: `${recorded} payment(s) recorded`, recorded, failed });
  } catch (error) {
    return handleControllerError(res, "Record batch payments", error);
  }
};
