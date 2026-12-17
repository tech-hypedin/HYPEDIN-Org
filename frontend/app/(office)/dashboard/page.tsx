"use client";

import Link from "next/link";
import { useAuth } from "../../context/AuthContext";
import { useFetch } from "../../lib/useFetch";
import { formatDate, formatINR } from "../../lib/format";
import { CAMPUS_TIERS, CAMPUS_TIER_LABELS, type Campaign, type CampaignStats, type CampusStats, type Pagination } from "../../lib/types";
import PageHeader from "../../components/PageHeader";
import { StatusBadge } from "../../components/Badges";
import { PageLoader } from "../../components/Spinner";
import { EmptyState, ErrorState } from "../../components/States";
import { cardClass } from "../../components/ui";

type Total = { pagination: Pagination };

function Tile({ label, value, note, href }: { label: string; value: string | number; note?: string; href?: string }) {
  const body = (
    <div className={`${cardClass} h-full p-5 transition ${href ? "hover:border-zinc-600" : ""}`}>
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{label}</p>
      <p className="tabular mt-2 text-3xl font-bold">{value}</p>
      {note && <p className="mt-1 text-xs text-muted">{note}</p>}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

export default function DashboardPage() {
  const { user } = useAuth();

  const campaignStats = useFetch<CampaignStats>("/campaigns/stats");
  const campusStats = useFetch<CampusStats>("/campuses/stats");
  const live = useFetch<{ campaigns: Campaign[] }>("/campaigns?status=Live&limit=6");
  const upcoming = useFetch<{ campaigns: Campaign[] }>("/campaigns?status=Upcoming&limit=6");
  // limit=1: only the totals are needed
  const pocs = useFetch<Total>("/pocs?limit=1");
  const volunteers = useFetch<Total>("/volunteers?limit=1");
  const pendingPocKyc = useFetch<Total>("/pocs?kycStatus=Submitted&limit=1");
  const pendingVolunteerKyc = useFetch<Total>("/volunteers?kycStatus=Submitted&limit=1");
  const verifiedVolunteers = useFetch<Total>("/volunteers?kycStatus=Verified&limit=1");

  const n = (value: number | undefined) => (value === undefined ? "–" : value);
  const kycWaiting =
    pendingPocKyc.data && pendingVolunteerKyc.data
      ? pendingPocKyc.data.pagination.total + pendingVolunteerKyc.data.pagination.total
      : undefined;
  const verifiedPercent =
    volunteers.data && verifiedVolunteers.data && volunteers.data.pagination.total > 0
      ? Math.round((verifiedVolunteers.data.pagination.total / volunteers.data.pagination.total) * 100)
      : undefined;

  return (
    <>
      <PageHeader
        title="India Command Dashboard"
        subtitle={`Welcome back, ${user?.name.split(" ")[0] ?? ""}. Here's where every campaign stands.`}
      />

      {campaignStats.error && <ErrorState message={campaignStats.error} onRetry={campaignStats.reload} />}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Tile
          label="Live Campaigns"
          value={n(campaignStats.data?.byStatus.Live)}
          note={campaignStats.data ? `${campaignStats.data.total} campaigns in total` : undefined}
          href="/campaigns"
        />
        <Tile
          label="Campuses"
          value={n(campusStats.data?.total)}
          note={
            campusStats.data
              ? CAMPUS_TIERS.map((t) => `${CAMPUS_TIER_LABELS[t]}: ${campusStats.data!.byTier[t]}`).join(" • ")
              : undefined
          }
          href="/campuses"
        />
        <Tile
          label="Volunteers"
          value={n(volunteers.data?.pagination.total)}
          note={verifiedPercent !== undefined ? `${verifiedPercent}% KYC verified` : undefined}
          href="/volunteers"
        />
        <Tile
          label="KYC Waiting for Review"
          value={n(kycWaiting)}
          note={pocs.data ? `${pocs.data.pagination.total} POCs on file` : undefined}
        />
      </div>

      <div className="mt-8 grid gap-6 xl:grid-cols-2">
        {[
          { title: "Live Now", req: live, empty: "No live campaigns right now." },
          { title: "Coming Up", req: upcoming, empty: "No upcoming campaigns." },
        ].map(({ title, req, empty }) => (
          <section key={title}>
            <h2 className="mb-3 text-lg font-bold">{title}</h2>
            {req.loading && !req.data && <PageLoader />}
            {req.error && <ErrorState message={req.error} onRetry={req.reload} />}
            {req.data && req.data.campaigns.length === 0 && <EmptyState title={empty} />}
            {req.data && req.data.campaigns.length > 0 && (
              <div className={`${cardClass} divide-y divide-line`}>
                {req.data.campaigns.map((c) => (
                  <Link key={c._id} href={`/campaigns/${c._id}`} className="flex items-center justify-between gap-4 px-5 py-4 transition hover:bg-raised">
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{c.name}</p>
                      <p className="text-xs text-muted">
                        {c.brand} • {formatDate(c.startDate)} – {formatDate(c.endDate)}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <StatusBadge status={c.status} />
                      <p className="tabular mt-1 text-xs text-muted">
                        {formatINR(c.budgetUtilized)} / {formatINR(c.budgetAllocated)}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>
        ))}
      </div>

      <p className="mt-8 text-xs text-zinc-600">
        The India heat map, live campus feed and payout totals will appear once the Event and Payout APIs are built.
      </p>
    </>
  );
}
