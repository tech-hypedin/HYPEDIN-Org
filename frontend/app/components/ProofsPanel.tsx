"use client";

import { useRef, useState, type FormEvent } from "react";
import ReasonDialog from "./ReasonDialog";
import { ProofBadge } from "./Badges";
import { cardClass, errorBox, inputClass, primaryButton, smallButton } from "./ui";
import { api, getErrorMessage, withQuery } from "../lib/api";
import { useFetch } from "../lib/useFetch";
import { formatDateTime } from "../lib/format";
import {
  PROOF_ACCEPT,
  PROOF_STATUS,
  PROOF_TYPES,
  PROOF_TYPE_LABELS,
  proofFileSrc,
  type CampaignEvent,
  type Pagination,
  type Proof,
  type ProofSummary,
  type ProofType,
} from "../lib/types";

// Office staff can add proofs while the event runs and until it's verified
const UPLOAD_OPEN = ["Live", "ProofDue", "Completed"];

function Thumb({ proof }: { proof: Proof }) {
  const src = proofFileSrc(proof);
  const box = "flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg bg-raised-2";

  if (proof.mimeType.startsWith("image/") && proof.mimeType !== "image/heic") {
    return (
      <a href={src} target="_blank" rel="noreferrer" className={box}>
        {/* Served by the backend with the login cookie, so a plain <img> is used instead of next/image */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={proof.caption ?? proof.fileName} loading="lazy" className="h-full w-full object-cover" />
      </a>
    );
  }
  if (proof.mimeType.startsWith("video/")) {
    return (
      <div className={box}>
        <video src={src} controls preload="metadata" className="h-full w-full object-cover" />
      </div>
    );
  }
  return (
    <a href={src} target="_blank" rel="noreferrer" className={`${box} flex-col gap-1 text-sm text-muted hover:text-text`}>
      <span className="text-2xl">📄</span>
      <span className="px-2 text-center text-xs">{proof.fileName}</span>
    </a>
  );
}

function UploadForm({ eventId, onUploaded }: { eventId: string; onUploaded: () => void }) {
  const [type, setType] = useState<ProofType>("CrowdPhoto");
  const [caption, setCaption] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!file) {
      setError("Pick a file first.");
      return;
    }
    const form = new FormData();
    form.append("event", eventId);
    form.append("type", type);
    if (caption.trim()) form.append("caption", caption.trim());
    form.append("file", file); // last, so the text fields arrive first

    setBusy(true);
    setError("");
    try {
      await api.post("/proofs", form);
      setCaption("");
      setFile(null);
      if (fileInput.current) fileInput.current.value = "";
      onUploaded();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mb-4 rounded-lg border border-line p-4">
      <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">Upload a Proof</p>
      <div className="grid gap-3 md:grid-cols-[10rem_1fr_1fr_auto]">
        <select className={inputClass} value={type} onChange={(e) => setType(e.target.value as ProofType)} aria-label="Proof type">
          {PROOF_TYPES.map((t) => (
            <option key={t} value={t}>
              {PROOF_TYPE_LABELS[t]}
            </option>
          ))}
        </select>
        <input
          ref={fileInput}
          type="file"
          accept={PROOF_ACCEPT[type]}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className={`${inputClass} py-2 file:mr-3 file:rounded file:border-0 file:bg-raised-2 file:px-2 file:py-1 file:text-xs file:text-text`}
          aria-label="File"
        />
        <input className={inputClass} placeholder="Caption (optional)" maxLength={300} value={caption} onChange={(e) => setCaption(e.target.value)} />
        <button type="submit" className={primaryButton} disabled={busy}>
          {busy ? "Uploading..." : "Upload"}
        </button>
      </div>
      <p className="mt-2 text-xs text-zinc-500">Photos and documents up to 10 MB, videos up to 100 MB.</p>
      {error && <p className={`${errorBox} mt-3`}>{error}</p>}
    </form>
  );
}

export default function ProofsPanel({ event, onSummaryChange }: { event: CampaignEvent; onSummaryChange?: () => void }) {
  const [status, setStatus] = useState("");
  const [type, setType] = useState("");
  const [page, setPage] = useState(1);

  const summary = useFetch<{ summary: ProofSummary }>(withQuery("/proofs/summary", { event: event._id }));
  const list = useFetch<{ proofs: Proof[]; pagination: Pagination }>(
    withQuery("/proofs", { event: event._id, status, type, page, limit: 24 })
  );
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [rejecting, setRejecting] = useState<Proof | null>(null);

  const locked = event.status === "Verified";
  const canUpload = UPLOAD_OPEN.includes(event.status);

  const reload = () => {
    summary.reload();
    list.reload();
    onSummaryChange?.();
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

  const s = summary.data?.summary;
  const proofs = list.data?.proofs ?? [];
  const pagination = list.data?.pagination;

  return (
    <section className={`${cardClass} mt-4 p-5`}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-bold">Proofs</h2>
          {s && (
            <p className={`text-xs ${s.allRequirementsMet ? "text-emerald-400" : "text-amber-400"}`}>
              {s.allRequirementsMet ? "Minimum proofs are in." : `Still needed: ${s.missing.join(", ")}`}
              {s.pendingReview > 0 && <span className="text-muted"> • {s.pendingReview} waiting for review</span>}
            </p>
          )}
        </div>
        <div className="flex gap-2">
          <select value={type} onChange={(e) => { setType(e.target.value); setPage(1); }} className={`${inputClass} w-40 py-1.5`} aria-label="Type">
            <option value="">All types</option>
            {PROOF_TYPES.map((t) => (
              <option key={t} value={t}>
                {PROOF_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
          <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className={`${inputClass} w-36 py-1.5`} aria-label="Status">
            <option value="">Any status</option>
            {PROOF_STATUS.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </div>
      </div>

      {s && (
        <div className="mb-4 flex flex-wrap gap-2">
          {s.types
            .filter((t) => t.required > 0 || t.count > 0)
            .map((t) => (
              <span
                key={t.type}
                className={`tabular rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                  t.met ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400" : "border-amber-500/30 bg-amber-500/10 text-amber-400"
                }`}
              >
                {PROOF_TYPE_LABELS[t.type]}: {t.count}
                {t.required > 0 && `/${t.required}`}
              </span>
            ))}
        </div>
      )}

      {canUpload && <UploadForm eventId={event._id} onUploaded={reload} />}
      {(error || list.error) && <p className={`${errorBox} mb-3`}>{error || list.error}</p>}

      {list.data && proofs.length === 0 && (
        <p className="rounded-lg border border-dashed border-line p-6 text-center text-sm text-muted">
          No proofs yet. The field team uploads them from the Field portal once the event is live.
        </p>
      )}

      <div className={`grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 ${list.loading ? "opacity-60" : ""}`}>
        {proofs.map((p) => {
          const busy = busyId === p._id;
          return (
            <div key={p._id} className="rounded-lg border border-line p-2">
              <Thumb proof={p} />
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold">{PROOF_TYPE_LABELS[p.type]}</span>
                <ProofBadge status={p.status} />
              </div>
              {p.caption && <p className="mt-1 line-clamp-2 text-xs text-muted">{p.caption}</p>}
              <p className="mt-1 text-[11px] text-zinc-500">
                {p.uploadedBy?.name ?? "—"} • {formatDateTime(p.capturedAt ?? p.createdAt)}
              </p>
              {p.status === "Rejected" && p.rejectReason && <p className="mt-1 text-[11px] text-red-400">{p.rejectReason}</p>}
              {p.driveLink && (
                <a href={p.driveLink} target="_blank" rel="noreferrer" className="mt-1 inline-block text-[11px] font-semibold text-muted hover:text-text">
                  Open in Google Drive ↗
                </a>
              )}

              {!locked && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {p.status !== "Approved" && (
                    <button type="button" className={`${smallButton} border-emerald-800 text-emerald-400`} disabled={busy} onClick={() => run(p._id, () => api.patch(`/proofs/${p._id}/review`, { status: "Approved" }))}>
                      Approve
                    </button>
                  )}
                  {p.status !== "Rejected" && (
                    <button type="button" className={`${smallButton} border-red-900 text-red-400`} disabled={busy} onClick={() => setRejecting(p)}>
                      Reject
                    </button>
                  )}
                  {p.status !== "Pending" && (
                    <button type="button" className={smallButton} disabled={busy} onClick={() => run(p._id, () => api.patch(`/proofs/${p._id}/review`, { status: "Pending" }))}>
                      Undo
                    </button>
                  )}
                  <button type="button" className={`${smallButton} text-muted`} disabled={busy} onClick={() => run(p._id, () => api.delete(`/proofs/${p._id}`))}>
                    Delete
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {pagination && pagination.totalPages > 1 && (
        <div className="mt-4 flex items-center justify-center gap-3 text-sm">
          <button type="button" className={smallButton} disabled={page <= 1} onClick={() => setPage(page - 1)}>
            ← Newer
          </button>
          <span className="tabular text-muted">
            Page {pagination.page} of {pagination.totalPages}
          </span>
          <button type="button" className={smallButton} disabled={page >= pagination.totalPages} onClick={() => setPage(page + 1)}>
            Older →
          </button>
        </div>
      )}

      <ReasonDialog
        open={!!rejecting}
        title="Reject proof"
        placeholder="e.g. Blurry, brand not visible"
        confirmLabel="Reject"
        onClose={() => setRejecting(null)}
        onConfirm={async (reason) => {
          if (!rejecting) return;
          await api.patch(`/proofs/${rejecting._id}/review`, { status: "Rejected", reason });
          reload();
        }}
      />
    </section>
  );
}
