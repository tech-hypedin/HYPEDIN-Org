"use client";

import { useState } from "react";
import Link from "next/link";
import { useAuth } from "../../context/AuthContext";
import { useFetch } from "../../lib/useFetch";
import { api, getErrorMessage, withQuery } from "../../lib/api";
import { formatDate, formatINR } from "../../lib/format";
import {
  NEXT_PAYOUT_STATUS,
  PAYOUT_ACTION_LABELS,
  PAYOUT_STATUS,
  PAYOUT_STATUS_LABELS,
  adminOnlyPayoutMove,
  payeeName,
  type Campaign,
  type Pagination,
  type Payout,
  type PayoutStats,
  type PayoutStatus,
} from "../../lib/types";
import PageHeader from "../../components/PageHeader";
import { PayoutBadge } from "../../components/Badges";
import { PageLoader } from "../../components/Spinner";
import { EmptyState, ErrorState } from "../../components/States";
import PaginationBar from "../../components/PaginationBar";
import ReasonDialog from "../../components/ReasonDialog";
import { ExportModal, PayoutEditModal } from "../../components/PayoutModals";
import { cardClass, errorBox, inputClass, primaryButton, secondaryButton, smallButton, successBox, tableCell, tableHead } from "../../components/ui";

const EDITABLE: PayoutStatus[] = ["Pending", "OnHold"];
const NEEDS_REASON: PayoutStatus[] = ["OnHold", "Cancelled"];

export default function PaymentsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";

  const [status, setStatus] = useState<PayoutStatus>("Pending");
  const [campaign, setCampaign] = useState("");
  const [payeeType, setPayeeType] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);

  const filters = { campaign, payeeType };
  const list = useFetch<{ payouts: Payout[]; pagination: Pagination }>(withQuery("/payouts", { ...filters, status, page, limit: 50 }));
  const stats = useFetch<PayoutStats>(withQuery("/payouts/stats", filters));
  const campaigns = useFetch<{ campaigns: Campaign[] }>("/campaigns?limit=100");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<Payout | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [reasonFor, setReasonFor] = useState<{ ids: string[]; status: PayoutStatus } | null>(null);

  const payouts = list.data?.payouts ?? [];
  // Moves this user may make from the current tab
  const moves = NEXT_PAYOUT_STATUS[status].filter((next) => isAdmin || !adminOnlyPayoutMove(status, next));

  const reload = () => {
    list.reload();
    stats.reload();
    setSelected([]);
  };

  const switchTab = (next: PayoutStatus) => {
    setStatus(next);
    setPage(1);
    setSelected([]);
    setNotice("");
    setError("");
  };

  const onFilter = (setter: (v: string) => void) => (e: React.ChangeEvent<HTMLSelectElement>) => {
    setter(e.target.value);
    setPage(1);
    setSelected([]);
  };

  // One or many payouts to a new status
  const move = async (ids: string[], next: PayoutStatus, reason?: string) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (ids.length === 1) {
        await api.patch(`/payouts/${ids[0]}/status`, { status: next, ...(reason ? { reason } : {}) });
        setNotice(`Moved to ${PAYOUT_STATUS_LABELS[next]}.`);
      } else {
        const res = await api.post<{ message: string; failed: { id: string; message: string }[] }>("/payouts/bulk-status", {
          ids,
          status: next,
          ...(reason ? { reason } : {}),
        });
        const failed = res.data.failed;
        setNotice(res.data.message + (failed.length ? `. ${failed.length} couldn't move: ${failed[0]?.message ?? ""}` : ""));
      }
      reload();
    } catch (err) {
      setError(getErrorMessage(err));
      throw err;
    } finally {
      setBusy(false);
    }
  };

  const startMove = (ids: string[], next: PayoutStatus) => {
    if (NEEDS_REASON.includes(next)) setReasonFor({ ids, status: next });
    else void move(ids, next).catch(() => undefined);
  };

  const allChecked = payouts.length > 0 && payouts.every((p) => selected.includes(p._id));
  const toggleAll = () => setSelected(allChecked ? [] : payouts.map((p) => p._id));
  const toggle = (id: string) => setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const selectedTotal = payouts.filter((p) => selected.includes(p._id)).reduce((sum, p) => sum + p.amount, 0);

  return (
    <>
      <PageHeader
        title="Payments"
        subtitle="Crew and vendor payouts: approve, export the bank file, then record UTRs once finance pays."
        actions={
          isAdmin ? (
            <>
              <Link href="/payments/batches" className={secondaryButton}>
                Batches
              </Link>
              <button type="button" className={primaryButton} onClick={() => setExportOpen(true)}>
                Export Approved
              </button>
            </>
          ) : undefined
        }
      />

      {/* Status cards double as tabs */}
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        {PAYOUT_STATUS.map((s) => {
          const row = stats.data?.byStatus[s];
          const active = s === status;
          return (
            <button
              key={s}
              type="button"
              onClick={() => switchTab(s)}
              className={`${cardClass} p-3 text-left transition ${active ? "border-brand bg-brand/10" : "hover:border-zinc-600"}`}
            >
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{PAYOUT_STATUS_LABELS[s]}</p>
              <p className="tabular mt-1 text-lg font-bold">{row ? formatINR(row.amount) : "—"}</p>
              <p className="tabular text-xs text-muted">{row ? `${row.count} payout${row.count === 1 ? "" : "s"}` : ""}</p>
            </button>
          );
        })}
      </div>

      <div className="mb-4 flex flex-col gap-3 md:flex-row">
        <select value={campaign} onChange={onFilter(setCampaign)} className={`${inputClass} md:w-72`} aria-label="Campaign">
          <option value="">All campaigns</option>
          {(campaigns.data?.campaigns ?? []).map((c) => (
            <option key={c._id} value={c._id}>
              {c.name} ({c.code})
            </option>
          ))}
        </select>
        <select value={payeeType} onChange={onFilter(setPayeeType)} className={`${inputClass} md:w-48`} aria-label="Payee type">
          <option value="">Crew & vendors</option>
          <option value="Volunteer">Crew only</option>
          <option value="Vendor">Vendors only</option>
        </select>
      </div>

      {notice && <p className={`${successBox} mb-3`}>{notice}</p>}
      {error && <p className={`${errorBox} mb-3`}>{error}</p>}

      {selected.length > 0 && moves.length > 0 && (
        <div className={`${cardClass} mb-3 flex flex-wrap items-center gap-3 px-4 py-3`}>
          <span className="tabular text-sm">
            <span className="font-bold">{selected.length}</span> selected • {formatINR(selectedTotal)}
          </span>
          <div className="ml-auto flex flex-wrap gap-2">
            {moves.map((next) => (
              <button
                key={next}
                type="button"
                className={`${smallButton} ${next === "Approved" ? "border-emerald-800 text-emerald-400" : next === "Cancelled" ? "border-red-900 text-red-400" : ""}`}
                disabled={busy}
                onClick={() => startMove(selected, next)}
              >
                {PAYOUT_ACTION_LABELS[next]} ({selected.length})
              </button>
            ))}
          </div>
        </div>
      )}

      {list.error && <ErrorState message={list.error} onRetry={list.reload} />}
      {list.loading && !list.data && <PageLoader />}
      {list.data && payouts.length === 0 && (
        <EmptyState
          title={`No ${PAYOUT_STATUS_LABELS[status].toLowerCase()} payouts`}
          hint={status === "Pending" ? "Payouts appear here when an event is Verified, for everyone who checked out." : undefined}
        />
      )}

      {payouts.length > 0 && (
        <div className={`${cardClass} overflow-x-auto ${list.loading ? "opacity-60" : ""}`}>
          <table className="w-full min-w-[960px]">
            <thead className="border-b border-line">
              <tr>
                {moves.length > 0 && (
                  <th className={`${tableHead} w-10`}>
                    <input type="checkbox" checked={allChecked} onChange={toggleAll} className="h-4 w-4 accent-brand" aria-label="Select all" />
                  </th>
                )}
                <th className={tableHead}>Payee</th>
                <th className={tableHead}>Event</th>
                <th className={tableHead}>Amount</th>
                <th className={tableHead}>Status</th>
                <th className={tableHead}>Details</th>
                <th className={tableHead}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {payouts.map((p) => {
                const link = p.volunteer ? `/volunteers/${p.volunteer._id}` : `/vendors/${p.vendor?._id ?? ""}`;
                return (
                  <tr key={p._id} className="border-b border-line/60 last:border-0">
                    {moves.length > 0 && (
                      <td className={tableCell}>
                        <input type="checkbox" checked={selected.includes(p._id)} onChange={() => toggle(p._id)} className="h-4 w-4 accent-brand" aria-label={`Select ${payeeName(p)}`} />
                      </td>
                    )}
                    <td className={tableCell}>
                      <Link href={link} className="font-semibold hover:text-brand-bright">
                        {payeeName(p)}
                      </Link>
                      <p className="text-xs text-muted">
                        {p.payeeType === "Vendor" ? "Vendor" : "Crew"} • {p.volunteer?.city ?? p.vendor?.city}
                      </p>
                    </td>
                    <td className={tableCell}>
                      <Link href={`/events/${p.event._id}`} className="font-semibold hover:text-brand-bright">
                        {p.event.code}
                      </Link>
                      <p className="text-xs text-muted">
                        {p.event.campus.name} • {formatDate(p.event.date)}
                      </p>
                      <p className="text-[11px] text-zinc-500">{p.campaign.name}</p>
                    </td>
                    <td className={`${tableCell} tabular`}>
                      <p className="font-bold">{formatINR(p.amount)}</p>
                      <p className="text-[11px] text-muted">
                        {formatINR(p.rate)} × {p.quantity}
                        {p.allowance > 0 && ` + ${formatINR(p.allowance)}`}
                        {p.deductions > 0 && ` − ${formatINR(p.deductions)}`}
                      </p>
                    </td>
                    <td className={tableCell}>
                      <PayoutBadge status={p.status} />
                    </td>
                    <td className={`${tableCell} max-w-[220px] text-xs text-muted`}>
                      {p.holdReason && p.status === "OnHold" && <p>Hold: {p.holdReason}</p>}
                      {p.failureReason && p.status === "Failed" && <p className="text-red-400">Failed: {p.failureReason}</p>}
                      {p.deductionNote && <p>Deduction: {p.deductionNote}</p>}
                      {p.payeeLabel && <p className="tabular">{p.method} • {p.payeeLabel}</p>}
                      {p.utr && <p className="tabular text-emerald-400">UTR {p.utr}</p>}
                      {p.notes && <p>{p.notes}</p>}
                    </td>
                    <td className={tableCell}>
                      <div className="flex flex-wrap gap-1.5">
                        {moves.map((next) => (
                          <button
                            key={next}
                            type="button"
                            className={`${smallButton} ${next === "Approved" ? "border-emerald-800 text-emerald-400" : next === "Cancelled" ? "border-red-900 text-red-400" : ""}`}
                            disabled={busy}
                            onClick={() => startMove([p._id], next)}
                          >
                            {PAYOUT_ACTION_LABELS[next]}
                          </button>
                        ))}
                        {EDITABLE.includes(p.status) && (
                          <button type="button" className={smallButton} onClick={() => setEditing(p)}>
                            Edit
                          </button>
                        )}
                        {p.status === "Exported" && isAdmin && (
                          <Link href="/payments/batches" className={smallButton}>
                            Record UTR
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {list.data && <PaginationBar pagination={list.data.pagination} onPage={(n) => { setPage(n); setSelected([]); }} />}

      {status === "Pending" && !isAdmin && payouts.length > 0 && (
        <p className="mt-3 text-xs text-muted">Only an Admin can approve payouts. You can edit amounts, put them on hold or cancel them.</p>
      )}

      <PayoutEditModal payout={editing} onClose={() => setEditing(null)} onSaved={reload} />
      {isAdmin && <ExportModal open={exportOpen} onClose={() => setExportOpen(false)} onExported={reload} />}

      <ReasonDialog
        open={!!reasonFor}
        title={reasonFor ? `${PAYOUT_ACTION_LABELS[reasonFor.status]}${reasonFor.ids.length > 1 ? ` (${reasonFor.ids.length})` : ""}` : ""}
        placeholder={reasonFor?.status === "OnHold" ? "e.g. Waiting for corrected bank details" : "e.g. Duplicate booking"}
        confirmLabel={reasonFor ? PAYOUT_ACTION_LABELS[reasonFor.status] : "Save"}
        onClose={() => setReasonFor(null)}
        onConfirm={async (reason) => {
          if (reasonFor) await move(reasonFor.ids, reasonFor.status, reason);
        }}
      />
    </>
  );
}
