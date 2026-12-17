"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useFetch } from "../../lib/useFetch";
import { useDebounce } from "../../lib/useDebounce";
import { withQuery } from "../../lib/api";
import {
  EVENT_STATUS,
  EVENT_STATUS_LABELS,
  NOC_STATUS,
  NOC_STATUS_LABELS,
  type CampaignEvent,
  type EventStats,
  type Pagination,
} from "../../lib/types";
import PageHeader from "../../components/PageHeader";
import { PageLoader } from "../../components/Spinner";
import { EmptyState, ErrorState } from "../../components/States";
import PaginationBar from "../../components/PaginationBar";
import EventsTable from "../../components/EventsTable";
import EventFormModal from "../../components/EventFormModal";
import { cardClass, inputClass, primaryButton } from "../../components/ui";

function StatCard({ label, value, accent = false }: { label: string; value: number; accent?: boolean }) {
  return (
    <div className={`${cardClass} p-4`}>
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{label}</p>
      <p className={`tabular mt-1 text-2xl font-bold ${accent ? "text-brand-bright" : ""}`}>{value.toLocaleString("en-IN")}</p>
    </div>
  );
}

export default function EventsPage() {
  const router = useRouter();

  const [status, setStatus] = useState("");
  const [nocStatus, setNocStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebounce(search);

  const list = useFetch<{ events: CampaignEvent[]; pagination: Pagination }>(
    withQuery("/events", { status, nocStatus, from, to, search: debouncedSearch, page })
  );
  const stats = useFetch<EventStats>("/events/stats");
  const [formOpen, setFormOpen] = useState(false);

  const onFilter = (setter: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setter(e.target.value);
    setPage(1);
  };

  return (
    <>
      <PageHeader
        title="Campus Events"
        subtitle="Every campus location across your campaigns: status, NOC, live counts and checklists."
        actions={
          <button type="button" className={primaryButton} onClick={() => setFormOpen(true)}>
            + Add Event
          </button>
        }
      />

      {stats.data && (
        <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
          <StatCard label="Today" value={stats.data.today} />
          <StatCard label="Live Now" value={stats.data.byStatus.Live} accent />
          <StatCard label="Proof Due" value={stats.data.byStatus.ProofDue} />
          <StatCard label="NOC Pending" value={stats.data.nocPending} />
          <StatCard label="Total Footfall" value={stats.data.footfall} />
        </div>
      )}

      <div className="mb-5 flex flex-col gap-3 xl:flex-row">
        <input type="search" placeholder="Search code or venue..." value={search} onChange={onFilter(setSearch)} className={`${inputClass} xl:w-64`} />
        <div className="grid flex-1 grid-cols-2 gap-3 md:grid-cols-4">
          <select value={status} onChange={onFilter(setStatus)} className={inputClass} aria-label="Status">
            <option value="">All statuses</option>
            {EVENT_STATUS.map((s) => (
              <option key={s} value={s}>
                {EVENT_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
          <select value={nocStatus} onChange={onFilter(setNocStatus)} className={inputClass} aria-label="NOC">
            <option value="">Any NOC</option>
            {NOC_STATUS.map((s) => (
              <option key={s} value={s}>
                NOC {NOC_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
          <input type="date" value={from} onChange={onFilter(setFrom)} className={inputClass} aria-label="From date" title="From" />
          <input type="date" value={to} onChange={onFilter(setTo)} className={inputClass} aria-label="To date" title="To" />
        </div>
      </div>

      {list.error && <ErrorState message={list.error} onRetry={list.reload} />}
      {list.loading && !list.data && <PageLoader />}
      {list.data && list.data.events.length === 0 && (
        <EmptyState title="No events found" hint="Try a different filter, or add an event to a campaign." />
      )}
      {list.data && list.data.events.length > 0 && <EventsTable events={list.data.events} showCampaign dimmed={list.loading} />}
      {list.data && <PaginationBar pagination={list.data.pagination} onPage={setPage} />}

      <EventFormModal open={formOpen} onClose={() => setFormOpen(false)} onSaved={(event) => router.push(`/events/${event._id}`)} />
    </>
  );
}
