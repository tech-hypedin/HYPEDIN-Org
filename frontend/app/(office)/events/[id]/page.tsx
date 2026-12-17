"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useAuth } from "../../../context/AuthContext";
import { useFetch } from "../../../lib/useFetch";
import { api } from "../../../lib/api";
import { formatDate, formatDateTime, refName } from "../../../lib/format";
import {
  EVENT_ACTION_LABELS,
  EVENT_STATUS_LABELS,
  NEXT_EVENT_STATUS,
  type CampaignEvent,
  type EventStatus,
} from "../../../lib/types";
import PageHeader from "../../../components/PageHeader";
import { EventStatusBadge } from "../../../components/Badges";
import { PageLoader } from "../../../components/Spinner";
import { ErrorState } from "../../../components/States";
import Modal from "../../../components/Modal";
import ConfirmDialog from "../../../components/ConfirmDialog";
import EventFormModal from "../../../components/EventFormModal";
import CrewPanel from "../../../components/CrewPanel";
import ProofsPanel from "../../../components/ProofsPanel";
import { CancelForm, ChecklistPanel, CounterPanel, KitPanel, NocPanel } from "../../../components/EventPanels";
import { cardClass, dangerButton, primaryButton, secondaryButton } from "../../../components/ui";

const STATUS_MESSAGES: Partial<Record<EventStatus, string>> = {
  Live: "The event goes live. The field team can check in and start counting.",
  ProofDue: "The event is over. The team uploads proofs next.",
  Completed: "Checks that the minimum proofs are uploaded (5 crowd photos, 1 setup photo).",
  Verified: "Approves the proofs and creates a Pending payout for everyone who checked out. This can't be undone.",
  Scheduled: "The event goes back to Scheduled. Crew will need to be booked again.",
};

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-2 text-sm">
      <span className="text-muted">{label}</span>
      <span className="text-right font-semibold">{value}</span>
    </div>
  );
}

export default function EventDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";

  const { data, error, loading, reload } = useFetch<{ event: CampaignEvent }>(`/events/${id}`);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [nextStatus, setNextStatus] = useState<EventStatus | null>(null);

  if (loading && !data) return <PageLoader />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const e = data.event;
  // Only Admins can verify, because it creates payouts
  const actions = NEXT_EVENT_STATUS[e.status].filter((s) => s !== "Verified" || isAdmin);
  const canDelete = e.status === "Scheduled" || e.status === "Cancelled";
  const whatsapp = e.poc ? (e.poc.whatsappNumber ?? e.poc.phoneNumber).replace(/\D/g, "") : "";

  return (
    <>
      <Link href={`/campaigns/${e.campaign._id}`} className="mb-4 inline-block text-sm text-muted hover:text-text">
        ← {e.campaign.name}
      </Link>

      <PageHeader
        eyebrow={`${e.code} • ${e.campus.city}`}
        title={e.campus.name}
        subtitle={`${formatDate(e.date)} • ${e.reportTime}${e.endTime ? ` – ${e.endTime}` : ""} • ${e.venue}`}
        actions={
          <>
            <EventStatusBadge status={e.status} />
            {actions.map((s) => (
              <button
                key={s}
                type="button"
                className={s === "Cancelled" ? dangerButton : s === "Live" || s === "Verified" ? primaryButton : secondaryButton}
                onClick={() => (s === "Cancelled" ? setCancelOpen(true) : setNextStatus(s))}
              >
                {EVENT_ACTION_LABELS[s]}
              </button>
            ))}
            {e.status !== "Verified" && (
              <button type="button" className={secondaryButton} onClick={() => setEditOpen(true)}>
                Edit
              </button>
            )}
            {canDelete && (
              <button type="button" className={dangerButton} onClick={() => setDeleteOpen(true)}>
                Delete
              </button>
            )}
          </>
        }
      />

      {e.status === "Cancelled" && e.cancelReason && (
        <p className="mb-4 rounded-lg border border-line bg-raised px-3 py-2 text-sm text-muted">Cancelled: {e.cancelReason}</p>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <section className={`${cardClass} p-5`}>
          <h2 className="mb-3 font-bold">Details</h2>
          <div className="divide-y divide-line">
            <Row label="Campaign" value={`${e.campaign.brand} • ${e.campaign.code}`} />
            <Row label="Campus" value={<Link href={`/campuses/${e.campus._id}`} className="hover:text-brand-bright">{e.campus.name}</Link>} />
            <Row
              label="POC"
              value={
                e.poc ? (
                  <span>
                    {e.poc.name}{" "}
                    <a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noreferrer" className="text-emerald-400 hover:underline">
                      WhatsApp
                    </a>
                  </span>
                ) : (
                  "Not set"
                )
              }
            />
            <Row label="Started" value={formatDateTime(e.startedAt)} />
            <Row label="Ended" value={formatDateTime(e.endedAt)} />
            {e.status === "Verified" && <Row label="Verified" value={`${formatDateTime(e.verifiedAt)} • ${refName(e.verifiedBy)}`} />}
          </div>
          {e.notes && <p className="mt-3 rounded-lg bg-raised p-3 text-sm text-muted">{e.notes}</p>}
        </section>

        <CounterPanel event={e} onChanged={reload} />
        <NocPanel key={`${e.nocStatus}-${e.nocNote ?? ""}`} event={e} onChanged={reload} />
        <ChecklistPanel event={e} onChanged={reload} />
        <KitPanel event={e} onChanged={reload} />
      </div>

      {/* key: reload crew and proofs when the event moves to another status */}
      <CrewPanel key={`crew-${e.status}`} event={e} />
      <ProofsPanel key={`proofs-${e.status}`} event={e} />

      <EventFormModal open={editOpen} event={e} onClose={() => setEditOpen(false)} onSaved={reload} />

      <ConfirmDialog
        open={!!nextStatus}
        title={nextStatus ? `${EVENT_ACTION_LABELS[nextStatus]}?` : ""}
        message={nextStatus ? (STATUS_MESSAGES[nextStatus] ?? `Move to ${EVENT_STATUS_LABELS[nextStatus]}.`) : ""}
        confirmLabel={nextStatus ? EVENT_ACTION_LABELS[nextStatus] : "Confirm"}
        onClose={() => setNextStatus(null)}
        onConfirm={async () => {
          await api.patch(`/events/${e._id}/status`, { status: nextStatus });
          reload();
        }}
      />

      <Modal open={cancelOpen} title="Cancel Event" eyebrow={e.code} onClose={() => setCancelOpen(false)} width="max-w-md">
        <CancelForm
          onClose={() => setCancelOpen(false)}
          onCancel={async (reason) => {
            await api.patch(`/events/${e._id}/status`, { status: "Cancelled", reason });
            reload();
          }}
        />
      </Modal>

      <ConfirmDialog
        open={deleteOpen}
        title="Delete event?"
        message={`${e.code} at ${e.campus.name} will be removed for good. Use Cancel instead if you want to keep a record.`}
        confirmLabel="Delete"
        danger
        onClose={() => setDeleteOpen(false)}
        onConfirm={async () => {
          await api.delete(`/events/${e._id}`);
          router.push(`/campaigns/${e.campaign._id}`);
        }}
      />
    </>
  );
}
