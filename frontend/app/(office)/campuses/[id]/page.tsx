"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useAuth } from "../../../context/AuthContext";
import { useFetch } from "../../../lib/useFetch";
import { api, withQuery } from "../../../lib/api";
import { formatDate, refName } from "../../../lib/format";
import { CAMPUS_TIER_LABELS, stateName, type Campus, type Pagination, type Poc } from "../../../lib/types";
import PageHeader from "../../../components/PageHeader";
import { Tag } from "../../../components/Badges";
import { PageLoader } from "../../../components/Spinner";
import { EmptyState, ErrorState } from "../../../components/States";
import CampusFormModal from "../../../components/CampusFormModal";
import PocFormModal from "../../../components/PocFormModal";
import PocCard from "../../../components/PocCard";
import ConfirmDialog from "../../../components/ConfirmDialog";
import { cardClass, dangerButton, primaryButton, secondaryButton } from "../../../components/ui";

function Info({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{label}</p>
      <p className="mt-1 text-sm font-semibold">{value}</p>
    </div>
  );
}

type PendingAction = "verify" | "unverify" | "hide" | "restore" | null;

export default function CampusDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";

  const campusReq = useFetch<{ campus: Campus }>(`/campuses/${id}`);
  const pocsReq = useFetch<{ pocs: Poc[]; pagination: Pagination }>(withQuery("/pocs", { campus: id, limit: 50 }));

  const [editOpen, setEditOpen] = useState(false);
  const [pocOpen, setPocOpen] = useState(false);
  const [action, setAction] = useState<PendingAction>(null);

  if (campusReq.loading && !campusReq.data) return <PageLoader />;
  if (campusReq.error) return <ErrorState message={campusReq.error} onRetry={campusReq.reload} />;
  if (!campusReq.data) return null;

  const c = campusReq.data.campus;
  const coords = c.location?.coordinates;

  const actionText: Record<Exclude<PendingAction, null>, { title: string; message: string; label: string }> = {
    verify: { title: "Verify campus?", message: `${c.name} will be marked as verified.`, label: "Verify" },
    unverify: { title: "Mark as unverified?", message: `${c.name} will be marked as unverified.`, label: "Mark unverified" },
    hide: { title: "Hide campus?", message: `${c.name} will disappear from lists. Its POCs stay as they are.`, label: "Hide" },
    restore: { title: "Restore campus?", message: `${c.name} will show in lists again.`, label: "Restore" },
  };

  const runAction = async () => {
    if (action === "verify" || action === "unverify") {
      await api.patch(`/campuses/${c._id}/verify`, { isVerified: action === "verify" });
    } else {
      await api.patch(`/campuses/${c._id}/status`, { isActive: action === "restore" });
    }
    campusReq.reload();
  };

  return (
    <>
      <Link href="/campuses" className="mb-4 inline-block text-sm text-muted hover:text-text">
        ← All Campuses
      </Link>

      <PageHeader
        eyebrow={`${CAMPUS_TIER_LABELS[c.tier]} • ${c.city}`}
        title={c.name}
        subtitle={[c.address, c.city, stateName(c.state), c.pincode].filter(Boolean).join(", ")}
        actions={
          <>
            <button type="button" className={secondaryButton} onClick={() => setEditOpen(true)}>
              Edit
            </button>
            {isAdmin && (
              <>
                <button type="button" className={secondaryButton} onClick={() => setAction(c.isVerified ? "unverify" : "verify")}>
                  {c.isVerified ? "Mark Unverified" : "Verify"}
                </button>
                <button type="button" className={c.isActive ? dangerButton : secondaryButton} onClick={() => setAction(c.isActive ? "hide" : "restore")}>
                  {c.isActive ? "Hide" : "Restore"}
                </button>
              </>
            )}
          </>
        }
      />

      <div className="mb-4 flex flex-wrap gap-2">
        <Tag tone={c.isVerified ? "green" : "amber"}>{c.isVerified ? "Verified" : "Unverified"}</Tag>
        <Tag tone={c.permissionRating === "Smooth" ? "green" : c.permissionRating === "Strict" ? "red" : "amber"}>
          Permission: {c.permissionRating}
        </Tag>
        {!c.isActive && <Tag>Hidden</Tag>}
      </div>

      <section className={`${cardClass} grid gap-5 p-5 sm:grid-cols-2 lg:grid-cols-4`}>
        <Info label="Footfall Score" value={<span className="tabular">{c.footfallScore} / 100</span>} />
        <Info label="Past Brands" value={c.pastBrands.join(", ") || "None yet"} />
        <Info label="Location" value={coords ? <span className="tabular">{coords[1]}, {coords[0]}</span> : "Not set"} />
        <Info label="Added" value={`${formatDate(c.createdAt)} by ${refName(c.createdBy)}`} />
        {c.notes && <Info label="Notes" value={<span className="font-normal text-muted">{c.notes}</span>} />}
      </section>

      <div className="mb-4 mt-8 flex items-center justify-between">
        <h2 className="text-lg font-bold">
          POCs at this campus
          {pocsReq.data && <span className="tabular ml-2 text-sm font-normal text-muted">({pocsReq.data.pagination.total})</span>}
        </h2>
        {c.isActive && (
          <button type="button" className={primaryButton} onClick={() => setPocOpen(true)}>
            + Add POC
          </button>
        )}
      </div>

      {pocsReq.error && <ErrorState message={pocsReq.error} onRetry={pocsReq.reload} />}
      {pocsReq.loading && !pocsReq.data && <PageLoader />}
      {pocsReq.data && pocsReq.data.pocs.length === 0 && (
        <EmptyState title="No POCs yet" hint="Add a student or faculty contact for this campus." />
      )}
      {pocsReq.data && pocsReq.data.pocs.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {pocsReq.data.pocs.map((p) => (
            <PocCard key={p._id} poc={p} showCampus={false} />
          ))}
        </div>
      )}

      <CampusFormModal open={editOpen} campus={c} onClose={() => setEditOpen(false)} onSaved={campusReq.reload} />
      <PocFormModal
        open={pocOpen}
        campus={{ _id: c._id, name: c.name, city: c.city, state: c.state, tier: c.tier }}
        onClose={() => setPocOpen(false)}
        onSaved={pocsReq.reload}
      />
      <ConfirmDialog
        open={!!action}
        title={action ? actionText[action].title : ""}
        message={action ? actionText[action].message : ""}
        confirmLabel={action ? actionText[action].label : ""}
        danger={action === "hide"}
        onClose={() => setAction(null)}
        onConfirm={runAction}
      />
    </>
  );
}
