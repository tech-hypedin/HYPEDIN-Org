import mongoose, { Schema, Document, Model, Types } from "mongoose";

export const CAMPUS_TIERS = ["Tier1", "Tier2", "Tier3"] as const;
export const PERMISSION_RATINGS = ["Smooth", "Moderate", "Strict"] as const;

export type CampusTier = (typeof CAMPUS_TIERS)[number];
export type PermissionRating = (typeof PERMISSION_RATINGS)[number];

export interface IGeoPoint {
  type: "Point";
  coordinates: [number, number]; // [longitude, latitude] (MongoDB's order)
}

export interface ICampus extends Document {
  name: string;
  city: string;
  state: string; // state code, e.g. "MH"
  tier: CampusTier;
  address?: string;
  pincode?: string;
  location?: IGeoPoint;
  footfallScore: number;
  permissionRating: PermissionRating;
  pastBrands: string[];
  notes?: string;
  isVerified: boolean;
  isActive: boolean;
  createdBy: Types.ObjectId;
}

const geoPointSchema = new Schema<IGeoPoint>(
  {
    type: { type: String, enum: ["Point"], default: "Point", required: true },
    coordinates: {
      type: [Number],
      required: true,
      validate: {
        validator: (value: number[]) =>
          value.length === 2 &&
          value[0]! >= -180 && value[0]! <= 180 && // longitude
          value[1]! >= -90 && value[1]! <= 90, // latitude
        message: "Coordinates must be [longitude, latitude]",
      },
    },
  },
  { _id: false }
);

const campusSchema = new Schema<ICampus>(
  {
    name: { type: String, required: true, trim: true }, // e.g. "IIT Bombay"
    city: { type: String, required: true, trim: true }, // e.g. "Mumbai"
    state: { type: String, required: true, trim: true, uppercase: true }, // e.g. "MH"
    tier: { type: String, enum: CAMPUS_TIERS, required: true },
    address: { type: String, trim: true }, // e.g. "Main Convocation Lawns, Powai"
    pincode: { type: String, trim: true, match: [/^\d{6}$/, "Pincode must be 6 digits"] },
    // For the India heat map and "campuses near me" queries later
    location: { type: geoPointSchema },
    // "Footfall Score 94 / 100"
    footfallScore: { type: Number, min: 0, max: 100, default: 0 },
    // How easy it is to get permission to run events there
    permissionRating: { type: String, enum: PERMISSION_RATINGS, default: "Moderate" },
    // "Red Bull, Thums Up, Nothing"
    pastBrands: { type: [String], default: [] },
    notes: { type: String, trim: true },
    // "Verified colleges across India": false for colleges students typed in via "Others"
    isVerified: { type: Boolean, default: false },
    // Hide instead of delete: events and POCs point to campuses
    isActive: { type: Boolean, default: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true }
);

// The same college can't be added twice in one city
campusSchema.index(
  { name: 1, city: 1 },
  { unique: true, collation: { locale: "en", strength: 2 } } // case-insensitive
);

// Filters on the Sourcing CRM: tier and state
campusSchema.index({ tier: 1, state: 1, isActive: 1 });

// Geo queries (heat map, nearest campuses)
campusSchema.index({ location: "2dsphere" }, { sparse: true });

const CampusModel: Model<ICampus> = mongoose.model<ICampus>("Campus", campusSchema);

export default CampusModel;