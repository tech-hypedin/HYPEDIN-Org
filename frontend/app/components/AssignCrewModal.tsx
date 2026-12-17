"use client";

import { useState } from "react";
import Modal from "./Modal";
import Field from "./Field";
import { Tag } from "./Badges";
import { errorBox, inputClass, smallButton, successBox } from "./ui";
import { api, getErrorMessage, withQuery } from "../lib/api";
import { useFetch } from "../lib/useFetch";
import { formatINR } from "../lib/format";
import {
  CREW_ROLES,
  CREW_ROLE_LABELS,
  VENDOR_SERVICES,
  VENDOR_SERVICE_LABELS,
  type AvailableVendor,
  type AvailableVolunteer,
  type CampaignEvent,
  type CrewRole,
  type CrewSlotSummary,
  type VendorService,
} from "../lib/types";

type Tab = "Volunteer" | "Vendor";

interface Props {
  open: boolean;
  event: CampaignEvent;
  slots: CrewSlotSummary[]; // to suggest the first role that still needs people
  onClose: () => void;
  onAssigned: () => void;
}

function AssignCrew({ event, slots, onAssigned }: Omit<Props, "open" | "onClose">) {
  const firstOpenRole = slots.find((slot) => slot.confirmed + slot.invited < slot.required)?.role ?? "EventLead";

  const [tab, setTab] = useState<Tab>("Volunteer");
  const [role, setRole] = useState<CrewRole>(firstOpenRole);
  const [service, setService] = useState<VendorService>("Fabrication");
  const [sameCity, setSameCity] = useState(true);
  const [rates, setRates] = useState<Record<string, string>>({}); // rate typed per person, if changed
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const city = sameCity ? event.campus.city : undefined;
  const volunteers = useFetch<{ volunteers: AvailableVolunteer[] }>(
    tab === "Volunteer" ? withQuery("/volunteers/available", { role, event: event._id, city }) : null
  );
  const vendors = useFetch<{ vendors: AvailableVendor[] }>(
    tab === "Vendor" ? withQuery("/vendors/available", { service, event: event._id, city }) : null
  );

  const invite = async (id: string, name: string, defaultRate?: number) => {
    setBusyId(id);
    setError("");
    setNotice("");
    try {
      const typed = rates[id]?.trim();
      const body: Record<string, unknown> =
        tab === "Volunteer" ? { event: event._id, volunteer: id, role } : { event: event._id, vendor: id, service };
      if (typed) body.rate = Number(typed);
      else if (defaultRate === undefined) {
        setError(`${name} has no usual rate. Type a rate first.`);
        return;
      }

      const res = await api.post<{ message: string; warning?: string }>("/assignments", body);
      setNotice(`${name}: ${res.data.message}${res.data.warning ? `. ${res.data.warning}` : ""}`);
      onAssigned();
      if (tab === "Volunteer") volunteers.reload();
      else vendors.reload();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusyId("");
    }
  };

  const rateInput = (id: string, defaultRate?: number) => (
    <input
      type="number"
      min={0}
      className={`${inputClass} tabular w-28 py-1.5`}
      placeholder={defaultRate !== undefined ? String(defaultRate) : "Rate ₹"}
      value={rates[id] ?? ""}
      onChange={(e) => setRates((prev) => ({ ...prev, [id]: e.target.value }))}
      aria-label="Rate"
    />
  );

  const loading = tab === "Volunteer" ? volunteers.loading : vendors.loading;
  const loadError = tab === "Volunteer" ? volunteers.error : vendors.error;

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        {(["Volunteer", "Vendor"] as Tab[]).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`rounded-md border px-3 py-1.5 text-xs font-semibold transition ${
              tab === t ? "border-brand bg-brand/15 text-brand-bright" : "border-line text-muted hover:text-text"
            }`}
          >
            {t === "Volunteer" ? "Crew (Volunteers)" : "Vendors"}
          </button>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {tab === "Volunteer" ? (
          <Field label="Role" htmlFor="ac-role">
            <select id="ac-role" className={inputClass} value={role} onChange={(e) => setRole(e.target.value as CrewRole)}>
              {CREW_ROLES.map((r) => {
                const slot = slots.find((s) => s.role === r);
                return (
                  <option key={r} value={r}>
                    {CREW_ROLE_LABELS[r]}
                    {slot ? ` (${slot.confirmed}/${slot.required} confirmed)` : ""}
                  </option>
                );
              })}
            </select>
          </Field>
        ) : (
          <Field label="Service" htmlFor="ac-service">
            <select id="ac-service" className={inputClass} value={service} onChange={(e) => setService(e.target.value as VendorService)}>
              {VENDOR_SERVICES.map((s) => (
                <option key={s} value={s}>
                  {VENDOR_SERVICE_LABELS[s]}
                </option>
              ))}
            </select>
          </Field>
        )}
        <label className="flex items-center gap-2 self-end pb-2.5 text-sm text-muted">
          <input type="checkbox" checked={sameCity} onChange={(e) => setSameCity(e.target.checked)} className="h-4 w-4 accent-brand" />
          Only {event.campus.city}
        </label>
      </div>

      <p className="text-xs text-muted">
        {tab === "Volunteer"
          ? "Shows active volunteers tagged for this role who aren't booked anywhere else that day."
          : "Shows active, KYC-verified vendors for this service who aren't already on this event."}{" "}
        Leave the rate empty to use their usual rate.
      </p>

      {notice && <p className={successBox}>{notice}</p>}
      {error && <p className={errorBox}>{error}</p>}
      {loadError && <p className={errorBox}>{loadError}</p>}

      <div className="max-h-[50vh] space-y-2 overflow-y-auto">
        {loading && <p className="text-sm text-muted">Loading...</p>}

        {tab === "Volunteer" &&
          volunteers.data?.volunteers.map((v) => (
            <div key={v._id} className="flex flex-wrap items-center gap-3 rounded-lg bg-raised px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{v.name}</p>
                <p className="tabular text-xs text-muted">
                  {v.city} • ★ {v.ratingAverage.toFixed(1)} • {v.eventsCompleted} events
                  {v.noShowCount > 0 && <span className="text-amber-400"> • {v.noShowCount} no-shows</span>}
                  {v.defaultDayRate !== undefined && ` • ${formatINR(v.defaultDayRate)}/day`}
                </p>
              </div>
              {rateInput(v._id, v.defaultDayRate)}
              <button type="button" className={smallButton} disabled={busyId !== ""} onClick={() => invite(v._id, v.name, v.defaultDayRate)}>
                {busyId === v._id ? "Inviting..." : "Invite"}
              </button>
            </div>
          ))}

        {tab === "Vendor" &&
          vendors.data?.vendors.map((v) => (
            <div key={v._id} className="flex flex-wrap items-center gap-3 rounded-lg bg-raised px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{v.name}</p>
                <p className="tabular text-xs text-muted">
                  {v.city} • ★ {v.ratingAverage.toFixed(1)} • {v.eventsCompleted} events
                  {v.dayRate !== undefined && ` • ${formatINR(v.dayRate)}/day`}
                </p>
              </div>
              {rateInput(v._id, v.dayRate)}
              <button type="button" className={smallButton} disabled={busyId !== ""} onClick={() => invite(v._id, v.name, v.dayRate)}>
                {busyId === v._id ? "Booking..." : "Book"}
              </button>
            </div>
          ))}

        {!loading &&
          ((tab === "Volunteer" && volunteers.data?.volunteers.length === 0) || (tab === "Vendor" && vendors.data?.vendors.length === 0)) && (
            <p className="rounded-lg border border-dashed border-line p-6 text-center text-sm text-muted">
              Nobody available{sameCity ? ` in ${event.campus.city}` : ""}. {sameCity && <Tag>Try unticking the city filter</Tag>}
            </p>
          )}
      </div>
    </div>
  );
}

export default function AssignCrewModal({ open, event, slots, onClose, onAssigned }: Props) {
  return (
    <Modal open={open} onClose={onClose} eyebrow={`${event.code} • ${event.campus.name}`} title="Assign Crew" width="max-w-2xl">
      <AssignCrew key={open ? "open" : "closed"} event={event} slots={slots} onAssigned={onAssigned} />
    </Modal>
  );
}
