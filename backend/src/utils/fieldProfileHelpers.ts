import crypto from "crypto";
import type { Document, Types } from "mongoose";
import UserModel from "../models/userModel.js";
import {
  PAYOUT_METHODS,
  buildBankAccount,
  buildPan,
  type IPayoutDetails,
  type PayoutMethod,
} from "../models/schemas/payoutDetailsSchema.js";
import { nonEmptyString, normalizePhone, isValidPhone, isValidEmail } from "./requestHelpers.js";

type WithPayoutDetails = Document & { payoutDetails: IPayoutDetails };

// null or "" means "clear this field"
export const isClearValue = (value: unknown): boolean =>
  value === null || (typeof value === "string" && !value.trim());

// Phone in any format -> stored format, or null if invalid
export const parsePhone = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const phone = normalizePhone(value);
  return isValidPhone(phone) ? phone : null;
};

export const parseEmail = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return isValidEmail(email) ? email : null;
};

// ---------- payout details ----------
// Body: { preferredMethod?, upiId?, bank?: { holderName, accountNumber, ifsc, bankName? }, pan? }
// Returns an error message, or null when the changes were applied.
// Any change sends KYC back to "Submitted".

export const applyPayoutDetailsChanges = (doc: WithPayoutDetails, body: Record<string, any>): string | null => {
  let changed = false;

  if (body.preferredMethod !== undefined) {
    if (!PAYOUT_METHODS.includes(body.preferredMethod as PayoutMethod)) {
      return `Method must be one of: ${PAYOUT_METHODS.join(", ")}`;
    }
    doc.set("payoutDetails.preferredMethod", body.preferredMethod);
    changed = true;
  }

  if (body.upiId !== undefined) {
    if (isClearValue(body.upiId)) doc.set("payoutDetails.upiId", undefined);
    else if (typeof body.upiId === "string") doc.set("payoutDetails.upiId", body.upiId.trim().toLowerCase());
    else return "UPI ID must be text";
    changed = true;
  }

  if (body.bank !== undefined) {
    if (body.bank === null) {
      doc.set("payoutDetails.bank", undefined);
    } else {
      const { holderName, accountNumber, ifsc, bankName } = body.bank ?? {};
      if (typeof holderName !== "string" || typeof accountNumber !== "string" || typeof ifsc !== "string") {
        return "Bank details need holderName, accountNumber and ifsc";
      }
      try {
        doc.set(
          "payoutDetails.bank",
          buildBankAccount({
            holderName,
            accountNumber,
            ifsc,
            ...(typeof bankName === "string" && bankName.trim() ? { bankName } : {}),
          })
        );
      } catch (error) {
        return (error as Error).message;
      }
    }
    changed = true;
  }

  if (body.pan !== undefined) {
    if (isClearValue(body.pan)) {
      doc.set("payoutDetails.panEncrypted", undefined);
      doc.set("payoutDetails.panLast4", undefined);
    } else if (typeof body.pan === "string") {
      try {
        const { panEncrypted, panLast4 } = buildPan(body.pan);
        doc.set("payoutDetails.panEncrypted", panEncrypted);
        doc.set("payoutDetails.panLast4", panLast4);
      } catch (error) {
        return (error as Error).message;
      }
    } else {
      return "PAN must be text";
    }
    changed = true;
  }

  if (!changed) return "Nothing to update";

  // New details must be checked again before anyone is paid
  doc.set("payoutDetails.kycStatus", "Submitted");
  doc.set("payoutDetails.kycVerifiedBy", undefined);
  doc.set("payoutDetails.kycVerifiedAt", undefined);
  doc.set("payoutDetails.kycRejectionReason", undefined);
  return null;
};

// ---------- KYC review ----------
// Body: { status: "Verified" } or { status: "Rejected", reason }
// Returns an error message, or null when the review was applied.

export const applyKycReview = (
  doc: WithPayoutDetails,
  body: Record<string, any>,
  reviewerId: string
): string | null => {
  const { status, reason } = body;
  if (status !== "Verified" && status !== "Rejected") return "Status must be Verified or Rejected";

  const details = doc.payoutDetails;

  if (status === "Verified") {
    const hasMethodDetails = details.preferredMethod === "UPI" ? !!details.upiId : !!details.bank;
    if (!hasMethodDetails) {
      return `Add ${details.preferredMethod === "UPI" ? "a UPI ID" : "bank details"} before verifying`;
    }
    doc.set("payoutDetails.kycStatus", "Verified");
    doc.set("payoutDetails.kycVerifiedBy", reviewerId);
    doc.set("payoutDetails.kycVerifiedAt", new Date());
    doc.set("payoutDetails.kycRejectionReason", undefined);
    return null;
  }

  const rejectionReason = nonEmptyString(reason);
  if (!rejectionReason) return "A reason is required to reject KYC";
  doc.set("payoutDetails.kycStatus", "Rejected");
  doc.set("payoutDetails.kycRejectionReason", rejectionReason);
  doc.set("payoutDetails.kycVerifiedBy", undefined);
  doc.set("payoutDetails.kycVerifiedAt", undefined);
  return null;
};

// ---------- field-portal login ----------
// They sign in with OTP, so the password is random and never shown to anyone.

export const createFieldLogin = async (input: {
  name: string;
  email: string;
  phoneNumber: string;
  role: "POC" | "Volunteer" | "Vendor";
  profileId: Types.ObjectId;
  profileModel: "Poc" | "Volunteer" | "Vendor";
}): Promise<Types.ObjectId> => {
  const user = await UserModel.create({
    name: input.name,
    email: input.email,
    phoneNumber: input.phoneNumber,
    role: input.role,
    password: crypto.randomBytes(24).toString("base64url"),
    profile: input.profileId,
    profileModel: input.profileModel,
  });
  return user._id as Types.ObjectId;
};