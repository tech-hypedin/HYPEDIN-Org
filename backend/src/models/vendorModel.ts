import mongoose, { Schema, Document, Model, Types } from "mongoose";
import {
  payoutDetailsSchema,
  sanitizePayoutDetails,
  type IPayoutDetails,
} from "./schemas/payoutDetailsSchema.js";

export const VENDOR_SERVICES = [
  "Fabrication", // backdrops, stalls, standees
  "Printing", // flex, banners, merch
  "AVSound", // speakers, mics, DJ setup
  "Gaming", // consoles, screens
  "Logistics", // transport, warehousing
  "Sampling", // chillers, sampling counters
  "Manpower", // extra staff, security
  "Other",
] as const;

export const RATE_UNITS = ["Day", "Event", "Piece", "Sqft"] as const;

export type VendorService = (typeof VENDOR_SERVICES)[number];
export type RateUnit = (typeof RATE_UNITS)[number];

export interface IRateCardItem {
  item: string; // e.g. "10x10 Backdrop"
  unit: RateUnit;
  rate: number; // ₹ per unit
}

export interface IContactPerson {
  name: string;
  phoneNumber: string;
  designation?: string;
}

export interface IVendor extends Document {
  user?: Types.ObjectId; // field-portal login, to upload delivery proofs and see payouts
  name: string; // company name, e.g. "Apex Fab & Print"
  services: VendorService[];
  phoneNumber: string; // main business number
  email?: string;
  contactPerson?: IContactPerson;
  city: string; // base city
  state: string; // state code, e.g. "MH"
  serviceCities: string[]; // other cities they deliver to
  dayRate?: number; // "₹18,500 / day" on the Vendor Directory
  rateCard: IRateCardItem[];
  gstin?: string;
  eventsCompleted: number;
  ratingAverage: number;
  ratingsCount: number;
  payoutDetails: IPayoutDetails;
  notes?: string;
  isActive: boolean;
  createdBy: Types.ObjectId;
  addRating(rating: number): void;
}

const rateCardItemSchema = new Schema<IRateCardItem>(
  {
    item: { type: String, required: true, trim: true },
    unit: { type: String, enum: RATE_UNITS, required: true },
    rate: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const contactPersonSchema = new Schema<IContactPerson>(
  {
    name: { type: String, required: true, trim: true },
    phoneNumber: { type: String, required: true, trim: true },
    designation: { type: String, trim: true },
  },
  { _id: false }
);

const vendorSchema = new Schema<IVendor>(
  {
    user: { type: Schema.Types.ObjectId, ref: "User" },
    name: { type: String, required: true, trim: true },
    services: {
      type: [{ type: String, enum: VENDOR_SERVICES }],
      validate: {
        validator: (services: string[]) => services.length > 0 && new Set(services).size === services.length,
        message: "Pick at least one service, with no repeats",
      },
    },
    // Stored without spaces, e.g. "+919820411290", same as User
    phoneNumber: { type: String, required: true, unique: true, trim: true },
    email: { type: String, trim: true, lowercase: true },
    contactPerson: { type: contactPersonSchema },
    city: { type: String, required: true, trim: true },
    state: { type: String, required: true, trim: true, uppercase: true },
    serviceCities: { type: [String], default: [] },
    dayRate: { type: Number, min: 0 },
    rateCard: { type: [rateCardItemSchema], default: [] },
    // GST number, needed on vendor invoices
    gstin: {
      type: String,
      trim: true,
      uppercase: true,
      match: [/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, "Invalid GSTIN"],
    },
    eventsCompleted: { type: Number, min: 0, default: 0 },
    ratingAverage: { type: Number, min: 0, max: 5, default: 0 },
    ratingsCount: { type: Number, min: 0, default: 0 },
    // Vendors are usually paid by bank transfer, so NEFT is the default here
    payoutDetails: { type: payoutDetailsSchema, default: () => ({ preferredMethod: "NEFT" }) },
    notes: { type: String, trim: true },
    isActive: { type: Boolean, default: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: (_doc, ret: Record<string, any>) => {
        sanitizePayoutDetails(ret);
        return ret;
      },
    },
  }
);

// Adds one event rating and updates the average
vendorSchema.methods.addRating = function (this: IVendor, rating: number): void {
  if (rating < 0 || rating > 5) throw new Error("Rating must be between 0 and 5");
  const total = this.ratingAverage * this.ratingsCount + rating;
  this.ratingsCount += 1;
  this.ratingAverage = Math.round((total / this.ratingsCount) * 10) / 10;
};

// The Vendor Directory filters by city and service; the assignment modal adds KYC
vendorSchema.index({ city: 1, isActive: 1 });
vendorSchema.index({ services: 1, isActive: 1, "payoutDetails.kycStatus": 1 });
vendorSchema.index({ serviceCities: 1 });
// One login account can be linked to only one vendor
vendorSchema.index({ user: 1 }, { unique: true, sparse: true });

const VendorModel: Model<IVendor> = mongoose.model<IVendor>("Vendor", vendorSchema);

export default VendorModel;