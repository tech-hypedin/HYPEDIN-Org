"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useAuth } from "../../../context/AuthContext";
import { useFetch } from "../../../lib/useFetch";
import { api, withQuery } from "../../../lib/api";
import { formatDate, formatINR, refName } from "../../../lib/format";
import {
  CAMPAIGN_TIER_LABELS,
  CREW_ROLE_LABELS,
  NEXT_STATUS,
  STATUS_LABELS,
  stateName,
  type Campaign,
  type CampaignEvent,
  type CampaignStatus,
  type Pagination,
} from "../../../lib/types";
import PageHeader from "../../../components/PageHeader";
import { StatusBadge } from "../../../components/Badges";
import { PageLoader } from "../../../components/Spinner";
import { EmptyState, ErrorState } from "../../../components/States";
import PaginationBar from "../../../components/PaginationBar";
import EventsTable from "../../../components/EventsTable";
import EventFormModal from "../../../components/EventFormModal";
import CampaignFormModal from "../../../components/CampaignFormModal";
import ConfirmDialog from "../../../components/ConfirmDialog";
import { cardClass, primaryButton, secondaryButton } from "../../../components/ui";

function Info({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{label}</p>
      <p className="mt-1 text-sm font-semibold">{value}</p>
    </div>
  );
}

export default function CampaignDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";

  const { data, error, loading, reload } = useFetch<{ campaign: Campaign }>(`/campaigns/${id}`);
  const [editOpen, setEditOpen] = useState(false);
  const [nextStatus, setNextStatus] = useState<CampaignStatus | null>(null);
  const router = useRouter();
  const [eventPage, setEventPage] = useState(1);
  const [eventFormOpen, setEventFormOpen] = useState(false);
  const eventsReq = useFetch<{ events: CampaignEvent[]; pagination: Pagination }>(
    withQuery("/events", { campaign: id, page: eventPage, limit: 50 })
  );

  if (loading && !data) return <PageLoader />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const c = data.campaign;
  const percent = Math.min(100, c.budgetUsedPercent ?? 0);
  const crewTotal = c.crewTemplate.reduce((sum, slot) => sum + slot.count, 0);

  return (
    <>
      <Link href="/campaigns" className="mb-4 inline-block text-sm text-muted hover:text-text">
        ← All Campaigns
      </Link>

      <PageHeader
        eyebrow={`${c.brand} • ${c.code}`}
        title={c.name}
        subtitle={`${CAMPAIGN_TIER_LABELS[c.tier]} • ${formatDate(c.startDate)} – ${formatDate(c.endDate)}`}
        actions={
          <>
            <StatusBadge status={c.status} />
            {NEXT_STATUS[c.status].map((s) => (
              <button
                key={s}
                type="button"
                className={s === "Live" ? primaryButton : secondaryButton}
                onClick={() => setNextStatus(s)}
              >
                Move to {STATUS_LABELS[s]}
              </button>
            ))}
            {isAdmin && c.status !== "Completed" && (
              <button type="button" className={secondaryButton} onClick={() => setEditOpen(true)}>
                Edit
              </button>
            )}
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <section className={`${cardClass} p-5 lg:col-span-2`}>
          <h2 className="mb-4 font-bold">Overview</h2>
          <div className="grid gap-5 sm:grid-cols-3">
            <Info label="Allocated" value={<span className="tabular">{formatINR(c.budgetAllocated)}</span>} />
            <Info label="Utilized" value={<span className="tabular">{formatINR(c.budgetUtilized)}</span>} />
            <Info label="Remaining" value={<span className="tabular">{formatINR(c.budgetAllocated - c.budgetUtilized)}</span>} />
          </div>
          <div className="mt-4 h-2 overflow-hidden rounded-full bg-raised">
            <div className="h-full rounded-full bg-brand-bright" style={{ width: `${percent}%` }} />
          </div>
          <p className="tabular mt-1.5 text-xs text-muted">{percent}% of budget used</p>

          <div className="mt-6 grid gap-5 sm:grid-cols-2">
            <Info
              label="Target States"
              value={c.targetStates.length ? c.targetStates.map(stateName).join(", ") : "Not set"}
            />
            <Info label="Created By" value={refName(c.createdBy)} />
            <Info
              label="Managers"
              value={c.managers.length ? c.managers.map((m) => m.name).join(", ") : "None assigned"}
            />
            <Info label="Created" value={formatDate(c.createdAt)} />
          </div>
        </section>

        <section className={`${cardClass} p-5`}>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-bold">Crew per Campus</h2>
            <span className="tabular text-xs font-semibold text-brand-bright">{crewTotal} PEOPLE</span>
          </div>
          <ol className="space-y-2">
            {c.crewTemplate.map((slot, i) => (
              <li key={slot.role} className="flex items-center justify-between rounded-lg bg-raised px-3 py-2 text-sm">
                <span>
                  <span className="text-muted">{i + 1}.</span> {CREW_ROLE_LABELS[slot.role]}
                </span>
                <span className="tabular font-semibold">× {slot.count}</span>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <section className="mt-6">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-bold">
            Campus Locations{" "}
            {eventsReq.data && <span className="tabular text-sm font-normal text-muted">({eventsReq.data.pagination.total})</span>}
          </h2>
          {c.status !== "Completed" && (
            <button type="button" className={primaryButton} onClick={() => setEventFormOpen(true)}>
              + Add Event
            </button>
          )}
        </div>
        {eventsReq.error && <ErrorState message={eventsReq.error} onRetry={eventsReq.reload} />}
        {eventsReq.data && eventsReq.data.events.length === 0 && (
          <EmptyState title="No campus events yet" hint="Add a campus, date and venue to start building the activation calendar." />
        )}
        {eventsReq.data && eventsReq.data.events.length > 0 && <EventsTable events={eventsReq.data.events} dimmed={eventsReq.loading} />}
        {eventsReq.data && <PaginationBar pagination={eventsReq.data.pagination} onPage={setEventPage} />}
      </section>

      <EventFormModal
        open={eventFormOpen}
        campaign={c}
        onClose={() => setEventFormOpen(false)}
        onSaved={(event) => router.push(`/events/${event._id}`)}
      />

      <CampaignFormModal open={editOpen} campaign={c} onClose={() => setEditOpen(false)} onSaved={reload} />

      <ConfirmDialog
        open={!!nextStatus}
        title={`Move to ${nextStatus ? STATUS_LABELS[nextStatus] : ""}?`}
        message={
          nextStatus === "Completed"
            ? "Completed campaigns can't be edited or moved back."
            : `"${c.name}" will be marked as ${nextStatus ? STATUS_LABELS[nextStatus] : ""}.`
        }
        confirmLabel="Confirm"
        onClose={() => setNextStatus(null)}
        onConfirm={async () => {
          await api.patch(`/campaigns/${c._id}/status`, { status: nextStatus });
          reload();
        }}
      />
    </>
  );
}
