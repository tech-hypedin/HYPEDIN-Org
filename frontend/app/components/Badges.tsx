import {
  ASSIGNMENT_STATUS_LABELS,
  EVENT_STATUS_LABELS,
  NOC_STATUS_LABELS,
  PAYOUT_STATUS_LABELS,
  STATUS_LABELS,
  type AssignmentStatus,
  type CampaignStatus,
  type EventStatus,
  type KycStatus,
  type NocStatus,
  type PayoutStatus,
  type BatchStatus,
  type ProofStatus,
} from "../lib/types";

const pill = "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap";

const STATUS_STYLES: Record<CampaignStatus, string> = {
  Setup: "border-amber-500/30 bg-amber-500/10 text-amber-400",
  Upcoming: "border-sky-500/30 bg-sky-500/10 text-sky-400",
  Live: "border-brand-bright/40 bg-brand-bright/10 text-brand-bright",
  Completed: "border-emerald-500/30 bg-emerald-500/10 text-emerald-400",
};

export function StatusBadge({ status }: { status: CampaignStatus }) {
  return (
    <span className={`${pill} ${STATUS_STYLES[status]}`}>
      {status === "Live" && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-brand-bright" />}
      {STATUS_LABELS[status]}
    </span>
  );
}

const KYC_STYLES: Record<KycStatus, string> = {
  Pending: "border-zinc-600 bg-zinc-800/60 text-zinc-300",
  Submitted: "border-amber-500/30 bg-amber-500/10 text-amber-400",
  Verified: "border-emerald-500/30 bg-emerald-500/10 text-emerald-400",
  Rejected: "border-red-500/30 bg-red-500/10 text-red-400",
};

const KYC_LABELS: Record<KycStatus, string> = {
  Pending: "KYC Pending",
  Submitted: "KYC Submitted",
  Verified: "KYC Verified",
  Rejected: "KYC Rejected",
};

export function KycBadge({ status }: { status: KycStatus }) {
  return <span className={`${pill} ${KYC_STYLES[status]}`}>{KYC_LABELS[status]}</span>;
}

type Tone = "neutral" | "red" | "green" | "amber" | "blue";

const TONES: Record<Tone, string> = {
  neutral: "border-line bg-raised text-muted",
  red: "border-brand-bright/40 bg-brand-bright/10 text-brand-bright",
  green: "border-emerald-500/30 bg-emerald-500/10 text-emerald-400",
  amber: "border-amber-500/30 bg-amber-500/10 text-amber-400",
  blue: "border-sky-500/30 bg-sky-500/10 text-sky-400",
};

export function Tag({ children, tone = "neutral" }: { children: React.ReactNode; tone?: Tone }) {
  return <span className={`${pill} ${TONES[tone]}`}>{children}</span>;
}

const EVENT_STYLES: Record<EventStatus, string> = {
  Scheduled: "border-sky-500/30 bg-sky-500/10 text-sky-400",
  Live: "border-brand-bright/40 bg-brand-bright/10 text-brand-bright",
  ProofDue: "border-amber-500/30 bg-amber-500/10 text-amber-400",
  Completed: "border-violet-500/30 bg-violet-500/10 text-violet-400",
  Verified: "border-emerald-500/30 bg-emerald-500/10 text-emerald-400",
  Cancelled: "border-zinc-600 bg-zinc-800/60 text-zinc-400",
};

export function EventStatusBadge({ status }: { status: EventStatus }) {
  return (
    <span className={`${pill} ${EVENT_STYLES[status]}`}>
      {status === "Live" && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-brand-bright" />}
      {EVENT_STATUS_LABELS[status]}
    </span>
  );
}

const NOC_TONES: Record<NocStatus, Tone> = { NotRequired: "neutral", Pending: "amber", Approved: "green", Rejected: "red" };

export function NocBadge({ status }: { status: NocStatus }) {
  return <Tag tone={NOC_TONES[status]}>NOC {NOC_STATUS_LABELS[status]}</Tag>;
}

const ASSIGNMENT_TONES: Record<AssignmentStatus, Tone> = {
  Invited: "blue",
  Confirmed: "green",
  Declined: "neutral",
  CheckedIn: "red",
  CheckedOut: "green",
  NoShow: "amber",
  Cancelled: "neutral",
};

export function AssignmentBadge({ status }: { status: AssignmentStatus }) {
  return <Tag tone={ASSIGNMENT_TONES[status]}>{ASSIGNMENT_STATUS_LABELS[status]}</Tag>;
}

const PROOF_TONES: Record<ProofStatus, Tone> = { Pending: "amber", Approved: "green", Rejected: "red" };

export function ProofBadge({ status }: { status: ProofStatus }) {
  return <Tag tone={PROOF_TONES[status]}>{status}</Tag>;
}

const PAYOUT_TONES: Record<PayoutStatus, Tone> = {
  Pending: "amber",
  OnHold: "neutral",
  Approved: "blue",
  Exported: "blue",
  Paid: "green",
  Failed: "red",
  Cancelled: "neutral",
};

export function PayoutBadge({ status }: { status: PayoutStatus }) {
  return <Tag tone={PAYOUT_TONES[status]}>{PAYOUT_STATUS_LABELS[status]}</Tag>;
}

const BATCH_TONES: Record<BatchStatus, Tone> = { Exported: "blue", PartiallyPaid: "amber", Paid: "green", Closed: "neutral" };
const BATCH_LABELS: Record<BatchStatus, string> = { Exported: "Awaiting payment", PartiallyPaid: "Partly paid", Paid: "Paid", Closed: "Closed" };

export function BatchBadge({ status }: { status: BatchStatus }) {
  return <Tag tone={BATCH_TONES[status]}>{BATCH_LABELS[status]}</Tag>;
}
