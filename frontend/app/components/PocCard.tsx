import Link from "next/link";
import type { Poc } from "../lib/types";
import { KycBadge, Tag } from "./Badges";
import { cardClass } from "./ui";

// One card in the POC Directory
export default function PocCard({ poc, showCampus = true }: { poc: Poc; showCampus?: boolean }) {
  const bankPending = poc.payoutDetails.kycStatus === "Verified" && !poc.payoutDetails.bank && !poc.payoutDetails.upiId;

  return (
    <Link href={`/pocs/${poc._id}`} className={`${cardClass} block p-5 transition hover:border-zinc-600`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-bold">{poc.name}</p>
          <p className="truncate text-xs text-muted">
            {poc.designation}
            {showCampus && poc.campus ? ` • ${poc.campus.name}` : ""}
          </p>
        </div>
        <KycBadge status={poc.payoutDetails.kycStatus} />
      </div>

      <div className="mt-4 space-y-1 text-sm text-muted">
        <p className="tabular">{poc.phoneNumber}</p>
        {poc.email && <p className="truncate">{poc.email}</p>}
      </div>

      <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-xs">
        <span className="tabular text-muted">
          Reliability: <span className="font-semibold text-text">{poc.reliabilityScore.toFixed(1)}</span> / 5.0
        </span>
        <span className="flex gap-1.5">
          <Tag tone={poc.type === "Faculty" ? "blue" : "neutral"}>{poc.type}</Tag>
          {bankPending && <Tag tone="amber">Bank Pending</Tag>}
          {!poc.isActive && <Tag>Hidden</Tag>}
        </span>
      </div>
    </Link>
  );
}
