import mongoose, { Schema, Document, Model, Types } from "mongoose";

export const CAMPAIGN_STATUS = ["Setup", "Upcoming", "Live", "Completed"] as const;
export const CAMPAIGN_TIERS = ["Tier1", "Tier2", "Both"] as const;
export const CREW_ROLES = [
  "EventLead",
  "GroundManager",
  "Videographer",
  "Photographer",
  "Sampling",
] as const;

export type CampaignStatus = (typeof CAMPAIGN_STATUS)[number];
export type CampaignTier = (typeof CAMPAIGN_TIERS)[number];
export type CrewRole = (typeof CREW_ROLES)[number];

export interface ICrewSlot {
  role: CrewRole;
  count: number;
}

export interface ICampaign extends Document {
  name: string;
  code: string;
  brand: string;
  tier: CampaignTier;
  startDate: Date;
  endDate: Date;
  budgetAllocated: number;
  budgetUtilized: number;
  budgetUsedPercent: number; // virtual, not stored
  status: CampaignStatus;
  targetStates: string[];
  crewTemplate: ICrewSlot[];
  createdBy: Types.ObjectId;
  managers: Types.ObjectId[];
}

// The "6-Role Standard Crew Template" from the Create Campaign form
export const DEFAULT_CREW_TEMPLATE: ICrewSlot[] = [
  { role: "EventLead", count: 1 },
  { role: "GroundManager", count: 1 },
  { role: "Videographer", count: 1 },
  { role: "Photographer", count: 1 },
  { role: "Sampling", count: 2 },
];

const crewSlotSchema = new Schema<ICrewSlot>(
  {
    role: { type: String, enum: CREW_ROLES, required: true },
    count: { type: Number, required: true, min: 1 },
  },
  { _id: false }
);

const campaignSchema = new Schema<ICampaign>(
  {
    name: { type: String, required: true, trim: true },
    // Short ID shown on cards, e.g. "TU-2026", "BGMI-26"
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    brand: { type: String, required: true, trim: true },
    tier: { type: String, enum: CAMPAIGN_TIERS, default: "Both" },
    startDate: { type: Date, required: true },
    // Checked against startDate in the pre("validate") hook below
    endDate: { type: Date, required: true },
    budgetAllocated: { type: Number, required: true, min: 0 },
    // Updated from paid payouts, not edited by hand
    budgetUtilized: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: CAMPAIGN_STATUS, default: "Setup" },
    targetStates: { type: [String], default: [] },
    crewTemplate: {
      type: [crewSlotSchema],
      // A fresh copy for every campaign
      default: () => DEFAULT_CREW_TEMPLATE.map((slot) => ({ ...slot })),
    },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    // Managers who can see and run this campaign (the "Manager View")
    managers: [{ type: Schema.Types.ObjectId, ref: "User" }],
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// Percentage of budget used, for the "Utilized / Allocated" bar
campaignSchema.virtual("budgetUsedPercent").get(function (this: ICampaign) {
  if (!this.budgetAllocated) return 0;
  return Math.round((this.budgetUtilized / this.budgetAllocated) * 100);
});

// End date can't be before the start date (runs on create and every .save())
campaignSchema.pre("validate", function () {
  if (this.startDate && this.endDate && this.endDate < this.startDate) {
    this.invalidate("endDate", "End date must be on or after the start date");
  }
});

// Fast filtering on the Campaigns page (status tabs + sorting by start date)
campaignSchema.index({ status: 1, startDate: -1 });
// Managers see only their own campaigns
campaignSchema.index({ managers: 1 });

const CampaignModel: Model<ICampaign> = mongoose.model<ICampaign>("Campaign", campaignSchema);

export default CampaignModel;