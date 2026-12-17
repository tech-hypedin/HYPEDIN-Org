"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { useAuth } from "../../../../context/AuthContext";
import { useFetch } from "../../../../lib/useFetch";
import { downloadFile } from "../../../../lib/download";
import { formatDate, formatDateTime, formatINR } from "../../../../lib/format";
import { payeeName, type Payout, type PayoutBatch, type UserSummary } from "../../../../lib/types";
import PageHeader from "../../../../components/PageHeader";
import { BatchBadge, PayoutBadge } from "../../../../components/Badges";
import { PageLoader } from "../../../../components/Spinner";
import { EmptyState, ErrorState } from "../../../../components/States";
import { ImportPaymentsModal, RecordPaymentModal } from "../../../../components/PayoutModals";
import { cardClass, errorBox, primaryButton, secondaryButton, smallButton, tableCell, tableHead } from "../../../../components/ui";

type BatchDetail = { batch: PayoutBatch & { lastDownloadedBy?: UserSummary }; payouts: Payout[] };

export default function BatchDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";
  const { data, error, loading, reload } = useFetch<BatchDetail>(isAdmin ? `/payouts/batches/${id}` : null);

  const [recording, setRecording] = useState<Payout | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  const [copied, setCopied] = useState("");

  if (!isAdmin) {
    return <EmptyState title="Admins only" hint="Bank files hold payee account details, so only an Admin can see batches." />;
  }
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading && !data) return <PageLoader />;
  if (!data) return null;

  const { batch, payouts } = data;
  const open = payouts.filter((p) => p.status === "Exported");
  const failed = payouts.filter((p) => p.status === "Failed");
  const failedAmount = failed.reduce((sum, p) => sum + p.amount, 0);

  const download = async () => {
    setDownloading(true);
    setDownloadError("");
    try {
      await downloadFile("get", `/payouts/batches/${batch._id}/csv`, undefined, `${batch.code}-${batch.method}.csv`);
      reload();
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : "Download failed");
    } finally {
      setDownloading(false);
    }
  };

  const copyId = async (payoutId: string) => {
    try {
      await navigator.clipboard.writeText(payoutId);
      setCopied(payoutId);
      setTimeout(() => setCopied((c) => (c === payoutId ? "" : c)), 1500);
    } catch {
      // clipboard blocked: the ID is still visible to select by hand
    }
  };

  const cards = [
    { label: "Batch total", value: formatINR(batch.totalAmount), sub: `${batch.payoutCount} payouts` },
    { label: "Paid", value: formatINR(batch.paidAmount), sub: `${batch.paidCount} payouts`, tone: "text-emerald-400" },
    { label: "Awaiting UTR", value: String(open.length), sub: formatINR(open.reduce((sum, p) => sum + p.amount, 0)), tone: open.length ? "text-amber-400" : "" },
    { label: "Failed", value: String(failed.length), sub: formatINR(failedAmount), tone: failed.length ? "text-red-400" : "" },
  ];

  return (
    <>
      <PageHeader
        eyebrow={<Link href="/payments/batches">← Batches</Link>}
        title={batch.code}
        subtitle={`${batch.method} bank file${batch.campaign ? ` • ${batch.campaign.name}` : ""} • exported ${formatDateTime(batch.exportedAt)} by ${batch.exportedBy?.name ?? "—"}`}
        actions={
          <>
            {open.length > 0 && (
              <button type="button" className={secondaryButton} disabled={downloading} onClick={() => void download()}>
                {downloading ? "Downloading…" : "Download CSV again"}
              </button>
            )}
            {open.length > 0 && (
              <button type="button" className={primaryButton} onClick={() => setImportOpen(true)}>
                Import UTRs
              </button>
            )}
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-3 text-xs text-muted">
        <BatchBadge status={batch.status} />
        {batch.downloadCount > 0 && (
          <span>
            Downloaded {batch.downloadCount}× • last {formatDateTime(batch.lastDownloadedAt)}
            {batch.lastDownloadedBy && ` by ${batch.lastDownloadedBy.name}`}
          </span>
        )}
      </div>

      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className={`${cardClass} p-3`}>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{c.label}</p>
            <p className={`tabular mt-1 text-lg font-bold ${c.tone ?? ""}`}>{c.value}</p>
            <p className="tabular text-xs text-muted">{c.sub}</p>
          </div>
        ))}
      </div>

      {downloadError && <p className={`${errorBox} mb-3`}>{downloadError}</p>}
      {failed.length > 0 && (
        <p className="mb-3 text-xs text-muted">
          Failed payouts are back on the <Link href="/payments" className="text-brand-bright hover:underline">Payments</Link> page under Failed. Fix the payee&apos;s
          details, re-approve, and they go out in the next export.
        </p>
      )}

      {payouts.length === 0 ? (
        <EmptyState title="No payouts in this batch" />
      ) : (
        <div className={`${cardClass} overflow-x-auto ${loading ? "opacity-60" : ""}`}>
          <table className="w-full min-w-[900px]">
            <thead className="border-b border-line">
              <tr>
                <th className={tableHead}>Payee</th>
                <th className={tableHead}>Event</th>
                <th className={tableHead}>Amount</th>
                <th className={tableHead}>Status</th>
                <th className={tableHead}>Payment</th>
                <th className={tableHead}>Payout ID</th>
                <th className={tableHead}></th>
              </tr>
            </thead>
            <tbody>
              {payouts.map((p) => (
                <tr key={p._id} className="border-b border-line/60 last:border-0">
                  <td className={tableCell}>
                    <p className="font-semibold">{payeeName(p)}</p>
                    <p className="tabular text-xs text-muted">
                      {p.method} • {p.payeeLabel ?? "—"}
                    </p>
                  </td>
                  <td className={tableCell}>
                    <Link href={`/events/${p.event._id}`} className="font-semibold hover:text-brand-bright">
                      {p.event.code}
                    </Link>
                    <p className="text-xs text-muted">{p.event.campus.name}</p>
                  </td>
                  <td className={`${tableCell} tabular font-bold`}>{formatINR(p.amount)}</td>
                  <td className={tableCell}>
                    <PayoutBadge status={p.status} />
                  </td>
                  <td className={`${tableCell} text-xs`}>
                    {p.utr && (
                      <>
                        <p className="tabular text-emerald-400">UTR {p.utr}</p>
                        <p className="text-muted">{formatDate(p.paidAt)}</p>
                      </>
                    )}
                    {p.status === "Failed" && p.failureReason && <p className="text-red-400">{p.failureReason}</p>}
                    {!p.utr && p.status !== "Failed" && <span className="text-muted">—</span>}
                  </td>
                  <td className={tableCell}>
                    <button
                      type="button"
                      className="tabular text-[11px] text-zinc-500 hover:text-text"
                      onClick={() => void copyId(p._id)}
                      title="Copy payout ID"
                    >
                      {copied === p._id ? "Copied" : p._id}
                    </button>
                  </td>
                  <td className={`${tableCell} text-right`}>
                    {p.status === "Exported" && (
                      <button type="button" className={smallButton} onClick={() => setRecording(p)}>
                        Record payment
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <RecordPaymentModal payout={recording} onClose={() => setRecording(null)} onSaved={reload} />
      <ImportPaymentsModal batchId={batch._id} open={importOpen} onClose={() => setImportOpen(false)} onSaved={reload} />
    </>
  );
}
