"use client";

import { useState } from "react";
import Link from "next/link";
import AssignCrewModal from "./AssignCrewModal";
import ReasonDialog from "./ReasonDialog";
import { AssignmentBadge } from "./Badges";
import { cardClass, errorBox, inputClass, primaryButton, smallButton, tableCell, tableHead } from "./ui";
import { api, getErrorMessage, withQuery } from "../lib/api";
import { useFetch } from "../lib/useFetch";
import { formatDateTime, formatINR } from "../lib/format";
import {
  ASSIGNMENT_ACTION_LABELS,
  CREW_ROLE_LABELS,
  NEXT_ASSIGNMENT_STATUS,
  VENDOR_SERVICE_LABELS,
  type Assignment,
  type AssignmentStatus,
  type CampaignEvent,
  type CrewSummary,
  type Pagination,
} from "../lib/types";

// Crew can be added while the event is Scheduled or Live
const OPEN_FOR_CREW = ["Scheduled", "Live"];
// Invites that never turned into work can be removed
const DELETABLE: AssignmentStatus[] = ["Invited", "Declined", "Cancelled"];

const personName = (a: Assignment): string => a.volunteer?.name ?? a.vendor?.name ?? "—";
const personLink = (a: Assignment): string => (a.volunteer ? `/volunteers/${a.volunteer._id}` : `/vendors/${a.vendor?._id ?? ""}`);

function RateCrew({ assignment, onDone }: { assignment: Assignment; onDone: () => void }) {
  const [rating, setRating] = useState("5");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await api.post(`/assignments/${assignment._id}/rating`, { rating: Number(rating) });
      onDone();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="inline-flex items-center gap-1">
      <select value={rating} onChange={(e) => setRating(e.target.value)} className={`${inputClass} w-16 px-2 py-1 text-xs`} aria-label="Rating">
        {["5", "4", "3", "2", "1"].map((r) => (
          <option key={r} value={r}>
            ★ {r}
          </option>
        ))}
      </select>
      <button type="button" className={smallButton} disabled={busy} onClick={save}>
        Rate
      </button>
      {error && <span className="text-[11px] text-red-400">{error}</span>}
    </span>
  );
}

export default function CrewPanel({ event }: { event: CampaignEvent }) {
  const summary = useFetch<CrewSummary>(withQuery("/assignments/crew", { event: event._id }));
  const list = useFetch<{ assignments: Assignment[]; pagination: Pagination }>(
    withQuery("/assignments", { event: event._id, limit: 200 })
  );
  const [assignOpen, setAssignOpen] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [reasonFor, setReasonFor] = useState<{ assignment: Assignment; status: "Cancelled" | "Declined" } | null>(null);

  const reload = () => {
    summary.reload();
    list.reload();
  };

  const run = async (id: string, call: () => Promise<unknown>) => {
    setBusyId(id);
    setError("");
    try {
      await call();
      reload();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusyId("");
    }
  };

  const changeStatus = (a: Assignment, status: AssignmentStatus) => {
    if (status === "Cancelled" || status === "Declined") {
      setReasonFor({ assignment: a, status });
      return;
    }
    void run(a._id, () => api.patch(`/assignments/${a._id}/status`, { status }));
  };

  const assignments = list.data?.assignments ?? [];
  const canAdd = OPEN_FOR_CREW.includes(event.status);

  return (
    <section className={`${cardClass} mt-4 p-5`}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-bold">
            Crew{" "}
            {summary.data && (
              <span className={`tabular text-sm ${summary.data.isFullyStaffed ? "text-emerald-400" : "text-brand-bright"}`}>
                {summary.data.label} Confirmed
              </span>
            )}
          </h2>
          {summary.data && summary.data.totals.invited > 0 && (
            <p className="tabular text-xs text-muted">{summary.data.totals.invited} invite(s) waiting for a reply</p>
          )}
        </div>
        {canAdd && (
          <button type="button" className={primaryButton} onClick={() => setAssignOpen(true)}>
            + Assign Crew
          </button>
        )}
      </div>

      {summary.data && summary.data.slots.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {summary.data.slots.map((slot) => {
            const full = slot.confirmed >= slot.required;
            return (
              <span
                key={slot.role}
                className={`tabular rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                  full ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400" : "border-line bg-raised text-muted"
                }`}
              >
                {CREW_ROLE_LABELS[slot.role]} {slot.confirmed}/{slot.required}
                {slot.invited > 0 && <span className="font-normal"> (+{slot.invited} invited)</span>}
              </span>
            );
          })}
        </div>
      )}

      {(error || list.error || summary.error) && <p className={`${errorBox} mb-3`}>{error || list.error || summary.error}</p>}

      {list.data && assignments.length === 0 && (
        <p className="rounded-lg border border-dashed border-line p-6 text-center text-sm text-muted">
          No crew yet.{canAdd ? " Use Assign Crew to invite volunteers and book vendors." : ""}
        </p>
      )}

      {assignments.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px]">
            <thead className="border-b border-line">
              <tr>
                <th className={tableHead}>Who</th>
                <th className={tableHead}>Role / Service</th>
                <th className={tableHead}>Status</th>
                <th className={tableHead}>Amount</th>
                <th className={tableHead}>Times</th>
                <th className={tableHead}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {assignments.map((a) => {
                const next = NEXT_ASSIGNMENT_STATUS[a.status];
                const busy = busyId === a._id;
                return (
                  <tr key={a._id} className="border-b border-line/60 last:border-0">
                    <td className={tableCell}>
                      <Link href={personLink(a)} className="font-semibold hover:text-brand-bright">
                        {personName(a)}
                      </Link>
                      <p className="tabular text-xs text-muted">{a.volunteer?.phoneNumber ?? a.vendor?.phoneNumber}</p>
                    </td>
                    <td className={tableCell}>
                      {a.role ? CREW_ROLE_LABELS[a.role] : a.service ? `${VENDOR_SERVICE_LABELS[a.service]} (vendor)` : "—"}
                    </td>
                    <td className={tableCell}>
                      <AssignmentBadge status={a.status} />
                      {a.declineReason && <p className="mt-1 max-w-[180px] text-[11px] text-zinc-500">{a.declineReason}</p>}
                    </td>
                    <td className={`${tableCell} tabular`}>
                      <p className="font-semibold">{formatINR(a.amount)}</p>
                      <p className="text-[11px] text-muted">
                        {formatINR(a.rate)} × {a.quantity}
                        {a.allowance > 0 && ` + ${formatINR(a.allowance)}`}
                      </p>
                    </td>
                    <td className={`${tableCell} text-xs text-muted`}>
                      {a.checkInAt ? <p>In: {formatDateTime(a.checkInAt)}</p> : null}
                      {a.checkOutAt ? <p>Out: {formatDateTime(a.checkOutAt)}</p> : null}
                      {a.hoursWorked !== null && <p className="tabular">{a.hoursWorked} h</p>}
                      {!a.checkInAt && "—"}
                    </td>
                    <td className={tableCell}>
                      <div className="flex flex-wrap gap-1.5">
                        {next.map((status) => (
                          <button
                            key={status}
                            type="button"
                            className={`${smallButton} ${status === "Cancelled" || status === "NoShow" ? "border-red-900 text-red-400" : ""}`}
                            disabled={busy}
                            onClick={() => changeStatus(a, status)}
                          >
                            {ASSIGNMENT_ACTION_LABELS[status]}
                          </button>
                        ))}
                        {DELETABLE.includes(a.status) && (
                          <button
                            type="button"
                            className={`${smallButton} text-muted`}
                            disabled={busy}
                            onClick={() => run(a._id, () => api.delete(`/assignments/${a._id}`))}
                          >
                            Remove
                          </button>
                        )}
                        {a.status === "CheckedOut" &&
                          (a.rating ? (
                            <span className="tabular text-xs text-amber-400">★ {a.rating}</span>
                          ) : (
                            <RateCrew assignment={a} onDone={reload} />
                          ))}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <AssignCrewModal open={assignOpen} event={event} slots={summary.data?.slots ?? []} onClose={() => setAssignOpen(false)} onAssigned={reload} />

      <ReasonDialog
        open={!!reasonFor}
        title={reasonFor ? `${ASSIGNMENT_ACTION_LABELS[reasonFor.status]}: ${personName(reasonFor.assignment)}` : ""}
        required={reasonFor?.status === "Cancelled"}
        placeholder={reasonFor?.status === "Cancelled" ? "e.g. Role no longer needed" : "e.g. Exams that day"}
        confirmLabel={reasonFor ? ASSIGNMENT_ACTION_LABELS[reasonFor.status] : "Save"}
        onClose={() => setReasonFor(null)}
        onConfirm={async (reason) => {
          if (!reasonFor) return;
          await api.patch(`/assignments/${reasonFor.assignment._id}/status`, {
            status: reasonFor.status,
            ...(reason ? { reason } : {}),
          });
          reload();
        }}
      />
    </section>
  );
}
