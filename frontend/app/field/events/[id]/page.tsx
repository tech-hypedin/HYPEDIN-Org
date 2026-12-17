"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect } from "react";
import { useAuth } from "../../../context/AuthContext";
import { useFetch } from "../../../lib/useFetch";
import { dayLabel, useTodayIST } from "../../../lib/today";
import type { FieldEventDetail } from "../../../lib/types";
import { EventStatusBadge } from "../../../components/Badges";
import { ChecklistPanel, CounterPanel, FieldProofsPanel, MyBookingPanel, PeoplePanel } from "../../../components/FieldEventPanels";
import { PageLoader } from "../../../components/Spinner";
import { ErrorState } from "../../../components/States";
import { cardClass } from "../../../components/ui";

// Google Maps link: the exact pin when the campus has one, otherwise a search for the address
const mapsLink = (event: FieldEventDetail["event"]): string => {
  const coords = event.campus.location?.coordinates;
  if (coords) return `https://www.google.com/maps/search/?api=1&query=${coords[1]},${coords[0]}`;
  const query = [event.campus.name, event.campus.address, event.campus.city].filter(Boolean).join(", ");
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
};

export default function FieldEventPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const today = useTodayIST();
  const { data, error, loading, reload } = useFetch<FieldEventDetail>(`/field/events/${id}`);

  // While the event is live, keep crew status and counts fresh (only when the tab is open on screen)
  const isLive = data?.event.status === "Live";
  useEffect(() => {
    if (!isLive) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") reload();
    }, 30_000);
    return () => clearInterval(timer);
  }, [isLive, reload]);

  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (loading && !data) return <PageLoader />;
  if (!data) return null;

  const { event, myBookings, permissions, crew } = data;
  const countsKey = `${event.metricCount}-${event.footfall}`;
  const checklistKey = event.checklist.map((c) => `${c._id}:${c.done ? 1 : 0}`).join(",");

  return (
    <div className="space-y-4">
      <Link href="/field" className="inline-block text-sm text-muted hover:text-text">
        ← My events
      </Link>

      <section className={`${cardClass} p-4`}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-brand-bright">
              {event.campaign.brand} • {event.campaign.name}
            </p>
            <h1 className="mt-1 text-xl font-black leading-tight">{event.campus.name}</h1>
            <p className="text-sm text-muted">{event.campus.city}</p>
          </div>
          <EventStatusBadge status={event.status} />
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
          <div className="rounded-lg bg-raised px-3 py-2">
            <dt className="text-[11px] uppercase tracking-wider text-muted">Date</dt>
            <dd className="font-semibold">{today ? dayLabel(event.date, today) : "—"}</dd>
          </div>
          <div className="rounded-lg bg-raised px-3 py-2">
            <dt className="text-[11px] uppercase tracking-wider text-muted">Report by</dt>
            <dd className="tabular font-semibold">
              {event.reportTime}
              {event.endTime ? ` – ${event.endTime}` : ""}
            </dd>
          </div>
          <div className="col-span-2 rounded-lg bg-raised px-3 py-2">
            <dt className="text-[11px] uppercase tracking-wider text-muted">Venue</dt>
            <dd className="font-semibold">{event.venue}</dd>
            {event.campus.address && <dd className="mt-0.5 text-xs text-muted">{event.campus.address}</dd>}
          </div>
        </dl>

        <a
          href={mapsLink(event)}
          target="_blank"
          rel="noreferrer"
          className="mt-3 flex items-center justify-center gap-2 rounded-lg border border-line py-2.5 text-sm font-semibold hover:bg-raised"
        >
          🗺️ Open in Google Maps
        </a>
        <p className="mt-2 text-center text-[11px] text-muted">Event code {event.code}</p>
      </section>

      {myBookings.map((b) => (
        <MyBookingPanel key={b._id} booking={b} eventStatus={event.status} onChanged={reload} />
      ))}

      {(event.status === "Live" || event.status === "ProofDue" || event.status === "Completed") && (
        <CounterPanel
          key={countsKey}
          eventId={event._id}
          metricType={event.metricType}
          initial={{ metricCount: event.metricCount, footfall: event.footfall, ...(event.metricTarget ? { metricTarget: event.metricTarget } : {}) }}
          canEdit={permissions.canUpdateMetrics}
        />
      )}

      <ChecklistPanel key={checklistKey} eventId={event._id} items={event.checklist} canEdit={permissions.canUpdateChecklist} />

      {event.status !== "Scheduled" && event.status !== "Cancelled" && (
        <FieldProofsPanel eventId={event._id} canUpload={permissions.canUploadProof} myUserId={user?._id ?? ""} onUploaded={reload} />
      )}

      <PeoplePanel poc={event.poc} crew={crew} />
    </div>
  );
}
