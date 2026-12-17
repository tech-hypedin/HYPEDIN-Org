"use client";

import { useState } from "react";
import Link from "next/link";
import { useAuth } from "../../context/AuthContext";
import { useFetch } from "../../lib/useFetch";
import { useDebounce } from "../../lib/useDebounce";
import { api, withQuery } from "../../lib/api";
import { formatDate, formatINR } from "../../lib/format";
import {
  CAMPAIGN_STATUS,
  CAMPAIGN_TIERS,
  CAMPAIGN_TIER_LABELS,
  STATUS_LABELS,
  type Campaign,
  type CampaignStats,
  type CampaignStatus,
  type Pagination,
} from "../../lib/types";
import PageHeader from "../../components/PageHeader";
import { StatusBadge } from "../../components/Badges";
import { PageLoader } from "../../components/Spinner";
import { EmptyState, ErrorState } from "../../components/States";
import PaginationBar from "../../components/PaginationBar";
import CampaignFormModal from "../../components/CampaignFormModal";
import ConfirmDialog from "../../components/ConfirmDialog";
import { cardClass, inputClass, primaryButton, smallButton } from "../../components/ui";

export default function CampaignsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";

  const [status, setStatus] = useState<CampaignStatus | "">("");
  const [tier, setTier] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebounce(search);

  const list = useFetch<{ campaigns: Campaign[]; pagination: Pagination }>(
    withQuery("/campaigns", { status, tier, search: debouncedSearch, page, limit: 12 })
  );
  const stats = useFetch<CampaignStats>("/campaigns/stats");

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Campaign | null>(null);
  const [deleting, setDeleting] = useState<Campaign | null>(null);

  const refresh = () => {
    list.reload();
    stats.reload();
  };

  const tabs: { value: CampaignStatus | ""; label: string; count?: number }[] = [
    { value: "", label: "All", count: stats.data?.total },
    ...CAMPAIGN_STATUS.map((s) => ({ value: s, label: STATUS_LABELS[s], count: stats.data?.byStatus[s] })),
  ];

  return (
    <>
      <PageHeader
        title="Brand Campaigns"
        subtitle="Track pan-India execution, city coverage and budget burn across brand tours."
        actions={
          isAdmin && (
            <button
              type="button"
              className={primaryButton}
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              + Create Campaign
            </button>
          )
        }
      />

      <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1 rounded-lg border border-line bg-panel p-1">
          {tabs.map((tab) => (
            <button
              key={tab.label}
              type="button"
              onClick={() => {
                setStatus(tab.value);
                setPage(1);
              }}
              className={`rounded-md px-3 py-1.5 text-sm font-semibold transition ${
                status === tab.value ? "bg-brand text-white" : "text-muted hover:text-text"
              }`}
            >
              {tab.label}
              {tab.count !== undefined && <span className="tabular ml-1.5 opacity-70">({tab.count})</span>}
            </button>
          ))}
        </div>

        <div className="flex gap-3">
          <input
            type="search"
            placeholder="Search campaigns, brands or codes..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className={`${inputClass} lg:w-72`}
          />
          <select
            value={tier}
            onChange={(e) => {
              setTier(e.target.value);
              setPage(1);
            }}
            className={`${inputClass} w-40`}
            aria-label="Filter by tier"
          >
            <option value="">All tiers</option>
            {CAMPAIGN_TIERS.map((t) => (
              <option key={t} value={t}>
                {CAMPAIGN_TIER_LABELS[t]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {list.error && <ErrorState message={list.error} onRetry={list.reload} />}
      {list.loading && !list.data && <PageLoader />}

      {list.data && list.data.campaigns.length === 0 && (
        <EmptyState
          title="No campaigns found"
          hint={search || status || tier ? "Try a different filter or search." : "Create your first campaign to get started."}
        />
      )}

      {list.data && list.data.campaigns.length > 0 && (
        <div className={`grid gap-4 sm:grid-cols-2 xl:grid-cols-3 ${list.loading ? "opacity-60" : ""}`}>
          {list.data.campaigns.map((c) => {
            const percent = Math.min(100, c.budgetUsedPercent ?? 0);
            const canDelete = c.status === "Setup" || c.status === "Upcoming";
            return (
              <article key={c._id} className={`${cardClass} flex flex-col p-5`}>
                <div className="flex items-start justify-between gap-3">
                  <p className="text-[11px] font-semibold uppercase tracking-widest text-muted">
                    {c.brand} • {c.code}
                  </p>
                  <StatusBadge status={c.status} />
                </div>
                <h3 className="mt-2 text-lg font-bold">{c.name}</h3>
                <p className="mt-1 text-xs text-muted">
                  {CAMPAIGN_TIER_LABELS[c.tier]} • {formatDate(c.startDate)} – {formatDate(c.endDate)}
                </p>

                <div className="mt-5">
                  <div className="flex justify-between text-xs text-muted">
                    <span>Utilized</span>
                    <span className="tabular">{percent}%</span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-raised">
                    <div className="h-full rounded-full bg-brand-bright" style={{ width: `${percent}%` }} />
                  </div>
                  <div className="tabular mt-2 flex justify-between text-sm">
                    <span className="font-semibold">{formatINR(c.budgetUtilized)}</span>
                    <span className="text-muted">of {formatINR(c.budgetAllocated)}</span>
                  </div>
                </div>

                {c.targetStates.length > 0 && (
                  <p className="mt-3 text-xs text-muted">States: {c.targetStates.join(", ")}</p>
                )}

                <div className="mt-5 flex items-center gap-2 border-t border-line pt-4">
                  <Link href={`/campaigns/${c._id}`} className="text-sm font-semibold text-brand-bright hover:underline">
                    Drill-Down →
                  </Link>
                  {isAdmin && (
                    <div className="ml-auto flex gap-2">
                      {c.status !== "Completed" && (
                        <button
                          type="button"
                          className={smallButton}
                          onClick={() => {
                            setEditing(c);
                            setFormOpen(true);
                          }}
                        >
                          Edit
                        </button>
                      )}
                      {canDelete && (
                        <button type="button" className={smallButton} onClick={() => setDeleting(c)}>
                          Delete
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {list.data && <PaginationBar pagination={list.data.pagination} onPage={setPage} />}

      <CampaignFormModal open={formOpen} campaign={editing} onClose={() => setFormOpen(false)} onSaved={refresh} />

      <ConfirmDialog
        open={!!deleting}
        title="Delete campaign?"
        message={`"${deleting?.name}" will be removed permanently.`}
        confirmLabel="Delete"
        danger
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          await api.delete(`/campaigns/${deleting!._id}`);
          refresh();
        }}
      />
    </>
  );
}
