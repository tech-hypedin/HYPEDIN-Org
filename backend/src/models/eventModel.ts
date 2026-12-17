import mongoose, { Schema, Document, Model, Types } from "mongoose";

export const EVENT_STATUS = ["Scheduled", "Live", "ProofDue", "Completed", "Verified", "Cancelled"] as const;
export const NOC_STATUS = ["NotRequired", "Pending", "Approved", "Rejected"] as const;
export const METRIC_TYPES = ["Samples", "Footfall", "Demos", "Registrations"] as const;
export const KIT_STATUS = ["Pending", "Dispatched", "OnSite", "Returned", "NotNeeded"] as const;

export type EventStatus = (typeof EVENT_STATUS)[number];
export type NocStatus = (typeof NOC_STATUS)[number];
export type MetricType = (typeof METRIC_TYPES)[number];
export type KitStatus = (typeof KIT_STATUS)[number];

// Which status can move to which (used by the Event APIs)
export const ALLOWED_NEXT_EVENT_STATUS: Record<EventStatus, EventStatus[]> = {
  Scheduled: ["Live", "Cancelled"],
  Live: ["ProofDue"], // event over, proofs still to upload
  ProofDue: ["Completed"], // proofs uploaded
  Completed: ["Verified", "ProofDue"], // ops approves the proofs, or sends them back
  Verified: [], // payouts unlocked
  Cancelled: ["Scheduled"],
};

export interface IChecklistItem {
  _id: Types.ObjectId;
  label: string;
  done: boolean;
  doneBy?: Types.ObjectId;
  doneAt?: Date;
}

export interface IKitItem {
  _id: Types.ObjectId;
  item: string;
  quantity: number;
  status: KitStatus;
}

export interface IEvent extends Document {
  campaign: Types.ObjectId;
  campus: Types.ObjectId;
  poc?: Types.ObjectId; // campus POC for this event
  code: string; // e.g. "LOC-MUM-01"
  date: Date; // event day (stored as midnight UTC of that date)
  reportTime: string; // crew report time, "09:00" (IST)
  endTime?: string; // "18:00"
  venue: string; // e.g. "Main Convocation Lawns"
  status: EventStatus;
  nocStatus: NocStatus;
  nocNote?: string;
  metricType: MetricType; // what this event counts: "LIVE SAMPLING COUNT"
  metricTarget?: number; // e.g. 2000 samples
  metricCount: number; // e.g. 1420, updated live from the field portal
  footfall: number;
  checklist: Types.DocumentArray<IChecklistItem & Document>;
  inventory: Types.DocumentArray<IKitItem & Document>;
  startedAt?: Date; // when it went Live
  endedAt?: Date; // when it moved to ProofDue
  verifiedBy?: Types.ObjectId;
  verifiedAt?: Date;
  cancelReason?: string;
  notes?: string;
  createdBy: Types.ObjectId;
}

// The "On-Ground Checklist" every event starts with
export const DEFAULT_CHECKLIST = ["10x10 Backdrop Setup", "Sampling Station Stocked", "Crowd Photos (Min 5)"];

const checklistItemSchema = new Schema<IChecklistItem>({
  label: { type: String, required: true, trim: true },
  done: { type: Boolean, default: false },
  doneBy: { type: Schema.Types.ObjectId, ref: "User" },
  doneAt: { type: Date },
});

const kitItemSchema = new Schema<IKitItem>({
  item: { type: String, required: true, trim: true }, // "10x10 Backdrop", "Sampling Chiller"
  quantity: { type: Number, min: 1, default: 1 },
  status: { type: String, enum: KIT_STATUS, default: "Pending" },
});

const eventSchema = new Schema<IEvent>(
  {
    campaign: { type: Schema.Types.ObjectId, ref: "Campaign", required: true },
    campus: { type: Schema.Types.ObjectId, ref: "Campus", required: true },
    poc: { type: Schema.Types.ObjectId, ref: "Poc" },
    code: { type: String, required: true, uppercase: true, trim: true },
    date: { type: Date, required: true },
    reportTime: {
      type: String,
      default: "09:00",
      match: [/^([01]\d|2[0-3]):[0-5]\d$/, "Report time must be HH:MM (24-hour)"],
    },
    endTime: { type: String, match: [/^([01]\d|2[0-3]):[0-5]\d$/, "End time must be HH:MM (24-hour)"] },
    venue: { type: String, required: true, trim: true },
    status: { type: String, enum: EVENT_STATUS, default: "Scheduled" },
    nocStatus: { type: String, enum: NOC_STATUS, default: "Pending" },
    nocNote: { type: String, trim: true },
    metricType: { type: String, enum: METRIC_TYPES, default: "Samples" },
    metricTarget: { type: Number, min: 0 },
    metricCount: { type: Number, min: 0, default: 0 },
    footfall: { type: Number, min: 0, default: 0 },
    checklist: {
      type: [checklistItemSchema],
      default: () => DEFAULT_CHECKLIST.map((label) => ({ label })),
    },
    inventory: { type: [kitItemSchema], default: [] },
    startedAt: { type: Date },
    endedAt: { type: Date },
    verifiedBy: { type: Schema.Types.ObjectId, ref: "User" },
    verifiedAt: { type: Date },
    cancelReason: { type: String, trim: true },
    notes: { type: String, trim: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// "Samples: 1,420 / 2,000" -> 71
eventSchema.virtual("metricPercent").get(function (this: IEvent) {
  if (!this.metricTarget) return null;
  return Math.min(100, Math.round((this.metricCount / this.metricTarget) * 100));
});

// "3 of 5 checklist items done"
eventSchema.virtual("checklistDone").get(function (this: IEvent) {
  return this.checklist.filter((item) => item.done).length;
});

// The end time, if set, must be after the report time ("HH:MM" strings compare correctly)
eventSchema.pre("validate", function () {
  if (this.endTime && this.reportTime && this.endTime <= this.reportTime) {
    this.invalidate("endTime", "End time must be after the report time");
  }
});

// Location codes are unique within a campaign
eventSchema.index({ campaign: 1, code: 1 }, { unique: true });
// One event per campus per day in a campaign
eventSchema.index({ campaign: 1, campus: 1, date: 1 }, { unique: true });
// The drill-down list and the live feed
eventSchema.index({ campaign: 1, date: 1 });
eventSchema.index({ status: 1, date: 1 });
eventSchema.index({ campus: 1, date: -1 });

const EventModel: Model<IEvent> = mongoose.model<IEvent>("Event", eventSchema);

export default EventModel;