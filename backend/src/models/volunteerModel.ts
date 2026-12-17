import mongoose, { Schema, Document, Model, Types } from "mongoose";
import { CREW_ROLES, type CrewRole } from "./campaignModel.js";
import {
  payoutDetailsSchema,
  sanitizePayoutDetails,
  type IPayoutDetails,
} from "./schemas/payoutDetailsSchema.js";

export interface IEmergencyContact {
  name: string;
  phoneNumber: string;
  relation?: string;
}

export interface IVolunteer extends Document {
  user?: Types.ObjectId; // field-portal login: check-in, proofs, payouts
  name: string;
  phoneNumber: string;
  email?: string;
  city: string;
  state: string; // state code, e.g. "MH"
  roleTags: CrewRole[]; // roles they can do, e.g. ["EventLead", "Sampling"]
  primaryRole?: CrewRole; // the one shown in the roster
  defaultDayRate?: number; // usual payout per day (₹), pre-fills the "Agreed Payout" box
  languages: string[];
  emergencyContact?: IEmergencyContact;
  eventsCompleted: number;
  noShowCount: number; // confirmed but didn't turn up
  ratingAverage: number; // 0–5
  ratingsCount: number;
  payoutDetails: IPayoutDetails;
  notes?: string;
  isActive: boolean;
  createdBy: Types.ObjectId;
  addRating(rating: number): void;
}

const emergencyContactSchema = new Schema<IEmergencyContact>(
  {
    name: { type: String, required: true, trim: true },
    phoneNumber: { type: String, required: true, trim: true },
    relation: { type: String, trim: true },
  },
  { _id: false }
);

const volunteerSchema = new Schema<IVolunteer>(
  {
    user: { type: Schema.Types.ObjectId, ref: "User" },
    name: { type: String, required: true, trim: true },
    // Stored without spaces, e.g. "+919820411290", same as User and POC
    phoneNumber: { type: String, required: true, unique: true, trim: true },
    email: { type: String, trim: true, lowercase: true },
    city: { type: String, required: true, trim: true },
    state: { type: String, required: true, trim: true, uppercase: true },
    roleTags: {
      type: [{ type: String, enum: CREW_ROLES }],
      validate: {
        validator: (tags: string[]) => tags.length > 0 && new Set(tags).size === tags.length,
        message: "Pick at least one role, with no repeats",
      },
    },
    primaryRole: {
      type: String,
      enum: CREW_ROLES,
      validate: {
        validator: function (this: IVolunteer, role: CrewRole) {
          return !role || this.roleTags.includes(role);
        },
        message: "Primary role must be one of the volunteer's role tags",
      },
    },
    defaultDayRate: { type: Number, min: 0 },
    languages: { type: [String], default: [] },
    emergencyContact: { type: emergencyContactSchema },
    // "Mumbai • 14 Events"
    eventsCompleted: { type: Number, min: 0, default: 0 },
    noShowCount: { type: Number, min: 0, default: 0 },
    ratingAverage: { type: Number, min: 0, max: 5, default: 0 },
    ratingsCount: { type: Number, min: 0, default: 0 },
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
        sanitizePayoutDetails(ret);
        return ret;
      },
    },
  }
);

// Share of confirmed events they actually turned up for (100 = never missed one)
volunteerSchema.virtual("attendanceRate").get(function (this: IVolunteer) {
  const total = this.eventsCompleted + this.noShowCount;
  return total === 0 ? 100 : Math.round((this.eventsCompleted / total) * 100);
});

// Adds one event rating and updates the average
volunteerSchema.methods.addRating = function (this: IVolunteer, rating: number): void {
  if (rating < 0 || rating > 5) throw new Error("Rating must be between 0 and 5");
  const total = this.ratingAverage * this.ratingsCount + rating;
  this.ratingsCount += 1;
  this.ratingAverage = Math.round((total / this.ratingsCount) * 10) / 10;
};

// If no primary role is set, use the first role tag
volunteerSchema.pre("validate", function () {
  if (!this.primaryRole && this.roleTags.length > 0) this.primaryRole = this.roleTags[0]!;
});

// The roster filters by city and role; the assignment modal filters by role + KYC
volunteerSchema.index({ city: 1, isActive: 1 });
volunteerSchema.index({ roleTags: 1, isActive: 1, "payoutDetails.kycStatus": 1 });
// One login account can be linked to only one volunteer
volunteerSchema.index({ user: 1 }, { unique: true, sparse: true });

const VolunteerModel: Model<IVolunteer> = mongoose.model<IVolunteer>("Volunteer", volunteerSchema);

export default VolunteerModel;