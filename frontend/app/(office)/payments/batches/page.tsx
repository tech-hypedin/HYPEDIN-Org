"use client";

import { useState } from "react";
import Link from "next/link";
import { useAuth } from "../../../context/AuthContext";
import { useFetch } from "../../../lib/useFetch";
import { withQuery } from "../../../lib/api";
import { downloadFile } from "../../../lib/download";
import { formatDateTime, formatINR } from "../../../lib/format";
import type { Pagination, PayoutBatch } from "../../../lib/types";
import PageHeader from "../../../components/PageHeader";
import { BatchBadge } from "../../../components/Badges";
import { PageLoader } from "../../../components/Spinner";
import { EmptyState, ErrorState } from "../../../components/States";
import PaginationBar from "../../../components/PaginationBar";
import { cardClass, errorBox, secondaryButton, smallButton, tableCell, tableHead } from "../../../components/ui";

// Admin only: every bank file exported from Payments, newest first
export default function BatchesPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";
  const [page, setPage] = useState(1);
  const list = useFetch<{ batches: PayoutBatch[]; pagination: Pagination }>(isAdmin ? withQuery("/payouts/batches", { page, limit: 20 }) : null);
  const [downloading, setDownloading] = useState("");
  const [error, setError] = useState("");

  const download = async (batch: PayoutBatch) => {
    setDownloading(batch._id);
    setError("");
    try {
      await downloadFile("get", `/payouts/batches/${batch._id}/csv`, undefined, `${batch.code}-${batch.method}.csv`);
      list.reload(); // download count went up
    } catch (err) {
      setError(err instanceof Error ? err.message : "Download failed");
    } finally {
      setDownloading("");
    }
  };

  const header = (
    <PageHeader
      eyebrow={<Link href="/payments">← Payments</Link>}
      title="Payout batches"
      subtitle="Each export makes one batch. Hand the file to finance, then record UTRs here once they pay."
      actions={
        <Link href="/payments" className={secondaryButton}>
          Back to payouts
        </Link>
      }
    />
  );

  if (!isAdmin) {
    return (
      <>
        {header}
        <EmptyState title="Admins only" hint="Bank files hold payee account details, so only an Admin can see batches." />
      </>
    );
  }

  const batches = list.data?.batches ?? [];

  return (
    <>
      {header}
      {error && <p className={`${errorBox} mb-3`}>{error}</p>}
      {list.error && <ErrorState message={list.error} onRetry={list.reload} />}
      {list.loading && !list.data && <PageLoader />}
      {list.data && batches.length === 0 && (
        <EmptyState title="No batches yet" hint="Approve payouts, then use Export Approved on the Payments page." />
      )}

      {batches.length > 0 && (
        <div className={`${cardClass} overflow-x-auto ${list.loading ? "opacity-60" : ""}`}>
          <table className="w-full min-w-[880px]">
            <thead className="border-b border-line">
              <tr>
                <th className={tableHead}>Batch</th>
                <th className={tableHead}>Payouts</th>
                <th className={tableHead}>Total</th>
                <th className={tableHead}>Paid</th>
                <th className={tableHead}>Status</th>
                <th className={tableHead}>Exported</th>
                <th className={tableHead}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {batches.map((b) => (
                <tr key={b._id} className="border-b border-line/60 last:border-0">
                  <td className={tableCell}>
                    <Link href={`/payments/batches/${b._id}`} className="tabular font-semibold hover:text-brand-bright">
                      {b.code}
                    </Link>
                    <p className="text-xs text-muted">
                      {b.method}
                      {b.campaign && ` • ${b.campaign.name}`}
                    </p>
                  </td>
                  <td className={`${tableCell} tabular`}>{b.payoutCount}</td>
                  <td className={`${tableCell} tabular font-bold`}>{formatINR(b.totalAmount)}</td>
                  <td className={`${tableCell} tabular`}>
                    {b.paidCount}/{b.payoutCount}
                    <p className="text-xs text-muted">{formatINR(b.paidAmount)}</p>
                  </td>
                  <td className={tableCell}>
                    <BatchBadge status={b.status} />
                  </td>
                  <td className={`${tableCell} text-xs text-muted`}>
                    <p>{formatDateTime(b.exportedAt)}</p>
                    <p>by {b.exportedBy?.name ?? "—"}</p>
                    {b.downloadCount > 0 && <p>Downloaded {b.downloadCount}×</p>}
                  </td>
                  <td className={tableCell}>
                    <div className="flex flex-wrap gap-1.5">
                      <Link href={`/payments/batches/${b._id}`} className={smallButton}>
                        {b.status === "Exported" || b.status === "PartiallyPaid" ? "Record UTRs" : "Open"}
                      </Link>
                      {(b.status === "Exported" || b.status === "PartiallyPaid") && (
                        <button type="button" className={smallButton} disabled={downloading === b._id} onClick={() => void download(b)}>
                          {downloading === b._id ? "Downloading…" : "CSV"}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {list.data && <PaginationBar pagination={list.data.pagination} onPage={setPage} />}
    </>
  );
}
