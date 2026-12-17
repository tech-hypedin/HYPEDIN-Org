// These mirror the backend models. Update them when the backend changes.

// ---------- users & auth ----------

export const OFFICE_ROLES = ["Admin", "Manager"] as const;
export const FIELD_ROLES = ["POC", "Volunteer", "Vendor"] as const;
export type UserRole = (typeof OFFICE_ROLES)[number] | (typeof FIELD_ROLES)[number];
export type Portal = "office" | "field";

export interface User {
  _id: string;
  name: string;
  email: string;
  phoneNumber: string;
  role: UserRole;
  isActive: boolean;
  lastLoginAt?: string;
  createdAt: string;
}

export interface UserSummary {
  _id: string;
  name: string;
  email?: string;
}

export const isOfficeRole = (role: UserRole): boolean => (OFFICE_ROLES as readonly string[]).includes(role);
export const homeFor = (role: UserRole): string => (isOfficeRole(role) ? "/dashboard" : "/field");

// ---------- shared ----------

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export const INDIAN_STATES: { code: string; name: string }[] = [
  { code: "AP", name: "Andhra Pradesh" },
  { code: "AS", name: "Assam" },
  { code: "BR", name: "Bihar" },
  { code: "CH", name: "Chandigarh" },
  { code: "CT", name: "Chhattisgarh" },
  { code: "DL", name: "Delhi NCR" },
  { code: "GA", name: "Goa" },
  { code: "GJ", name: "Gujarat" },
  { code: "HP", name: "Himachal Pradesh" },
  { code: "HR", name: "Haryana" },
  { code: "JH", name: "Jharkhand" },
  { code: "JK", name: "Jammu & Kashmir" },
  { code: "KA", name: "Karnataka" },
  { code: "KL", name: "Kerala" },
  { code: "MH", name: "Maharashtra" },
  { code: "MP", name: "Madhya Pradesh" },
  { code: "OR", name: "Odisha" },
  { code: "PB", name: "Punjab" },
  { code: "RJ", name: "Rajasthan" },
  { code: "TN", name: "Tamil Nadu" },
  { code: "TS", name: "Telangana" },
  { code: "UK", name: "Uttarakhand" },
  { code: "UP", name: "Uttar Pradesh" },
  { code: "WB", name: "West Bengal" },
];

export const stateName = (code: string): string => INDIAN_STATES.find((s) => s.code === code)?.name ?? code;

// ---------- campaigns ----------

export const CAMPAIGN_STATUS = ["Setup", "Upcoming", "Live", "Completed"] as const;
export const CAMPAIGN_TIERS = ["Tier1", "Tier2", "Both"] as const;
export const CREW_ROLES = ["EventLead", "GroundManager", "Videographer", "Photographer", "Sampling"] as const;

export type CampaignStatus = (typeof CAMPAIGN_STATUS)[number];
export type CampaignTier = (typeof CAMPAIGN_TIERS)[number];
export type CrewRole = (typeof CREW_ROLES)[number];

export interface CrewSlot {
  role: CrewRole;
  count: number;
}

export interface Campaign {
  _id: string;
  name: string;
  code: string;
  brand: string;
  tier: CampaignTier;
  startDate: string;
  endDate: string;
  budgetAllocated: number;
  budgetUtilized: number;
  budgetUsedPercent: number;
  status: CampaignStatus;
  targetStates: string[];
  crewTemplate: CrewSlot[];
  managers: UserSummary[];
  createdBy: UserSummary | string;
  createdAt: string;
}

export interface CampaignStats {
  total: number;
  byStatus: Record<CampaignStatus, number>;
}

// Same rules as ALLOWED_NEXT_STATUS in campaignControllers.ts
export const NEXT_STATUS: Record<CampaignStatus, CampaignStatus[]> = {
  Setup: ["Upcoming", "Live"],
  Upcoming: ["Setup", "Live"],
  Live: ["Completed"],
  Completed: [],
};

export const CAMPAIGN_TIER_LABELS: Record<CampaignTier, string> = {
  Tier1: "Tier 1",
  Tier2: "Tier 2",
  Both: "Tier 1 & 2",
};

export const STATUS_LABELS: Record<CampaignStatus, string> = {
  Setup: "In Setup",
  Upcoming: "Upcoming",
  Live: "Live",
  Completed: "Completed",
};

export const CREW_ROLE_LABELS: Record<CrewRole, string> = {
  EventLead: "Event Lead",
  GroundManager: "Ground Manager",
  Videographer: "Videographer",
  Photographer: "Photographer",
  Sampling: "Sampling Staff",
};

export const DEFAULT_CREW_TEMPLATE: CrewSlot[] = [
  { role: "EventLead", count: 1 },
  { role: "GroundManager", count: 1 },
  { role: "Videographer", count: 1 },
  { role: "Photographer", count: 1 },
  { role: "Sampling", count: 2 },
];

// ---------- campuses ----------

export const CAMPUS_TIERS = ["Tier1", "Tier2", "Tier3"] as const;
export const PERMISSION_RATINGS = ["Smooth", "Moderate", "Strict"] as const;
export type CampusTier = (typeof CAMPUS_TIERS)[number];
export type PermissionRating = (typeof PERMISSION_RATINGS)[number];

export const CAMPUS_TIER_LABELS: Record<CampusTier, string> = {
  Tier1: "Tier 1",
  Tier2: "Tier 2",
  Tier3: "Tier 3",
};

export interface Campus {
  _id: string;
  name: string;
  city: string;
  state: string;
  tier: CampusTier;
  address?: string;
  pincode?: string;
  location?: { type: "Point"; coordinates: [number, number] }; // [lng, lat]
  footfallScore: number;
  permissionRating: PermissionRating;
  pastBrands: string[];
  notes?: string;
  isVerified: boolean;
  isActive: boolean;
  createdBy: UserSummary | string;
  createdAt: string;
}

export interface CampusSummary {
  _id: string;
  name: string;
  city: string;
  state: string;
  tier: CampusTier;
}

export interface CampusStats {
  total: number;
  byTier: Record<CampusTier, number>;
}

// ---------- payout details (POC, Volunteer, later Vendor) ----------

export const KYC_STATUS = ["Pending", "Submitted", "Verified", "Rejected"] as const;
export const PAYOUT_METHODS = ["UPI", "NEFT"] as const;
export type KycStatus = (typeof KYC_STATUS)[number];
export type PayoutMethod = (typeof PAYOUT_METHODS)[number];

export interface PayoutDetails {
  preferredMethod: PayoutMethod;
  upiId?: string; // masked by the backend, e.g. "rohan•••@ybl"
  bank?: { holderName: string; accountLast4: string; ifsc: string; bankName?: string };
  panLast4?: string;
  kycStatus: KycStatus;
  kycVerifiedBy?: UserSummary | string;
  kycVerifiedAt?: string;
  kycRejectionReason?: string;
}

export interface LinkedLogin {
  _id: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  lastLoginAt?: string;
}

// ---------- POCs ----------

export const POC_TYPES = ["Student", "Faculty"] as const;
export type PocType = (typeof POC_TYPES)[number];

export interface Poc {
  _id: string;
  campus: CampusSummary;
  user?: LinkedLogin | string;
  name: string;
  type: PocType;
  designation: string;
  phoneNumber: string;
  whatsappNumber?: string;
  whatsappLink: string;
  email?: string;
  graduationYear?: number;
  reliabilityScore: number;
  ratingsCount: number;
  eventsCompleted: number;
  lastContactedAt?: string;
  payoutDetails: PayoutDetails;
  notes?: string;
  isActive: boolean;
  createdAt: string;
}

// ---------- volunteers ----------

export interface Volunteer {
  _id: string;
  user?: LinkedLogin | string;
  name: string;
  phoneNumber: string;
  email?: string;
  city: string;
  state: string;
  roleTags: CrewRole[];
  primaryRole?: CrewRole;
  defaultDayRate?: number;
  languages: string[];
  emergencyContact?: { name: string; phoneNumber: string; relation?: string };
  eventsCompleted: number;
  noShowCount: number;
  attendanceRate: number;
  ratingAverage: number;
  ratingsCount: number;
  payoutDetails: PayoutDetails;
  notes?: string;
  isActive: boolean;
  createdAt: string;
}

// ---------- vendors ----------

export const VENDOR_SERVICES = ["Fabrication", "Printing", "AVSound", "Gaming", "Logistics", "Sampling", "Manpower", "Other"] as const;
export const RATE_UNITS = ["Day", "Event", "Piece", "Sqft"] as const;
export type VendorService = (typeof VENDOR_SERVICES)[number];
export type RateUnit = (typeof RATE_UNITS)[number];

export const VENDOR_SERVICE_LABELS: Record<VendorService, string> = {
  Fabrication: "Fabrication",
  Printing: "Printing",
  AVSound: "AV & Sound",
  Gaming: "Gaming",
  Logistics: "Logistics",
  Sampling: "Sampling",
  Manpower: "Manpower",
  Other: "Other",
};

export const RATE_UNIT_LABELS: Record<RateUnit, string> = {
  Day: "per day",
  Event: "per event",
  Piece: "per piece",
  Sqft: "per sq ft",
};

export interface RateCardItem {
  item: string;
  unit: RateUnit;
  rate: number;
}

export interface Vendor {
  _id: string;
  user?: LinkedLogin | string;
  name: string;
  services: VendorService[];
  phoneNumber: string;
  email?: string;
  contactPerson?: { name: string; phoneNumber: string; designation?: string };
  city: string;
  state: string;
  serviceCities: string[];
  dayRate?: number;
  rateCard: RateCardItem[];
  gstin?: string;
  eventsCompleted: number;
  ratingAverage: number;
  ratingsCount: number;
  payoutDetails: PayoutDetails;
  notes?: string;
  isActive: boolean;
  createdAt: string;
}

// ---------- events (campus locations) ----------

export const EVENT_STATUS = ["Scheduled", "Live", "ProofDue", "Completed", "Verified", "Cancelled"] as const;
export const NOC_STATUS = ["NotRequired", "Pending", "Approved", "Rejected"] as const;
export const METRIC_TYPES = ["Samples", "Footfall", "Demos", "Registrations"] as const;
export const KIT_STATUS = ["Pending", "Dispatched", "OnSite", "Returned", "NotNeeded"] as const;

export type EventStatus = (typeof EVENT_STATUS)[number];
export type NocStatus = (typeof NOC_STATUS)[number];
export type MetricType = (typeof METRIC_TYPES)[number];
export type KitStatus = (typeof KIT_STATUS)[number];

// Same rules as ALLOWED_NEXT_EVENT_STATUS in eventModel.ts
export const NEXT_EVENT_STATUS: Record<EventStatus, EventStatus[]> = {
  Scheduled: ["Live", "Cancelled"],
  Live: ["ProofDue"],
  ProofDue: ["Completed"],
  Completed: ["Verified", "ProofDue"],
  Verified: [],
  Cancelled: ["Scheduled"],
};

export const EVENT_STATUS_LABELS: Record<EventStatus, string> = {
  Scheduled: "Scheduled",
  Live: "Live",
  ProofDue: "Proof Due",
  Completed: "Completed",
  Verified: "Verified",
  Cancelled: "Cancelled",
};

// Button text for moving an event to each status
export const EVENT_ACTION_LABELS: Record<EventStatus, string> = {
  Scheduled: "Re-open",
  Live: "Go Live",
  ProofDue: "End Event",
  Completed: "Mark Proofs Done",
  Verified: "Verify & Create Payouts",
  Cancelled: "Cancel Event",
};

export const NOC_STATUS_LABELS: Record<NocStatus, string> = {
  NotRequired: "Not Required",
  Pending: "Pending",
  Approved: "Approved",
  Rejected: "Rejected",
};

export const KIT_STATUS_LABELS: Record<KitStatus, string> = {
  Pending: "Pending",
  Dispatched: "Dispatched",
  OnSite: "On Site",
  Returned: "Returned",
  NotNeeded: "Not Needed",
};

export interface ChecklistItem {
  _id: string;
  label: string;
  done: boolean;
  doneBy?: UserSummary | string;
  doneAt?: string;
}

export interface KitItem {
  _id: string;
  item: string;
  quantity: number;
  status: KitStatus;
}

export interface CampaignRef {
  _id: string;
  name: string;
  code: string;
  brand: string;
  status: CampaignStatus;
  startDate?: string;
  endDate?: string;
}

export interface PocRef {
  _id: string;
  name: string;
  phoneNumber: string;
  whatsappNumber?: string;
  designation?: string;
}

export interface CampaignEvent {
  _id: string;
  campaign: CampaignRef;
  campus: CampusSummary & { address?: string; location?: Campus["location"] };
  poc?: PocRef;
  code: string;
  date: string;
  reportTime: string;
  endTime?: string;
  venue: string;
  status: EventStatus;
  nocStatus: NocStatus;
  nocNote?: string;
  metricType: MetricType;
  metricTarget?: number;
  metricCount: number;
  metricPercent: number | null;
  footfall: number;
  checklist: ChecklistItem[];
  checklistDone: number;
  inventory: KitItem[];
  startedAt?: string;
  endedAt?: string;
  verifiedBy?: UserSummary | string;
  verifiedAt?: string;
  cancelReason?: string;
  notes?: string;
  createdBy?: UserSummary | string;
  createdAt: string;
}

export interface EventStats {
  total: number;
  byStatus: Record<EventStatus, number>;
  nocPending: number;
  today: number;
  metricCount: number;
  footfall: number;
}

// ---------- crew assignments ----------

export const ASSIGNMENT_STATUS = ["Invited", "Confirmed", "Declined", "CheckedIn", "CheckedOut", "NoShow", "Cancelled"] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUS)[number];
export type AssigneeType = "Volunteer" | "Vendor";

// Same rules as ALLOWED_NEXT_ASSIGNMENT_STATUS in assignmentModel.ts
export const NEXT_ASSIGNMENT_STATUS: Record<AssignmentStatus, AssignmentStatus[]> = {
  Invited: ["Confirmed", "Declined", "Cancelled"],
  Confirmed: ["CheckedIn", "NoShow", "Cancelled"],
  Declined: ["Invited"],
  CheckedIn: ["CheckedOut"],
  CheckedOut: [],
  NoShow: [],
  Cancelled: ["Invited"],
};

export const ASSIGNMENT_STATUS_LABELS: Record<AssignmentStatus, string> = {
  Invited: "Invited",
  Confirmed: "Confirmed",
  Declined: "Declined",
  CheckedIn: "Checked In",
  CheckedOut: "Checked Out",
  NoShow: "No-Show",
  Cancelled: "Cancelled",
};

// Button text for moving an assignment to each status
export const ASSIGNMENT_ACTION_LABELS: Record<AssignmentStatus, string> = {
  Invited: "Re-invite",
  Confirmed: "Mark Confirmed",
  Declined: "Mark Declined",
  CheckedIn: "Check In",
  CheckedOut: "Check Out",
  NoShow: "No-Show",
  Cancelled: "Cancel",
};

export interface Assignment {
  _id: string;
  event: string | { _id: string; code: string; date: string; reportTime: string; venue: string; status: EventStatus; campus: { _id: string; name: string; city: string } };
  campaign: string;
  date: string;
  assigneeType: AssigneeType;
  volunteer?: { _id: string; name: string; phoneNumber: string; city: string; primaryRole?: CrewRole; ratingAverage: number };
  vendor?: { _id: string; name: string; phoneNumber: string; city: string; services: VendorService[]; ratingAverage: number };
  role?: CrewRole;
  service?: VendorService;
  status: AssignmentStatus;
  rate: number;
  quantity: number;
  allowance: number;
  amount: number;
  invitedAt: string;
  respondedAt?: string;
  declineReason?: string;
  checkInAt?: string;
  checkOutAt?: string;
  hoursWorked: number | null;
  rating?: number;
  ratingNote?: string;
  notes?: string;
}

export interface CrewSlotSummary {
  role: CrewRole;
  required: number;
  confirmed: number;
  invited: number;
  declined: number;
  noShow: number;
}

export interface CrewSummary {
  label: string; // "4/6"
  isFullyStaffed: boolean;
  totals: { required: number; confirmed: number; invited: number };
  slots: CrewSlotSummary[];
}

// What GET /volunteers/available and /vendors/available return
export interface AvailableVolunteer {
  _id: string;
  name: string;
  city: string;
  primaryRole?: CrewRole;
  roleTags: CrewRole[];
  defaultDayRate?: number;
  ratingAverage: number;
  eventsCompleted: number;
  noShowCount: number;
}

export interface AvailableVendor {
  _id: string;
  name: string;
  city: string;
  serviceCities: string[];
  services: VendorService[];
  dayRate?: number;
  ratingAverage: number;
  eventsCompleted: number;
}

// ---------- proofs ----------

export const PROOF_TYPES = ["CrowdPhoto", "SetupPhoto", "ProductPhoto", "Video", "Document"] as const;
export const PROOF_STATUS = ["Pending", "Approved", "Rejected"] as const;
export type ProofType = (typeof PROOF_TYPES)[number];
export type ProofStatus = (typeof PROOF_STATUS)[number];

export const PROOF_TYPE_LABELS: Record<ProofType, string> = {
  CrowdPhoto: "Crowd Photo",
  SetupPhoto: "Setup Photo",
  ProductPhoto: "Product Photo",
  Video: "Video",
  Document: "Document",
};

// What the file picker accepts for each type (the backend checks again)
export const PROOF_ACCEPT: Record<ProofType, string> = {
  CrowdPhoto: "image/jpeg,image/png,image/webp,image/heic",
  SetupPhoto: "image/jpeg,image/png,image/webp,image/heic",
  ProductPhoto: "image/jpeg,image/png,image/webp,image/heic",
  Video: "video/mp4,video/quicktime",
  Document: "application/pdf,image/jpeg,image/png",
};

export interface Proof {
  _id: string;
  event: string | { _id: string; code: string; venue: string; campus: { _id: string; name: string; city: string } };
  uploadedBy: UserSummary & { role?: UserRole };
  type: ProofType;
  fileUrl: string; // "/api/v1/proofs/<id>/file"
  driveLink?: string; // Google Drive link (opens only for accounts the Drive folder is shared with)
  fileName: string;
  mimeType: string;
  size: number;
  caption?: string;
  capturedAt?: string;
  status: ProofStatus;
  reviewedAt?: string;
  rejectReason?: string;
  createdAt: string;
}

export interface ProofSummary {
  types: { type: ProofType; count: number; required: number; met: boolean }[];
  total: number;
  pendingReview: number;
  allRequirementsMet: boolean;
  missing: string[];
}

// Full address of a proof file on the backend (the login cookie is sent with it)
export const proofFileSrc = (proof: Proof): string => `${process.env.NEXT_PUBLIC_API_URL}${proof.fileUrl}`;

// ---------- payouts ----------

export const PAYOUT_STATUS = ["Pending", "OnHold", "Approved", "Exported", "Paid", "Failed", "Cancelled"] as const;
export type PayoutStatus = (typeof PAYOUT_STATUS)[number];
export type BatchStatus = "Exported" | "PartiallyPaid" | "Paid" | "Closed";

export const PAYOUT_STATUS_LABELS: Record<PayoutStatus, string> = {
  Pending: "Pending",
  OnHold: "On Hold",
  Approved: "Approved",
  Exported: "Exported",
  Paid: "Paid",
  Failed: "Failed",
  Cancelled: "Cancelled",
};

// Moves the queue page can make. Exported / Paid / Failed come from the export and payment actions.
export const NEXT_PAYOUT_STATUS: Record<PayoutStatus, PayoutStatus[]> = {
  Pending: ["Approved", "OnHold", "Cancelled"],
  OnHold: ["Pending", "Cancelled"],
  Approved: ["Pending", "Cancelled"],
  Exported: [],
  Paid: [],
  Failed: ["Approved", "Cancelled"],
  Cancelled: ["Pending"],
};

export const PAYOUT_ACTION_LABELS: Record<PayoutStatus, string> = {
  Pending: "Back to Pending",
  OnHold: "Put on Hold",
  Approved: "Approve",
  Exported: "Export",
  Paid: "Mark Paid",
  Failed: "Mark Failed",
  Cancelled: "Cancel",
};

// Only Admins approve, un-approve or re-approve (it counts against the budget)
export const adminOnlyPayoutMove = (from: PayoutStatus, to: PayoutStatus): boolean => to === "Approved" || from === "Approved";

export interface Payout {
  _id: string;
  assignment: string;
  event: { _id: string; code: string; date: string; campus: { _id: string; name: string; city: string } };
  campaign: { _id: string; name: string; code: string; brand: string };
  payeeType: AssigneeType;
  volunteer?: { _id: string; name: string; phoneNumber: string; city: string };
  vendor?: { _id: string; name: string; phoneNumber: string; city: string };
  rate: number;
  quantity: number;
  allowance: number;
  grossAmount: number;
  deductions: number;
  deductionNote?: string;
  amount: number;
  status: PayoutStatus;
  method?: PayoutMethod;
  payeeLabel?: string;
  approvedAt?: string;
  batch?: string;
  exportedAt?: string;
  utr?: string;
  paidAt?: string;
  failureReason?: string;
  holdReason?: string;
  notes?: string;
  createdAt: string;
}

export type PayoutStats = { byStatus: Record<PayoutStatus, { count: number; amount: number }> };

export interface PayoutBatch {
  _id: string;
  code: string; // "PB-20261216-01"
  method: PayoutMethod;
  campaign?: { _id: string; name: string; code: string };
  payoutCount: number;
  totalAmount: number;
  paidCount: number;
  paidAmount: number;
  status: BatchStatus;
  exportedBy: UserSummary;
  exportedAt: string;
  downloadCount: number;
  lastDownloadedAt?: string;
}

export const payeeName = (p: Payout): string => p.volunteer?.name ?? p.vendor?.name ?? "—";

// ---------- Live Operations ----------

export interface LiveCrew {
  assigned: number;
  confirmed: number;
  onGround: number; // checked in, not yet out
  checkedOut: number;
  noShow: number;
}

export interface LiveEvent {
  _id: string;
  code: string;
  status: EventStatus;
  reportTime: string;
  endTime?: string;
  venue: string;
  metricType: MetricType;
  metricTarget?: number;
  metricCount: number;
  footfall: number;
  startedAt?: string;
  endedAt?: string;
  campaign: { _id: string; name: string; code: string; brand: string };
  campus: CampusSummary & { location?: { type: "Point"; coordinates: [number, number] } };
  crew: LiveCrew;
}

export interface LiveFeedItem {
  assignment: string;
  kind: "CheckIn" | "CheckOut";
  at: string;
  name: string;
  assigneeType: AssigneeType;
  role: string | null;
  event: { _id: string; code: string };
  campus: string;
}

export interface LiveOps {
  date: string;
  serverTime: string;
  events: LiveEvent[];
  feed: LiveFeedItem[];
  campusesByState: Record<string, number>;
  totals: { events: number; live: number; onGround: number; states: number; cancelled: number };
}

// ---------- field portal ----------

export type FieldProfileType = "Poc" | "Volunteer" | "Vendor";

export interface FieldMe {
  type: FieldProfileType;
  profile: { _id: string; name: string; phoneNumber?: string; city?: string; campus?: { _id: string; name: string; city: string } };
  upcoming: number;
  pendingInvites: number;
}

// An event as the field lists show it
export interface FieldEventSummary {
  _id: string;
  code: string;
  date: string;
  reportTime: string;
  endTime?: string;
  venue: string;
  status: EventStatus;
  metricType: MetricType;
  campus: { _id: string; name: string; city: string; address?: string };
  campaign: { _id: string; name: string; brand: string };
}

// A volunteer's / vendor's booking on one event
export interface FieldBooking {
  _id: string;
  event: FieldEventSummary;
  role?: CrewRole;
  service?: VendorService;
  status: AssignmentStatus;
  rate: number;
  quantity: number;
  allowance: number;
  checkInAt?: string;
  checkOutAt?: string;
  rating?: number;
}

export type FieldEventsResponse =
  | { type: "Poc"; events: FieldEventSummary[] }
  | { type: "Volunteer" | "Vendor"; bookings: FieldBooking[] };

export interface FieldPermissions {
  canUploadProof: boolean;
  canUpdateMetrics: boolean;
  canUpdateChecklist: boolean;
  isOnSite: boolean;
}

export interface FieldCrewMember {
  name: string;
  role?: CrewRole;
  status: AssignmentStatus;
  phoneNumber?: string; // only for the Event Lead / Ground Manager
}

export interface FieldEventDetail {
  event: FieldEventSummary & {
    metricTarget?: number;
    metricCount: number;
    footfall: number;
    checklist: ChecklistItem[];
    campus: FieldEventSummary["campus"] & { location?: { type: "Point"; coordinates: [number, number] } };
    poc?: { _id: string; name: string; phoneNumber: string; whatsappNumber?: string; designation?: string };
  };
  myBookings: (Omit<FieldBooking, "event"> & { event: string })[];
  isPoc: boolean;
  permissions: FieldPermissions;
  crew: FieldCrewMember[];
  proofSummary: ProofSummary;
}
