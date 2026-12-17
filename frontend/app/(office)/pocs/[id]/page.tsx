"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useAuth } from "../../../context/AuthContext";
import { useFetch } from "../../../lib/useFetch";
import { api } from "../../../lib/api";
import { formatDate, formatDateTime } from "../../../lib/format";
import type { Poc } from "../../../lib/types";
import PageHeader from "../../../components/PageHeader";
import { Tag } from "../../../components/Badges";
import { PageLoader } from "../../../components/Spinner";
import { ErrorState } from "../../../components/States";
import PocFormModal from "../../../components/PocFormModal";
import ConfirmDialog from "../../../components/ConfirmDialog";
import { LoginPanel, PayoutPanel, RatingPanel } from "../../../components/ProfilePanels";
import { cardClass, dangerButton, secondaryButton, smallButton } from "../../../components/ui";

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-2 text-sm">
      <span className="text-muted">{label}</span>
      <span className="text-right font-semibold">{value}</span>
    </div>
  );
}

export default function PocDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";

  const { data, error, loading, reload } = useFetch<{ poc: Poc }>(`/pocs/${id}`);
  const [editOpen, setEditOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);

  if (loading && !data) return <PageLoader />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const p = data.poc;
  const basePath = `/pocs/${p._id}`;

  const openWhatsapp = async () => {
    window.open(p.whatsappLink, "_blank", "noopener,noreferrer");
    // Record the contact; not important enough to show an error
    await api.patch(`${basePath}/contacted`).catch(() => undefined);
    reload();
  };

  return (
    <>
      <Link href="/pocs" className="mb-4 inline-block text-sm text-muted hover:text-text">
        ← POC Directory
      </Link>

      <PageHeader
        eyebrow={
          <Link href={`/campuses/${p.campus._id}`} className="hover:underline">
            {p.campus.name} • {p.campus.city}
          </Link>
        }
        title={p.name}
        subtitle={p.designation}
        actions={
          <>
            <button type="button" className={secondaryButton} onClick={openWhatsapp}>
              WhatsApp
            </button>
            <button type="button" className={secondaryButton} onClick={() => setEditOpen(true)}>
              Edit
            </button>
            {isAdmin && (
              <button type="button" className={p.isActive ? dangerButton : secondaryButton} onClick={() => setStatusOpen(true)}>
                {p.isActive ? "Hide" : "Restore"}
              </button>
            )}
          </>
        }
      />

      <div className="mb-4 flex flex-wrap gap-2">
        <Tag tone={p.type === "Faculty" ? "blue" : "neutral"}>{p.type}</Tag>
        {p.graduationYear && <Tag>Graduates {p.graduationYear}</Tag>}
        {!p.isActive && <Tag>Hidden</Tag>}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className={`${cardClass} p-5`}>
          <h2 className="mb-3 font-bold">Contact</h2>
          <div className="divide-y divide-line">
            <Row label="Phone" value={<span className="tabular">{p.phoneNumber}</span>} />
            <Row label="WhatsApp" value={<span className="tabular">{p.whatsappNumber ?? "Same as phone"}</span>} />
            <Row label="Email" value={p.email ?? "—"} />
            <Row label="Last contacted" value={formatDateTime(p.lastContactedAt)} />
            <Row label="Events done" value={<span className="tabular">{p.eventsCompleted}</span>} />
            <Row label="Added" value={formatDate(p.createdAt)} />
          </div>
          {p.notes && <p className="mt-3 rounded-lg bg-raised p-3 text-sm text-muted">{p.notes}</p>}
          <button
            type="button"
            className={`${smallButton} mt-4`}
            onClick={async () => {
              await api.patch(`${basePath}/contacted`).catch(() => undefined);
              reload();
            }}
          >
            Mark as contacted
          </button>
        </section>

        <PayoutPanel basePath={basePath} details={p.payoutDetails} isAdmin={isAdmin} onChanged={reload} />

        <div className="space-y-4">
          <RatingPanel basePath={basePath} score={p.reliabilityScore} count={p.ratingsCount} onChanged={reload} />
          <LoginPanel basePath={basePath} login={p.user} hasEmail={!!p.email} isActive={p.isActive} onChanged={reload} />
        </div>
      </div>

      <PocFormModal open={editOpen} poc={p} onClose={() => setEditOpen(false)} onSaved={reload} />
      <ConfirmDialog
        open={statusOpen}
        title={p.isActive ? "Hide POC?" : "Restore POC?"}
        message={
          p.isActive
            ? `${p.name} will disappear from lists${p.user ? " and their login will be blocked" : ""}.`
            : `${p.name} will show in lists again${p.user ? " and their login will work again" : ""}.`
        }
        confirmLabel={p.isActive ? "Hide" : "Restore"}
        danger={p.isActive}
        onClose={() => setStatusOpen(false)}
        onConfirm={async () => {
          await api.patch(`${basePath}/status`, { isActive: !p.isActive });
          reload();
        }}
      />
    </>
  );
}
