"use client";

import { useState, type FormEvent } from "react";
import Modal from "./Modal";
import Field from "./Field";
import CampusPicker from "./CampusPicker";
import { errorBox, inputClass, primaryButton, secondaryButton } from "./ui";
import { api, getErrorMessage, withQuery } from "../lib/api";
import { useFetch } from "../lib/useFetch";
import { formatDate, toDateInput } from "../lib/format";
import {
  METRIC_TYPES,
  NOC_STATUS,
  NOC_STATUS_LABELS,
  type Campaign,
  type CampaignEvent,
  type MetricType,
  type NocStatus,
  type Pagination,
  type Poc,
} from "../lib/types";

interface Props {
  open: boolean;
  event?: CampaignEvent | null; // given = edit, missing = add
  campaign?: Campaign | null; // add from a campaign page: the campaign is fixed
  onClose: () => void;
  onSaved: (event: CampaignEvent) => void;
}

// Campus, date, venue and times can only change before the event starts
const DETAILS_EDITABLE = ["Scheduled", "Cancelled"];

function EventForm({ event, campaign, onClose, onSaved }: Omit<Props, "open">) {
  const editing = !!event;
  const detailsLocked = editing && !DETAILS_EDITABLE.includes(event.status);

  const [campaignId, setCampaignId] = useState(event?.campaign._id ?? campaign?._id ?? "");
  const [campusId, setCampusId] = useState(event?.campus._id ?? "");
  const [date, setDate] = useState(event ? toDateInput(event.date) : "");
  const [venue, setVenue] = useState(event?.venue ?? "");
  const [reportTime, setReportTime] = useState(event?.reportTime ?? "09:00");
  const [endTime, setEndTime] = useState(event?.endTime ?? "");
  const [pocId, setPocId] = useState(event?.poc?._id ?? "");
  const [nocStatus, setNocStatus] = useState<NocStatus>("Pending");
  const [metricType, setMetricType] = useState<MetricType>(event?.metricType ?? "Samples");
  const [metricTarget, setMetricTarget] = useState(event?.metricTarget !== undefined ? String(event.metricTarget) : "");
  const [notes, setNotes] = useState(event?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Campaign picker only when adding from the Events page
  const pickCampaign = !editing && !campaign;
  const campaigns = useFetch<{ campaigns: Campaign[] }>(pickCampaign ? "/campaigns?limit=100" : null);
  const openCampaigns = (campaigns.data?.campaigns ?? []).filter((c) => c.status !== "Completed");
  const selectedCampaign = campaign ?? openCampaigns.find((c) => c._id === campaignId) ?? null;

  // POCs of the chosen campus
  const pocs = useFetch<{ pocs: Poc[]; pagination: Pagination }>(
    campusId ? withQuery("/pocs", { campus: campusId, limit: 50 }) : null
  );

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");

    if (!detailsLocked) {
      if (!campaignId || !campusId || !date || !venue.trim()) {
        setError("Campaign, campus, date and venue are required.");
        return;
      }
      if (endTime && endTime <= reportTime) {
        setError("End time must be after the report time.");
        return;
      }
    }

    const clear = editing ? null : undefined;
    const body: Record<string, unknown> = {
      poc: pocId || clear,
      metricType,
      metricTarget: metricTarget.trim() ? Number(metricTarget) : clear,
      notes: notes.trim() || clear,
    };
    if (!detailsLocked) {
      Object.assign(body, { campus: campusId, date, venue, reportTime, endTime: endTime || clear });
    }
    if (!editing) Object.assign(body, { campaign: campaignId, nocStatus });

    setBusy(true);
    try {
      const res = editing
        ? await api.patch<{ event: CampaignEvent }>(`/events/${event._id}`, body)
        : await api.post<{ event: CampaignEvent }>("/events", body);
      onSaved(res.data.event);
      onClose();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      {pickCampaign && (
        <Field label="Campaign" htmlFor="ev-campaign">
          <select id="ev-campaign" className={inputClass} value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
            <option value="">{campaigns.loading ? "Loading..." : "Select a campaign"}</option>
            {openCampaigns.map((c) => (
              <option key={c._id} value={c._id}>
                {c.name} ({c.code})
              </option>
            ))}
          </select>
        </Field>
      )}

      {detailsLocked && (
        <p className="rounded-lg border border-amber-900/60 bg-amber-950/30 px-3 py-2 text-xs text-amber-300">
          This event has started, so campus, date, venue and times are locked.
        </p>
      )}

      {!detailsLocked && (
        <>
          <Field label="Campus" htmlFor="ev-campus">
            <CampusPicker
              id="ev-campus"
              value={campusId}
              initial={event?.campus ?? null}
              onChange={(id) => {
                setCampusId(id);
                setPocId("");
              }}
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-3">
            <Field
              label="Date"
              htmlFor="ev-date"
              hint={selectedCampaign?.startDate ? `${formatDate(selectedCampaign.startDate)} – ${formatDate(selectedCampaign.endDate)}` : undefined}
            >
              <input
                id="ev-date"
                type="date"
                className={inputClass}
                value={date}
                min={selectedCampaign?.startDate ? toDateInput(selectedCampaign.startDate) : undefined}
                max={selectedCampaign?.endDate ? toDateInput(selectedCampaign.endDate) : undefined}
                onChange={(e) => setDate(e.target.value)}
              />
            </Field>
            <Field label="Crew Report Time" htmlFor="ev-report">
              <input id="ev-report" type="time" className={inputClass} value={reportTime} onChange={(e) => setReportTime(e.target.value)} />
            </Field>
            <Field label="End Time" htmlFor="ev-end">
              <input id="ev-end" type="time" className={inputClass} value={endTime} onChange={(e) => setEndTime(e.target.value)} />
            </Field>
          </div>

          <Field label="Venue on Campus" htmlFor="ev-venue">
            <input id="ev-venue" className={inputClass} placeholder="Main Convocation Lawns" value={venue} onChange={(e) => setVenue(e.target.value)} />
          </Field>
        </>
      )}

      <Field label="Campus POC" htmlFor="ev-poc" hint={campusId ? undefined : "Pick a campus first"}>
        <select id="ev-poc" className={inputClass} value={pocId} disabled={!campusId} onChange={(e) => setPocId(e.target.value)}>
          <option value="">{pocs.loading ? "Loading..." : "No POC"}</option>
          {(pocs.data?.pocs ?? [])
            .filter((p) => p.isActive)
            .map((p) => (
              <option key={p._id} value={p._id}>
                {p.name} — {p.designation}
              </option>
            ))}
        </select>
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="What to Count" htmlFor="ev-metric">
          <select id="ev-metric" className={inputClass} value={metricType} onChange={(e) => setMetricType(e.target.value as MetricType)}>
            {METRIC_TYPES.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Target" htmlFor="ev-target">
          <input id="ev-target" type="number" min={0} className={`${inputClass} tabular`} placeholder="2000" value={metricTarget} onChange={(e) => setMetricTarget(e.target.value)} />
        </Field>
      </div>

      {!editing && (
        <Field label="Campus NOC" htmlFor="ev-noc" hint="The event can't go live while the NOC is Pending or Rejected">
          <select id="ev-noc" className={inputClass} value={nocStatus} onChange={(e) => setNocStatus(e.target.value as NocStatus)}>
            {NOC_STATUS.filter((s) => s !== "Rejected").map((s) => (
              <option key={s} value={s}>
                {NOC_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </Field>
      )}

      <Field label="Notes" htmlFor="ev-notes">
        <textarea id="ev-notes" rows={2} className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>

      {error && <p className={errorBox}>{error}</p>}

      <div className="flex justify-end gap-3 pt-2">
        <button type="button" onClick={onClose} className={secondaryButton}>
          Cancel
        </button>
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? "Saving..." : editing ? "Save Changes" : "Add Event"}
        </button>
      </div>
    </form>
  );
}

export default function EventFormModal({ open, event, campaign, onClose, onSaved }: Props) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      eyebrow={event ? `EDIT ${event.code}` : campaign ? campaign.name.toUpperCase() : "NEW EVENT"}
      title={event ? event.campus.name : "Add Campus Event"}
      width="max-w-2xl"
    >
      <EventForm key={event?._id ?? "new"} event={event ?? null} campaign={campaign ?? null} onClose={onClose} onSaved={onSaved} />
    </Modal>
  );
}
