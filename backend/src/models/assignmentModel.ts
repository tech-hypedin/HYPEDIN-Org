import mongoose, { Schema, Document, Model, Types } from "mongoose";
import { CREW_ROLES, type CrewRole } from "./campaignModel.js";
import { VENDOR_SERVICES, type VendorService } from "./vendorModel.js";

export const ASSIGNEE_TYPES = ["Volunteer", "Vendor"] as const;
export const ASSIGNMENT_STATUS = [
  "Invited", // offer sent, waiting for a reply
  "Confirmed", // accepted
  "Declined", // said no
  "CheckedIn", // arrived on site (vendors: delivered / set up)
  "CheckedOut", // work done
  "NoShow", // confirmed but didn't turn up
  "Cancelled", // we called it off
] as const;

export type AssigneeType = (typeof ASSIGNEE_TYPES)[number];
export type AssignmentStatus = (typeof ASSIGNMENT_STATUS)[number];

// Statuses that keep the person booked for that day
export const ACTIVE_ASSIGNMENT_STATUS: AssignmentStatus[] = ["Invited", "Confirmed", "CheckedIn", "CheckedOut"];
// Statuses that count as "Confirmed" on the crew counter
export const CONFIRMED_ASSIGNMENT_STATUS: AssignmentStatus[] = ["Confirmed", "CheckedIn", "CheckedOut"];

// Which status can move to which (used by the Assignment APIs)
export const ALLOWED_NEXT_ASSIGNMENT_STATUS: Record<AssignmentStatus, AssignmentStatus[]> = {
  Invited: ["Confirmed", "Declined", "Cancelled"],
  Confirmed: ["CheckedIn", "NoShow", "Cancelled"],
  Declined: ["Invited"], // invite again
  CheckedIn: ["CheckedOut"],
  CheckedOut: [], // payable once the event is Verified
  NoShow: [],
  Cancelled: ["Invited"],
};

export interface IGeoPoint {
  type: "Point";
  coordinates: [number, number]; // [lng, lat]
}

export interface IAssignment extends Document {
  event: Types.ObjectId;
  campaign: Types.ObjectId; // copied from the event, for campaign-wide lists and totals
  date: Date; // copied from the event, to stop double booking on the same day
  assigneeType: AssigneeType;
  volunteer?: Types.ObjectId;
  vendor?: Types.ObjectId;
  role?: CrewRole; // volunteers: EventLead, Photographer...
  service?: VendorService; // vendors: Fabrication, Printing...
  status: AssignmentStatus;
  isBooked: boolean; // true while status is in ACTIVE_ASSIGNMENT_STATUS (set automatically)
  rate: number; // ₹ per unit (volunteers: day rate)
  quantity: number; // days, pieces, sqft...
  allowance: number; // travel / food extras in ₹
  amount: number; // virtual: rate * quantity + allowance
  invitedAt: Date;
  respondedAt?: Date;
  declineReason?: string;
  checkInAt?: Date;
  checkInLocation?: IGeoPoint;
  checkOutAt?: Date;
  hoursWorked: number | null; // virtual
  rating?: number; // 1-5, given after the event
  ratingNote?: string;
  ratedBy?: Types.ObjectId;
  notes?: string;
  assignedBy: Types.ObjectId;
}

const geoPointSchema = new Schema<IGeoPoint>(
  {
    type: { type: String, enum: ["Point"], default: "Point" },
    coordinates: {
      type: [Number],
      validate: {
        validator: (value: number[]) =>
          value.length === 2 &&
          value[0]! >= -180 && value[0]! <= 180 &&
          value[1]! >= -90 && value[1]! <= 90,
        message: "Location must be [longitude, latitude]",
      },
    },
  },
  { _id: false }
);

const assignmentSchema = new Schema<IAssignment>(
  {
    event: { type: Schema.Types.ObjectId, ref: "Event", required: true },
    campaign: { type: Schema.Types.ObjectId, ref: "Campaign", required: true },
    date: { type: Date, required: true },
    assigneeType: { type: String, enum: ASSIGNEE_TYPES, required: true },
    volunteer: { type: Schema.Types.ObjectId, ref: "Volunteer" },
    vendor: { type: Schema.Types.ObjectId, ref: "Vendor" },
    role: { type: String, enum: CREW_ROLES },
    service: { type: String, enum: VENDOR_SERVICES },
    status: { type: String, enum: ASSIGNMENT_STATUS, default: "Invited" },
    isBooked: { type: Boolean, default: true },
    rate: { type: Number, required: true, min: 0 },
    quantity: { type: Number, min: 0, default: 1 },
    allowance: { type: Number, min: 0, default: 0 },
    invitedAt: { type: Date, default: Date.now },
    respondedAt: { type: Date },
    declineReason: { type: String, trim: true },
    checkInAt: { type: Date },
    checkInLocation: { type: geoPointSchema },
    checkOutAt: { type: Date },
    rating: { type: Number, min: 1, max: 5 },
    ratingNote: { type: String, trim: true },
    ratedBy: { type: Schema.Types.ObjectId, ref: "User" },
    notes: { type: String, trim: true },
    assignedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// What we owe for this assignment
assignmentSchema.virtual("amount").get(function (this: IAssignment) {
  return Math.round((this.rate * this.quantity + this.allowance) * 100) / 100;
});

// Hours between check-in and check-out, to one decimal place
assignmentSchema.virtual("hoursWorked").get(function (this: IAssignment) {
  if (!this.checkInAt || !this.checkOutAt) return null;
  return Math.round(((this.checkOutAt.getTime() - this.checkInAt.getTime()) / 3_600_000) * 10) / 10;
});

assignmentSchema.pre("validate", function () {
  // Exactly one of volunteer / vendor, matching assigneeType, with the right kind of role
  if (this.assigneeType === "Volunteer") {
    if (!this.volunteer) this.invalidate("volunteer", "Volunteer is required");
    if (this.vendor) this.invalidate("vendor", "A volunteer assignment can't have a vendor");
    if (!this.role) this.invalidate("role", "Crew role is required for a volunteer");
    if (this.service) this.invalidate("service", "Service is only for vendors");
  } else if (this.assigneeType === "Vendor") {
    if (!this.vendor) this.invalidate("vendor", "Vendor is required");
    if (this.volunteer) this.invalidate("volunteer", "A vendor assignment can't have a volunteer");
    if (!this.service) this.invalidate("service", "Service is required for a vendor");
    if (this.role) this.invalidate("role", "Crew role is only for volunteers");
  }

  if (this.checkInAt && this.checkOutAt && this.checkOutAt < this.checkInAt) {
    this.invalidate("checkOutAt", "Check-out can't be before check-in");
  }

  // Keep the booking flag in step with the status
  this.isBooked = ACTIVE_ASSIGNMENT_STATUS.includes(this.status);
});

// A volunteer appears at most once per event (re-inviting reuses the same record)
assignmentSchema.index(
  { event: 1, volunteer: 1 },
  { unique: true, partialFilterExpression: { volunteer: { $type: "objectId" } } }
);
// A vendor appears at most once per service per event
assignmentSchema.index(
  { event: 1, vendor: 1, service: 1 },
  { unique: true, partialFilterExpression: { vendor: { $type: "objectId" } } }
);
// A volunteer can't be booked at two events on the same day
assignmentSchema.index(
  { volunteer: 1, date: 1 },
  { unique: true, partialFilterExpression: { volunteer: { $type: "objectId" }, isBooked: true } }
);
// Crew list per event, campaign totals, a vendor's bookings, a volunteer's history
assignmentSchema.index({ event: 1, status: 1 });
assignmentSchema.index({ campaign: 1, status: 1 });
assignmentSchema.index({ vendor: 1, date: 1 });
assignmentSchema.index({ volunteer: 1, date: -1 });

const AssignmentModel: Model<IAssignment> = mongoose.model<IAssignment>("Assignment", assignmentSchema);

export default AssignmentModel;