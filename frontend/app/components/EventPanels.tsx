"use client";

// Panels on the event detail page. Each one saves through the Event APIs and then calls onChanged()
// so the page reloads the event.

import { useState, type FormEvent } from "react";
import Field from "./Field";
import { NocBadge } from "./Badges";
import { cardClass, errorBox, inputClass, smallButton } from "./ui";
import { api, getErrorMessage } from "../lib/api";
import { formatDateTime, refName } from "../lib/format";
import {
  KIT_STATUS,
  KIT_STATUS_LABELS,
  NOC_STATUS,
  NOC_STATUS_LABELS,
  type CampaignEvent,
  type KitStatus,
  type NocStatus,
} from "../lib/types";

const DETAILS_EDITABLE = ["Scheduled", "Cancelled"];
const COUNTER_OPEN = ["Live", "ProofDue"];

// Runs an API call with a busy flag and an error message
function useAction(onChanged: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async (call: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError("");
    try {
      await call();
      onChanged();
      return true;
    } catch (err) {
      setError(getErrorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  return { busy, error, run };
}

// ---------- NOC ----------

export function NocPanel({ event, onChanged }: { event: CampaignEvent; onChanged: () => void }) {
  const [status, setStatus] = useState<NocStatus>(event.nocStatus);
  const [note, setNote] = useState(event.nocNote ?? "");
  const { busy, error, run } = useAction(onChanged);
  const editable = DETAILS_EDITABLE.includes(event.status);

  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void run(() => api.patch(`/events/${event._id}/noc`, { nocStatus: status, note: note.trim() || null }));
  };

  return (
    <section className={`${cardClass} p-5`}>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-bold">Campus NOC</h2>
        <NocBadge status={event.nocStatus} />
      </div>

      {editable ? (
        <form onSubmit={save} className="space-y-3">
          <select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value as NocStatus)} aria-label="NOC status">
            {NOC_STATUS.map((s) => (
              <option key={s} value={s}>
                {NOC_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
          <textarea
            rows={2}
            className={inputClass}
            placeholder={status === "Rejected" ? "Why was it rejected? (required)" : "Note (optional), e.g. letter ref no."}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <button type="submit" className={smallButton} disabled={busy}>
            {busy ? "Saving..." : "Save NOC"}
          </button>
        </form>
      ) : (
        <p className="text-sm text-muted">{event.nocNote ?? "Locked once the event has started."}</p>
      )}
      {error && <p className={`${errorBox} mt-3`}>{error}</p>}
    </section>
  );
}

// ---------- live counter ----------

export function CounterPanel({ event, onChanged }: { event: CampaignEvent; onChanged: () => void }) {
  const [metricInput, setMetricInput] = useState("");
  const [footfallInput, setFootfallInput] = useState("");
  const { busy, error, run } = useAction(onChanged);
  const open = COUNTER_OPEN.includes(event.status);
  const percent = event.metricPercent ?? 0;

  const bump = (field: "metricCount" | "footfall", by: number) =>
    run(() => api.patch(`/events/${event._id}/metrics`, { [field]: by, increment: true }));

  const setExact = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const body: Record<string, number> = {};
    if (metricInput.trim()) body.metricCount = Number(metricInput);
    if (footfallInput.trim()) body.footfall = Number(footfallInput);
    if (Object.keys(body).length === 0) return;
    const ok = await run(() => api.patch(`/events/${event._id}/metrics`, body));
    if (ok) {
      setMetricInput("");
      setFootfallInput("");
    }
  };

  return (
    <section className={`${cardClass} p-5`}>
      <h2 className="mb-3 font-bold">Live {event.metricType} Count</h2>
      <p className="tabular text-3xl font-bold">
        {event.metricCount.toLocaleString("en-IN")}
        {event.metricTarget ? <span className="text-base font-normal text-muted"> / {event.metricTarget.toLocaleString("en-IN")}</span> : null}
      </p>
      {event.metricTarget ? (
        <>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-raised">
            <div className="h-full rounded-full bg-brand-bright transition-all" style={{ width: `${percent}%` }} />
          </div>
          <p className="tabular mt-1 text-xs text-muted">{percent}% of target</p>
        </>
      ) : null}
      <p className="tabular mt-3 text-sm text-muted">Footfall: {event.footfall.toLocaleString("en-IN")}</p>

      {open ? (
        <>
          <div className="mt-4 flex flex-wrap gap-2">
            {[1, 10, 50].map((n) => (
              <button key={n} type="button" className={smallButton} disabled={busy} onClick={() => bump("metricCount", n)}>
                +{n}
              </button>
            ))}
            <button type="button" className={smallButton} disabled={busy || event.metricCount === 0} onClick={() => bump("metricCount", -1)}>
              −1
            </button>
            <button type="button" className={smallButton} disabled={busy} onClick={() => bump("footfall", 50)}>
              +50 footfall
            </button>
          </div>
          <form onSubmit={setExact} className="mt-3 flex gap-2">
            <input type="number" min={0} className={`${inputClass} tabular py-1.5`} placeholder={`Set ${event.metricType.toLowerCase()}`} value={metricInput} onChange={(e) => setMetricInput(e.target.value)} />
            <input type="number" min={0} className={`${inputClass} tabular py-1.5`} placeholder="Set footfall" value={footfallInput} onChange={(e) => setFootfallInput(e.target.value)} />
            <button type="submit" className={smallButton} disabled={busy}>
              Set
            </button>
          </form>
        </>
      ) : (
        <p className="mt-3 text-xs text-muted">Counts can be updated while the event is Live or Proof Due.</p>
      )}
      {error && <p className={`${errorBox} mt-3`}>{error}</p>}
    </section>
  );
}

// ---------- checklist ----------

export function ChecklistPanel({ event, onChanged }: { event: CampaignEvent; onChanged: () => void }) {
  const [label, setLabel] = useState("");
  const { busy, error, run } = useAction(onChanged);
  const base = `/events/${event._id}/checklist`;
  const locked = event.status === "Verified";

  const add = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!label.trim()) return;
    if (await run(() => api.post(base, { label }))) setLabel("");
  };

  return (
    <section className={`${cardClass} p-5`}>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-bold">On-Ground Checklist</h2>
        <span className="tabular text-xs font-semibold text-brand-bright">
          {event.checklistDone}/{event.checklist.length} DONE
        </span>
      </div>

      <ul className="space-y-2">
        {event.checklist.map((item) => (
          <li key={item._id} className="flex items-center gap-3 rounded-lg bg-raised px-3 py-2 text-sm">
            <input
              type="checkbox"
              checked={item.done}
              disabled={busy || locked}
              onChange={() => run(() => api.patch(`${base}/${item._id}`, { done: !item.done }))}
              className="h-4 w-4 accent-brand"
              aria-label={item.label}
            />
            <span className="flex-1">
              <span className={item.done ? "text-muted line-through" : ""}>{item.label}</span>
              {item.done && item.doneAt && (
                <span className="block text-[11px] text-zinc-500">
                  {refName(item.doneBy)} • {formatDateTime(item.doneAt)}
                </span>
              )}
            </span>
            {!locked && (
              <button type="button" className="text-xs text-muted hover:text-red-400" disabled={busy} onClick={() => run(() => api.delete(`${base}/${item._id}`))} aria-label={`Remove ${item.label}`}>
                ✕
              </button>
            )}
          </li>
        ))}
      </ul>

      {!locked && (
        <form onSubmit={add} className="mt-3 flex gap-2">
          <input className={`${inputClass} py-1.5`} placeholder="Add an item, e.g. Power backup tested" value={label} onChange={(e) => setLabel(e.target.value)} />
          <button type="submit" className={smallButton} disabled={busy || !label.trim()}>
            Add
          </button>
        </form>
      )}
      {error && <p className={`${errorBox} mt-3`}>{error}</p>}
    </section>
  );
}

// ---------- kit ----------

export function KitPanel({ event, onChanged }: { event: CampaignEvent; onChanged: () => void }) {
  const [item, setItem] = useState("");
  const [quantity, setQuantity] = useState("1");
  const { busy, error, run } = useAction(onChanged);
  const base = `/events/${event._id}/inventory`;

  const add = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!item.trim()) return;
    if (await run(() => api.post(base, { item, quantity: Number(quantity) || 1 }))) {
      setItem("");
      setQuantity("1");
    }
  };

  return (
    <section className={`${cardClass} p-5`}>
      <h2 className="mb-3 font-bold">Event Kit</h2>

      {event.inventory.length === 0 && <p className="text-sm text-muted">No kit items yet.</p>}
      <ul className="space-y-2">
        {event.inventory.map((kit) => (
          <li key={kit._id} className="flex items-center gap-2 rounded-lg bg-raised px-3 py-2 text-sm">
            <span className="flex-1">
              {kit.item} <span className="tabular text-muted">× {kit.quantity}</span>
            </span>
            <select
              className={`${inputClass} w-32 py-1 text-xs`}
              value={kit.status}
              disabled={busy}
              onChange={(e) => run(() => api.patch(`${base}/${kit._id}`, { status: e.target.value as KitStatus }))}
              aria-label={`Status of ${kit.item}`}
            >
              {KIT_STATUS.map((s) => (
                <option key={s} value={s}>
                  {KIT_STATUS_LABELS[s]}
                </option>
              ))}
            </select>
            <button type="button" className="text-xs text-muted hover:text-red-400" disabled={busy} onClick={() => run(() => api.delete(`${base}/${kit._id}`))} aria-label={`Remove ${kit.item}`}>
              ✕
            </button>
          </li>
        ))}
      </ul>

      <form onSubmit={add} className="mt-3 grid grid-cols-[1fr_5rem_auto] gap-2">
        <input className={`${inputClass} py-1.5`} placeholder="Item, e.g. 10x10 Backdrop" value={item} onChange={(e) => setItem(e.target.value)} />
        <input type="number" min={1} className={`${inputClass} tabular py-1.5`} value={quantity} onChange={(e) => setQuantity(e.target.value)} aria-label="Quantity" />
        <button type="submit" className={smallButton} disabled={busy || !item.trim()}>
          Add
        </button>
      </form>
      {error && <p className={`${errorBox} mt-3`}>{error}</p>}
    </section>
  );
}

// ---------- cancel (needs a reason) ----------

export function CancelForm({ onCancel, onClose }: { onCancel: (reason: string) => Promise<void>; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onCancel(reason);
      onClose();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm text-muted">Crew who were invited or confirmed will be released, so they can be booked elsewhere that day.</p>
      <Field label="Reason" htmlFor="cancel-reason">
        <textarea id="cancel-reason" rows={3} className={inputClass} placeholder="e.g. College postponed the fest" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      {error && <p className={errorBox}>{error}</p>}
      <div className="flex justify-end gap-3">
        <button type="button" className={smallButton} onClick={onClose}>
          Keep Event
        </button>
        <button type="submit" className={`${smallButton} border-red-900 text-red-400`} disabled={busy || !reason.trim()}>
          {busy ? "Cancelling..." : "Cancel Event"}
        </button>
      </div>
    </form>
  );
}
