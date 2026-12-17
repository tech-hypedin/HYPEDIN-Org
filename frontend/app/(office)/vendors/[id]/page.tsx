"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useAuth } from "../../../context/AuthContext";
import { useFetch } from "../../../lib/useFetch";
import { api } from "../../../lib/api";
import { formatDate, formatINR } from "../../../lib/format";
import { RATE_UNIT_LABELS, VENDOR_SERVICE_LABELS, stateName, type Vendor } from "../../../lib/types";
import PageHeader from "../../../components/PageHeader";
import { Tag } from "../../../components/Badges";
import { PageLoader } from "../../../components/Spinner";
import { ErrorState } from "../../../components/States";
import VendorFormModal from "../../../components/VendorFormModal";
import ConfirmDialog from "../../../components/ConfirmDialog";
import { LoginPanel, PayoutPanel, RatingPanel } from "../../../components/ProfilePanels";
import { cardClass, dangerButton, secondaryButton, tableCell, tableHead } from "../../../components/ui";

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-2 text-sm">
      <span className="text-muted">{label}</span>
      <span className="text-right font-semibold">{value}</span>
    </div>
  );
}

export default function VendorDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";

  const { data, error, loading, reload } = useFetch<{ vendor: Vendor }>(`/vendors/${id}`);
  const [editOpen, setEditOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);

  if (loading && !data) return <PageLoader />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const v = data.vendor;
  const basePath = `/vendors/${v._id}`;

  return (
    <>
      <Link href="/vendors" className="mb-4 inline-block text-sm text-muted hover:text-text">
        ← Vendor Directory
      </Link>

      <PageHeader
        eyebrow={`${v.city}, ${stateName(v.state)}`}
        title={v.name}
        subtitle={v.contactPerson ? `Contact: ${v.contactPerson.name}${v.contactPerson.designation ? `, ${v.contactPerson.designation}` : ""}` : undefined}
        actions={
          <>
            <button type="button" className={secondaryButton} onClick={() => setEditOpen(true)}>
              Edit
            </button>
            {isAdmin && (
              <button type="button" className={v.isActive ? dangerButton : secondaryButton} onClick={() => setStatusOpen(true)}>
                {v.isActive ? "Hide" : "Restore"}
              </button>
            )}
          </>
        }
      />

      <div className="mb-4 flex flex-wrap gap-2">
        {v.services.map((s) => (
          <Tag key={s} tone="red">
            {VENDOR_SERVICE_LABELS[s]}
          </Tag>
        ))}
        {!v.isActive && <Tag>Hidden</Tag>}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className={`${cardClass} p-5`}>
          <h2 className="mb-3 font-bold">Details</h2>
          <div className="divide-y divide-line">
            <Row label="Phone" value={<span className="tabular">{v.phoneNumber}</span>} />
            <Row label="Email" value={v.email ?? "—"} />
            {v.contactPerson && <Row label="Contact phone" value={<span className="tabular">{v.contactPerson.phoneNumber}</span>} />}
            <Row label="Day rate" value={v.dayRate !== undefined ? `${formatINR(v.dayRate)}/day` : "—"} />
            <Row label="Also serves" value={v.serviceCities.join(", ") || "—"} />
            <Row label="GSTIN" value={v.gstin ? <span className="tabular">{v.gstin}</span> : "—"} />
            <Row label="Added" value={formatDate(v.createdAt)} />
          </div>
          {v.notes && <p className="mt-3 rounded-lg bg-raised p-3 text-sm text-muted">{v.notes}</p>}
        </section>

        <PayoutPanel basePath={basePath} details={v.payoutDetails} isAdmin={isAdmin} onChanged={reload} />

        <div className="space-y-4">
          <RatingPanel
            basePath={basePath}
            score={v.ratingAverage}
            count={v.ratingsCount}
            onChanged={reload}
            extra={<p className="tabular mt-2 text-xs text-muted">{v.eventsCompleted} events done</p>}
          />
          <LoginPanel basePath={basePath} login={v.user} hasEmail={!!v.email} isActive={v.isActive} onChanged={reload} />
        </div>
      </div>

      <section className={`${cardClass} mt-4 overflow-x-auto`}>
        <h2 className="px-5 pt-5 font-bold">Rate Card</h2>
        {v.rateCard.length === 0 ? (
          <p className="p-5 text-sm text-muted">No rate card yet. Add lines with Edit.</p>
        ) : (
          <table className="mt-3 w-full min-w-[480px]">
            <thead className="border-b border-line">
              <tr>
                <th className={tableHead}>Item</th>
                <th className={tableHead}>Rate</th>
                <th className={tableHead}>Unit</th>
              </tr>
            </thead>
            <tbody>
              {v.rateCard.map((line, index) => (
                <tr key={`${line.item}-${index}`} className="border-b border-line/60 last:border-0">
                  <td className={tableCell}>{line.item}</td>
                  <td className={`${tableCell} tabular font-semibold`}>{formatINR(line.rate)}</td>
                  <td className={`${tableCell} text-muted`}>{RATE_UNIT_LABELS[line.unit]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <VendorFormModal open={editOpen} vendor={v} onClose={() => setEditOpen(false)} onSaved={reload} />
      <ConfirmDialog
        open={statusOpen}
        title={v.isActive ? "Hide vendor?" : "Restore vendor?"}
        message={
          v.isActive
            ? `${v.name} will disappear from the directory${v.user ? " and their login will be blocked" : ""}.`
            : `${v.name} will show in the directory again${v.user ? " and their login will work again" : ""}.`
        }
        confirmLabel={v.isActive ? "Hide" : "Restore"}
        danger={v.isActive}
        onClose={() => setStatusOpen(false)}
        onConfirm={async () => {
          await api.patch(`${basePath}/status`, { isActive: !v.isActive });
          reload();
        }}
      />
    </>
  );
}
