import { Schema, Types } from "mongoose";
import { encrypt, maskUpi } from "../../utils/encryption.js";

export const KYC_STATUS = ["Pending", "Submitted", "Verified", "Rejected"] as const;
export const PAYOUT_METHODS = ["UPI", "NEFT"] as const;

export type KycStatus = (typeof KYC_STATUS)[number];
export type PayoutMethod = (typeof PAYOUT_METHODS)[number];

export interface IBankAccount {
  holderName: string;
  accountNumberEncrypted: string; // never sent to the frontend
  accountLast4: string; // for "HDFC •••• 4821"
  ifsc: string;
  bankName?: string;
}

export interface IPayoutDetails {
  preferredMethod: PayoutMethod;
  upiId?: string;
  bank?: IBankAccount;
  panEncrypted?: string; // never sent to the frontend
  panLast4?: string;
  kycStatus: KycStatus;
  kycVerifiedBy?: Types.ObjectId;
  kycVerifiedAt?: Date;
  kycRejectionReason?: string;
}

const bankAccountSchema = new Schema<IBankAccount>(
  {
    holderName: { type: String, required: true, trim: true },
    accountNumberEncrypted: { type: String, required: true, select: false },
    accountLast4: { type: String, required: true, match: /^\d{4}$/ },
    ifsc: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      match: [/^[A-Z]{4}0[A-Z0-9]{6}$/, "Invalid IFSC code"],
    },
    bankName: { type: String, trim: true },
  },
  { _id: false }
);

export const payoutDetailsSchema = new Schema<IPayoutDetails>(
  {
    preferredMethod: { type: String, enum: PAYOUT_METHODS, default: "UPI" },
    upiId: {
      type: String,
      trim: true,
      lowercase: true,
      match: [/^[\w.-]{2,}@[a-z]{2,}$/, "Invalid UPI ID"],
    },
    bank: { type: bankAccountSchema },
    panEncrypted: { type: String, select: false },
    panLast4: { type: String, match: /^[A-Z0-9]{4}$/ },
    kycStatus: { type: String, enum: KYC_STATUS, default: "Pending" },
    kycVerifiedBy: { type: Schema.Types.ObjectId, ref: "User" },
    kycVerifiedAt: { type: Date },
    kycRejectionReason: { type: String, trim: true },
  },
  { _id: false }
);

// ---------- helpers for controllers ----------

// Plain bank details from a form -> what gets saved
export const buildBankAccount = (input: {
  holderName: string;
  accountNumber: string;
  ifsc: string;
  bankName?: string;
}): IBankAccount => {
  const accountNumber = input.accountNumber.replace(/\s/g, "");
  if (!/^\d{9,18}$/.test(accountNumber)) throw new Error("Account number must be 9–18 digits");

  return {
    holderName: input.holderName.trim(),
    accountNumberEncrypted: encrypt(accountNumber),
    accountLast4: accountNumber.slice(-4),
    ifsc: input.ifsc.trim().toUpperCase(),
    ...(input.bankName ? { bankName: input.bankName.trim() } : {}),
  };
};

// "ABCDE1234F" -> encrypted value + last 4
export const buildPan = (pan: string): { panEncrypted: string; panLast4: string } => {
  const value = pan.trim().toUpperCase();
  if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(value)) throw new Error("Invalid PAN");
  return { panEncrypted: encrypt(value), panLast4: value.slice(-4) };
};

// Ready to pay = KYC verified + details for the chosen method
export const isPayoutReady = (details?: IPayoutDetails): boolean => {
  if (!details || details.kycStatus !== "Verified") return false;
  return details.preferredMethod === "UPI" ? !!details.upiId : !!details.bank;
};

// Used in toJSON: hides full UPI, bank and PAN numbers from the frontend
export const sanitizePayoutDetails = (ret: Record<string, any>): void => {
  const details = ret.payoutDetails;
  if (!details) return;
  if (details.upiId) details.upiId = maskUpi(details.upiId);
  delete details.panEncrypted;
  delete details.bank?.accountNumberEncrypted;
};