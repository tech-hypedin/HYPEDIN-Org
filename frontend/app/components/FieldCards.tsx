"use client";

import { useState } from "react";
import Link from "next/link";
import { api, getErrorMessage } from "../lib/api";
import { formatINR } from "../lib/format";
import { dayLabel } from "../lib/today";
import {
  CREW_ROLE_LABELS,
  VENDOR_SERVICE_LABELS,
  type FieldBooking,
  type FieldEventSummary,
} from "../lib/types";
import { AssignmentBadge, EventStatusBadge } from "./Badges";
import ReasonDialog from "./ReasonDialog";
import { cardClass, errorBox } from "./ui";

export const bookingLabel = (b: { role?: FieldBooking["role"]; service?: FieldBooking["service"] }): string =>
  b.role ? CREW_ROLE_LABELS[b.role] : b.service ? VENDOR_SERVICE_LABELS[b.service] : "Crew";

export const bookingAmount = (b: { rate: number; quantity: number; allowance: number }): number => b.rate * b.quantity + b.allowance;

function EventLines({ event, today }: { event: FieldEventSummary; today: string }) {
  const when = dayLabel(event.date, today);
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-brand-bright">
            {event.campaign.brand} • {event.code}
          </p>
          <h3 className="truncate text-base font-bold">{event.campus.name}</h3>
          <p className="truncate text-xs text-muted">
            {event.campus.city} • {event.venue}
          </p>
        </div>
        <EventStatusBadge status={event.status} />
      </div>
      <p className="mt-2 text-sm">
        <span className={`font-semibold ${when === "Today" ? "text-brand-bright" : "text-text"}`}>{when}</span>
        <span className="text-muted">
          {" "}
          • report {event.reportTime}
          {event.endTime && ` – ${event.endTime}`}
        </span>
      </p>
    </>
  );
}

// A volunteer's or vendor's booking. Invites can be answered right here.
export function BookingCard({ booking, today, onChanged }: { booking: FieldBooking; today: string; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [declining, setDeclining] = useState(false);

  const respond = async (accept: boolean, reason?: string) => {
    setBusy(true);
    setError("");
    try {
      await api.patch(`/field/assignments/${booking._id}/respond`, { accept, ...(reason ? { reason } : {}) });
      onChanged();
    } catch (err) {
      setError(getErrorMessage(err));
      throw err;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`${cardClass} p-4 ${booking.status === "Invited" ? "border-amber-500/40" : ""}`}>
      <Link href={`/field/events/${booking.event._id}`} className="block">
        <EventLines event={booking.event} today={today} />
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <AssignmentBadge status={booking.status} />
          <span className="text-muted">{bookingLabel(booking)}</span>
          <span className="tabular ml-auto font-semibold text-text">{formatINR(bookingAmount(booking))}</span>
        </div>
      </Link>

      {booking.status === "Invited" && (
        <div className="mt-3 border-t border-line pt-3">
          <p className="mb-2 text-xs text-amber-400">You&apos;ve been invited. Can you make it?</p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setDeclining(true)}
              className="rounded-lg border border-line bg-raised px-3 py-2.5 text-sm font-semibold text-muted transition hover:text-text disabled:opacity-60"
            >
              Decline
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void respond(true).catch(() => undefined)}
              className="rounded-lg bg-emerald-600 px-3 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-500 disabled:opacity-60"
            >
              {busy ? "Saving…" : "Accept"}
            </button>
          </div>
        </div>
      )}
      {error && <p className={`${errorBox} mt-3`}>{error}</p>}

      <ReasonDialog
        open={declining}
        title="Decline this invite?"
        label="Reason"
        placeholder="e.g. Exams that day"
        required={false}
        confirmLabel="Decline"
        onClose={() => setDeclining(false)}
        onConfirm={(reason) => respond(false, reason)}
      />
    </div>
  );
}

// A POC sees the events at their campus
export function PocEventCard({ event, today }: { event: FieldEventSummary; today: string }) {
  return (
    <Link href={`/field/events/${event._id}`} className={`${cardClass} block p-4 transition hover:border-zinc-600`}>
      <EventLines event={event} today={today} />
    </Link>
  );
}
