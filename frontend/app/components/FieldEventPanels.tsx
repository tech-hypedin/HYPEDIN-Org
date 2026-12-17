"use client";

import { isAxiosError } from "axios";
import { useRef, useState } from "react";
import { api, getErrorMessage } from "../lib/api";
import { formatDateTime, formatINR } from "../lib/format";
import { getPosition, tryGetPosition } from "../lib/geo";
import { shrinkImage } from "../lib/media";
import { useFetch } from "../lib/useFetch";
import {
  PROOF_ACCEPT,
  PROOF_TYPE_LABELS,
  PROOF_TYPES,
  CREW_ROLE_LABELS,
  proofFileSrc,
  type ChecklistItem,
  type FieldCrewMember,
  type FieldEventDetail,
  type MetricType,
  type Proof,
  type ProofSummary,
  type ProofType,
} from "../lib/types";
import { AssignmentBadge, ProofBadge } from "./Badges";
import ConfirmDialog from "./ConfirmDialog";
import ReasonDialog from "./ReasonDialog";
import { bookingAmount, bookingLabel } from "./FieldCards";
import { cardClass, errorBox, successBox } from "./ui";

const panel = `${cardClass} p-4`;
const panelTitle = "mb-3 text-sm font-bold uppercase tracking-wider text-muted";
const bigButton =
  "w-full rounded-xl px-4 py-4 text-base font-bold transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60";

// ---------- my booking: accept / decline, check in / out ----------

type MyBooking = FieldEventDetail["myBookings"][number];

export function MyBookingPanel({ booking, eventStatus, onChanged }: { booking: MyBooking; eventStatus: string; onChanged: () => void }) {
  const [busy, setBusy] = useState<"" | "accept" | "checkin" | "checkout">("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [declining, setDeclining] = useState(false);
  const [confirmOut, setConfirmOut] = useState(false);

  const run = async (kind: "accept" | "checkin" | "checkout", action: () => Promise<string>) => {
    setBusy(kind);
    setError("");
    setNotice("");
    try {
      setNotice(await action());
      onChanged();
    } catch (err) {
      setError(isAxiosError(err) || !(err instanceof Error) ? getErrorMessage(err) : err.message);
      throw err;
    } finally {
      setBusy("");
    }
  };

  const respond = (accept: boolean, reason?: string) =>
    run("accept", async () => {
      const res = await api.patch<{ message: string }>(`/field/assignments/${booking._id}/respond`, { accept, ...(reason ? { reason } : {}) });
      return res.data.message;
    });

  const checkIn = () =>
    run("checkin", async () => {
      const pos = await getPosition(); // asks for location permission the first time
      const res = await api.post<{ message: string; distanceMeters: number | null }>(`/field/assignments/${booking._id}/check-in`, {
        lat: pos.lat,
        lng: pos.lng,
      });
      return res.data.distanceMeters !== null ? `${res.data.message} (${res.data.distanceMeters} m from the venue pin)` : res.data.message;
    });

  const checkOut = () =>
    run("checkout", async () => {
      const res = await api.post<{ message: string }>(`/field/assignments/${booking._id}/check-out`, {});
      return res.data.message;
    });

  return (
    <section className={`${panel} ${booking.status === "CheckedIn" ? "border-emerald-700/60" : ""}`}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold uppercase tracking-wider text-muted">Your booking</h2>
        <AssignmentBadge status={booking.status} />
      </div>
      <p className="text-sm">
        <span className="font-semibold">{bookingLabel(booking)}</span>
        <span className="tabular text-muted">
          {" "}
          • {formatINR(booking.rate)} × {booking.quantity}
          {booking.allowance > 0 && ` + ${formatINR(booking.allowance)}`} ={" "}
        </span>
        <span className="tabular font-bold">{formatINR(bookingAmount(booking))}</span>
      </p>
      {booking.checkInAt && <p className="mt-1 text-xs text-muted">Checked in {formatDateTime(booking.checkInAt)}</p>}
      {booking.checkOutAt && <p className="text-xs text-muted">Checked out {formatDateTime(booking.checkOutAt)}</p>}

      <div className="mt-4 space-y-2">
        {booking.status === "Invited" && (
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={!!busy} onClick={() => setDeclining(true)} className={`${bigButton} border border-line bg-raised text-muted`}>
              Decline
            </button>
            <button
              type="button"
              disabled={!!busy}
              onClick={() => void respond(true).catch(() => undefined)}
              className={`${bigButton} bg-emerald-600 text-white hover:bg-emerald-500`}
            >
              {busy === "accept" ? "Saving…" : "Accept"}
            </button>
          </div>
        )}

        {booking.status === "Confirmed" &&
          (eventStatus === "Live" ? (
            <>
              <button
                type="button"
                disabled={!!busy}
                onClick={() => void checkIn().catch(() => undefined)}
                className={`${bigButton} bg-brand text-white hover:bg-red-700`}
              >
                {busy === "checkin" ? "Getting your location…" : "📍 Check in"}
              </button>
              <p className="text-center text-[11px] text-muted">We use your location once, to confirm you&apos;re at the venue.</p>
            </>
          ) : (
            <p className="rounded-lg bg-raised px-3 py-2.5 text-sm text-muted">
              {eventStatus === "Scheduled"
                ? "Check-in opens when the HYPEDIN team starts the event."
                : "This event is closed for check-in."}
            </p>
          ))}

        {booking.status === "CheckedIn" && (
          <button
            type="button"
            disabled={!!busy}
            onClick={() => setConfirmOut(true)}
            className={`${bigButton} border border-line bg-raised text-text hover:bg-raised-2`}
          >
            {busy === "checkout" ? "Checking out…" : "Check out"}
          </button>
        )}
      </div>

      {notice && <p className={`${successBox} mt-3`}>{notice}</p>}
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
      <ConfirmDialog
        open={confirmOut}
        title="Check out now?"
        message="Only check out when your shift is over. You can't check in again for this event."
        confirmLabel="Check out"
        onClose={() => setConfirmOut(false)}
        onConfirm={checkOut}
      />
    </section>
  );
}

// ---------- live counter ----------

const METRIC_WORD: Record<MetricType, string> = { Samples: "Samples", Footfall: "Footfall", Demos: "Demos", Registrations: "Registrations" };

interface Counts {
  metricCount: number;
  footfall: number;
  metricTarget?: number;
}

export function CounterPanel({
  eventId,
  metricType,
  initial,
  canEdit,
}: {
  eventId: string;
  metricType: MetricType;
  initial: Counts;
  canEdit: boolean;
}) {
  const [counts, setCounts] = useState<Counts>(initial);
  const [pending, setPending] = useState({ metricCount: 0, footfall: 0 });
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [exact, setExact] = useState("");

  // Every tap is sent as "+n", so several phones counting at once never overwrite each other
  const bump = async (field: "metricCount" | "footfall", by: number) => {
    setError("");
    setPending((p) => ({ ...p, [field]: p[field] + by }));
    try {
      const res = await api.patch<Counts>(`/field/events/${eventId}/metrics`, { [field]: by, increment: true });
      setCounts({ metricCount: res.data.metricCount, footfall: res.data.footfall, ...(res.data.metricTarget ? { metricTarget: res.data.metricTarget } : {}) });
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setPending((p) => ({ ...p, [field]: p[field] - by }));
    }
  };

  const saveExact = async () => {
    const value = Number(exact);
    if (!Number.isInteger(value) || value < 0) {
      setError("Enter a whole number, 0 or more.");
      return;
    }
    setError("");
    try {
      const res = await api.patch<Counts>(`/field/events/${eventId}/metrics`, { metricCount: value });
      setCounts({ metricCount: res.data.metricCount, footfall: res.data.footfall, ...(res.data.metricTarget ? { metricTarget: res.data.metricTarget } : {}) });
      setEditing(false);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const shown = counts.metricCount + pending.metricCount;
  const footfall = counts.footfall + pending.footfall;
  const pct = counts.metricTarget ? Math.min(100, Math.round((shown / counts.metricTarget) * 100)) : null;

  return (
    <section className={panel}>
      <h2 className={panelTitle}>Live count</h2>
      <div className="text-center">
        <p className="tabular text-5xl font-black tracking-tight">{shown.toLocaleString("en-IN")}</p>
        <p className="mt-1 text-xs uppercase tracking-widest text-muted">
          {METRIC_WORD[metricType]}
          {counts.metricTarget ? ` of ${counts.metricTarget.toLocaleString("en-IN")}` : ""}
        </p>
        {pct !== null && (
          <div className="mx-auto mt-3 h-2 max-w-xs overflow-hidden rounded-full bg-raised-2">
            <div className="h-full rounded-full bg-brand-bright transition-all" style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>

      {canEdit && (
        <>
          <div className="mt-4 grid grid-cols-4 gap-2">
            {[1, 10, 50, 100].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => void bump("metricCount", n)}
                className="tabular rounded-xl bg-brand py-4 text-lg font-black text-white transition active:scale-95"
              >
                +{n}
              </button>
            ))}
          </div>
          <div className="mt-2 flex items-center justify-between text-xs">
            <button type="button" onClick={() => void bump("metricCount", -1)} className="rounded-md border border-line px-3 py-1.5 font-semibold text-muted">
              −1 (undo)
            </button>
            <button
              type="button"
              onClick={() => {
                setExact(String(shown));
                setEditing((e) => !e);
              }}
              className="font-semibold text-muted underline-offset-2 hover:underline"
            >
              Set exact number
            </button>
          </div>
          {editing && (
            <div className="mt-2 flex gap-2">
              <input
                type="number"
                inputMode="numeric"
                min={0}
                value={exact}
                onChange={(e) => setExact(e.target.value)}
                className="tabular w-full rounded-lg border border-line bg-raised px-3 py-2 text-sm outline-none focus:border-brand"
                aria-label="Exact count"
              />
              <button type="button" onClick={() => void saveExact()} className="rounded-lg bg-raised-2 px-4 text-sm font-semibold">
                Save
              </button>
            </div>
          )}
        </>
      )}

      <div className="mt-4 flex items-center justify-between rounded-lg bg-raised px-3 py-2.5">
        <div>
          <p className="tabular text-lg font-bold">{footfall.toLocaleString("en-IN")}</p>
          <p className="text-[11px] uppercase tracking-wider text-muted">Footfall</p>
        </div>
        {canEdit && (
          <div className="flex gap-2">
            {[10, 50].map((n) => (
              <button key={n} type="button" onClick={() => void bump("footfall", n)} className="tabular rounded-lg bg-raised-2 px-3 py-2 text-sm font-bold active:scale-95">
                +{n}
              </button>
            ))}
          </div>
        )}
      </div>
      {!canEdit && <p className="mt-2 text-center text-[11px] text-muted">Check in to update the count.</p>}
      {error && <p className={`${errorBox} mt-3`}>{error}</p>}
    </section>
  );
}

// ---------- checklist ----------

export function ChecklistPanel({ eventId, items, canEdit }: { eventId: string; items: ChecklistItem[]; canEdit: boolean }) {
  const [list, setList] = useState(items);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");

  const toggle = async (item: ChecklistItem) => {
    setBusyId(item._id);
    setError("");
    try {
      const res = await api.patch<{ checklist: ChecklistItem[] }>(`/field/events/${eventId}/checklist/${item._id}`, { done: !item.done });
      setList(res.data.checklist);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusyId("");
    }
  };

  if (list.length === 0) return null;
  const done = list.filter((i) => i.done).length;

  return (
    <section className={panel}>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-bold uppercase tracking-wider text-muted">Checklist</h2>
        <span className="tabular text-xs text-muted">
          {done}/{list.length} done
        </span>
      </div>
      <ul className="space-y-2">
        {list.map((item) => (
          <li key={item._id}>
            <button
              type="button"
              disabled={!canEdit || busyId === item._id}
              onClick={() => void toggle(item)}
              className={`flex w-full items-center gap-3 rounded-lg border px-3 py-3 text-left text-sm transition ${
                item.done ? "border-emerald-800 bg-emerald-950/40" : "border-line bg-raised"
              } ${canEdit ? "active:scale-[0.99]" : "cursor-default"}`}
            >
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border text-xs font-bold ${
                  item.done ? "border-emerald-500 bg-emerald-500 text-black" : "border-zinc-600"
                }`}
              >
                {item.done ? "✓" : ""}
              </span>
              <span className={item.done ? "text-emerald-300" : ""}>{item.label}</span>
            </button>
          </li>
        ))}
      </ul>
      {!canEdit && <p className="mt-2 text-[11px] text-muted">The Event Lead, Ground Manager or campus POC ticks these off.</p>}
      {error && <p className={`${errorBox} mt-3`}>{error}</p>}
    </section>
  );
}

// ---------- proofs: camera upload + gallery ----------

type UploadState = { name: string; progress: number } | null;

export function FieldProofsPanel({
  eventId,
  canUpload,
  myUserId,
  onUploaded,
}: {
  eventId: string;
  canUpload: boolean;
  myUserId: string;
  onUploaded: () => void;
}) {
  const { data, error: loadError, reload } = useFetch<{ proofs: Proof[]; summary: ProofSummary }>(`/field/events/${eventId}/proofs`);
  const [type, setType] = useState<ProofType>("CrowdPhoto");
  const [caption, setCaption] = useState("");
  const [upload, setUpload] = useState<UploadState>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [deleting, setDeleting] = useState<Proof | null>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  const isImageType = type !== "Video" && type !== "Document";

  const sendFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setError("");
    setNotice("");
    const position = tryGetPosition(); // started now, used for every file (never blocks)
    let sent = 0;
    for (const original of Array.from(files)) {
      try {
        setUpload({ name: original.name, progress: 0 });
        const file = isImageType ? await shrinkImage(original) : original;
        const pos = await position;
        const form = new FormData();
        form.append("type", type);
        if (caption.trim()) form.append("caption", caption.trim());
        if (pos) {
          form.append("lat", String(pos.lat));
          form.append("lng", String(pos.lng));
        }
        form.append("capturedAt", new Date(original.lastModified || Date.now()).toISOString());
        form.append("file", file); // last, so the text fields arrive first
        await api.post(`/field/events/${eventId}/proofs`, form, {
          onUploadProgress: (e) => setUpload({ name: original.name, progress: e.total ? Math.round((e.loaded / e.total) * 100) : 0 }),
        });
        sent += 1;
      } catch (err) {
        setError(`${original.name}: ${getErrorMessage(err)}`);
        break;
      }
    }
    setUpload(null);
    if (sent > 0) {
      setNotice(`${sent} ${sent === 1 ? "file" : "files"} uploaded.`);
      setCaption("");
      reload();
      onUploaded();
    }
  };

  const remove = async () => {
    if (!deleting) return;
    await api.delete(`/field/proofs/${deleting._id}`);
    reload();
    onUploaded();
  };

  const summary = data?.summary;
  const proofs = data?.proofs ?? [];

  return (
    <section className={panel}>
      <h2 className={panelTitle}>Proofs</h2>

      {summary && (
        <div className="mb-3 flex flex-wrap gap-2">
          {summary.types
            .filter((t) => t.required > 0)
            .map((t) => (
              <span
                key={t.type}
                className={`tabular rounded-full border px-2.5 py-1 text-xs font-semibold ${
                  t.met ? "border-emerald-800 bg-emerald-950/40 text-emerald-400" : "border-amber-700/60 bg-amber-500/10 text-amber-400"
                }`}
              >
                {t.met ? "✓ " : ""}
                {PROOF_TYPE_LABELS[t.type]} {t.count}/{t.required}
              </span>
            ))}
        </div>
      )}

      {canUpload ? (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {PROOF_TYPES.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setType(t)}
                className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                  type === t ? "bg-brand text-white" : "border border-line bg-raised text-muted"
                }`}
              >
                {PROOF_TYPE_LABELS[t]}
              </button>
            ))}
          </div>
          <input
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            maxLength={200}
            placeholder="Caption (optional), e.g. Stall at main gate"
            className="w-full rounded-lg border border-line bg-raised px-3 py-2.5 text-sm outline-none focus:border-brand"
          />
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={!!upload}
              onClick={() => cameraRef.current?.click()}
              className={`${bigButton} bg-brand py-3.5 text-sm text-white hover:bg-red-700`}
            >
              {type === "Video" ? "🎥 Record" : type === "Document" ? "📷 Scan" : "📷 Take photo"}
            </button>
            <button
              type="button"
              disabled={!!upload}
              onClick={() => galleryRef.current?.click()}
              className={`${bigButton} border border-line bg-raised py-3.5 text-sm text-text`}
            >
              From gallery
            </button>
          </div>
          {/* capture="environment" opens the back camera straight away on phones */}
          <input
            ref={cameraRef}
            type="file"
            accept={type === "Video" ? "video/*" : "image/*"}
            capture="environment"
            className="hidden"
            onChange={(e) => {
              void sendFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={galleryRef}
            type="file"
            multiple
            accept={PROOF_ACCEPT[type]}
            className="hidden"
            onChange={(e) => {
              void sendFiles(e.target.files);
              e.target.value = "";
            }}
          />
          {upload && (
            <div className="rounded-lg bg-raised px-3 py-2.5">
              <p className="truncate text-xs text-muted">
                Uploading {upload.name}… {upload.progress}%
              </p>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-raised-2">
                <div className="h-full rounded-full bg-brand-bright transition-all" style={{ width: `${upload.progress}%` }} />
              </div>
            </div>
          )}
        </div>
      ) : (
        <p className="rounded-lg bg-raised px-3 py-2.5 text-sm text-muted">Check in at the event to upload proofs.</p>
      )}

      {notice && <p className={`${successBox} mt-3`}>{notice}</p>}
      {error && <p className={`${errorBox} mt-3`}>{error}</p>}
      {loadError && <p className={`${errorBox} mt-3`}>{loadError}</p>}

      {proofs.length > 0 && (
        <div className="mt-4 grid grid-cols-3 gap-2">
          {proofs.map((p) => {
            const mine = p.uploadedBy?._id === myUserId;
            return (
              <div key={p._id} className="overflow-hidden rounded-lg border border-line bg-raised">
                <a href={proofFileSrc(p)} target="_blank" rel="noreferrer" className="block aspect-square bg-black">
                  {p.mimeType?.startsWith("image/") ? (
                    // Served by the backend with the login cookie, so a plain <img> is used instead of next/image
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={proofFileSrc(p)} alt={p.caption ?? PROOF_TYPE_LABELS[p.type]} loading="lazy" className="h-full w-full object-cover" />
                  ) : (
                    <span className="flex h-full items-center justify-center text-2xl">{p.mimeType?.startsWith("video/") ? "🎥" : "📄"}</span>
                  )}
                </a>
                <div className="space-y-1 p-1.5">
                  <p className="truncate text-[10px] text-muted">{PROOF_TYPE_LABELS[p.type]}</p>
                  <ProofBadge status={p.status} />
                  {p.status === "Rejected" && p.rejectReason && <p className="line-clamp-2 text-[10px] text-red-400">{p.rejectReason}</p>}
                  {mine && p.status === "Pending" && canUpload && (
                    <button type="button" onClick={() => setDeleting(p)} className="block text-[10px] font-semibold text-red-400">
                      Delete
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={!!deleting}
        title="Delete this proof?"
        message="It will be removed for everyone. You can upload another one."
        confirmLabel="Delete"
        onClose={() => setDeleting(null)}
        onConfirm={remove}
      />
    </section>
  );
}

// ---------- people: POC and crew ----------

const phoneHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;
const whatsappHref = (phone: string) => `https://wa.me/${phone.replace(/\D/g, "").replace(/^(\d{10})$/, "91$1")}`;

export function PeoplePanel({ poc, crew }: { poc: FieldEventDetail["event"]["poc"]; crew: FieldCrewMember[] }) {
  if (!poc && crew.length === 0) return null;
  return (
    <section className={panel}>
      <h2 className={panelTitle}>People</h2>
      {poc && (
        <div className="mb-3 flex items-center justify-between gap-3 rounded-lg bg-raised px-3 py-2.5">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{poc.name}</p>
            <p className="truncate text-xs text-muted">Campus POC{poc.designation ? ` • ${poc.designation}` : ""}</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <a href={phoneHref(poc.phoneNumber)} className="rounded-md border border-line px-2.5 py-1.5 text-xs font-semibold">
              Call
            </a>
            <a
              href={whatsappHref(poc.whatsappNumber ?? poc.phoneNumber)}
              target="_blank"
              rel="noreferrer"
              className="rounded-md border border-emerald-800 px-2.5 py-1.5 text-xs font-semibold text-emerald-400"
            >
              WhatsApp
            </a>
          </div>
        </div>
      )}
      {crew.length > 0 && (
        <ul className="divide-y divide-line/60">
          {crew.map((c, i) => (
            <li key={`${c.name}-${i}`} className="flex items-center justify-between gap-3 py-2 text-sm">
              <div className="min-w-0">
                <p className="truncate font-medium">{c.name}</p>
                <p className="text-xs text-muted">{c.role ? CREW_ROLE_LABELS[c.role] : "Crew"}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <AssignmentBadge status={c.status} />
                {c.phoneNumber && (
                  <a href={phoneHref(c.phoneNumber)} className="rounded-md border border-line px-2 py-1 text-xs font-semibold">
                    Call
                  </a>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

