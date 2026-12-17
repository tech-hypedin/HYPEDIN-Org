"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useFetch } from "../../lib/useFetch";
import { withQuery } from "../../lib/api";
import { formatDate } from "../../lib/format";
import { stateName, type Campaign, type EventStatus, type LiveEvent, type LiveOps } from "../../lib/types";
import IndiaMap, { MAP_STATES, type MapPin, type PinTone } from "../../components/IndiaMap";
import { EventStatusBadge } from "../../components/Badges";
import { PageLoader } from "../../components/Spinner";
import { ErrorState } from "../../components/States";
import { cardClass, inputClass, smallButton } from "../../components/ui";

const REFRESH_MS = 30_000;

// Today's date in India, read on the client only (the server-built page has no "today")
const todayInIndia = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const noSubscribe = () => () => undefined;
const useToday = () => useSyncExternalStore(noSubscribe, todayInIndia, () => "");

const TONE: Record<EventStatus, PinTone> = {
  Scheduled: "scheduled",
  Live: "live",
  ProofDue: "due",
  Completed: "done",
  Verified: "done",
  Cancelled: "done",
};

const FILTERS = [
  { key: "all", label: "All" },
  { key: "live", label: "Live" },
  { key: "scheduled", label: "Not started" },
  { key: "done", label: "Wrapped up" },
] as const;
type FilterKey = (typeof FILTERS)[number]["key"];

const matchesFilter = (e: LiveEvent, f: FilterKey) =>
  f === "all" || (f === "live" ? e.status === "Live" : f === "scheduled" ? e.status === "Scheduled" : e.status !== "Live" && e.status !== "Scheduled");

// Live first, then not started, then the rest; earliest report time first
const ORDER: Record<EventStatus, number> = { Live: 0, Scheduled: 1, ProofDue: 2, Completed: 3, Verified: 4, Cancelled: 5 };

const timeIST = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

const ago = (iso: string, nowIso: string) => {
  const mins = Math.max(0, Math.round((new Date(nowIso).getTime() - new Date(iso).getTime()) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  return timeIST(iso);
};

export default function LiveOperationsPage() {
  const today = useToday();
  const [picked, setPicked] = useState<string | null>(null);
  const date = picked ?? today;
  const isToday = date !== "" && date === today;

  const [campaign, setCampaign] = useState("");
  const [shade, setShade] = useState<"events" | "campuses">("events");
  const [filter, setFilter] = useState<FilterKey>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [region, setRegion] = useState(""); // "" = all India, else a state code

  const chooseRegion = (code: string) => {
    setRegion(code);
    setSelectedId(null);
  };
  const regionName = MAP_STATES.find((st) => st.code === region)?.name ?? "";

  const { data, error, loading, reload } = useFetch<LiveOps>(date ? withQuery("/live-ops", { date, campaign }) : null);
  const campaigns = useFetch<{ campaigns: Campaign[] }>("/campaigns?limit=100");

  // Refresh every 30s while looking at today, and straight away when the tab comes back
  useEffect(() => {
    if (!isToday || !auto) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") reload();
    }, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") reload();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [isToday, auto, reload]);

  const allEvents = useMemo(
    () =>
      [...(data?.events ?? [])].sort(
        (a, b) => ORDER[a.status] - ORDER[b.status] || a.reportTime.localeCompare(b.reportTime) || a.code.localeCompare(b.code)
      ),
    [data]
  );
  // Everything below follows the state dropdown
  const events = region ? allEvents.filter((e) => e.campus.state === region) : allEvents;
  const shown = events.filter((e) => matchesFilter(e, filter));
  const selected = events.find((e) => e._id === selectedId) ?? null;
  const eventIds = new Set(events.map((e) => e._id));
  const feed = (data?.feed ?? []).filter((f) => !region || eventIds.has(f.event._id));

  const eventsByState = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const e of allEvents) counts[e.campus.state] = (counts[e.campus.state] ?? 0) + 1;
    return counts;
  }, [allEvents]);

  const pins: MapPin[] = shown.map((e) => ({
    id: e._id,
    state: e.campus.state,
    ...(e.campus.location?.coordinates?.length === 2 ? { lngLat: e.campus.location.coordinates } : {}),
    tone: TONE[e.status],
    title: `${e.campus.name}, ${e.campus.city}`,
    subtitle: `${e.code} • ${e.campaign.brand} • ${e.status === "Live" ? `LIVE, ${e.crew.onGround} on ground` : e.status}`,
  }));

  const liveCount = events.filter((e) => e.status === "Live").length;
  const kpis = data
    ? [
        { label: "Live now", value: liveCount, tone: liveCount ? "text-brand-bright" : "" },
        { label: isToday ? "Events today" : "Events that day", value: events.length },
        { label: "Crew on ground", value: events.reduce((sum, e) => sum + e.crew.onGround, 0) },
        region
          ? { label: "Campuses in state", value: data.campusesByState[region] ?? 0 }
          : { label: "States active", value: data.totals.states },
      ]
    : [];

  return (
    // Large screens: the whole page fits one screen (top bar is 4rem, page padding 3rem), panels scroll inside.
    // Smaller screens: normal page that scrolls.
    <div className="flex flex-col gap-3 lg:h-[calc(100dvh-7rem)]">
      {/* Title row */}
      <div className="flex shrink-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-text">Live Operations</h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            {isToday ? (
              <>
                <span className="inline-flex items-center gap-1.5 font-semibold text-text">
                  <span className={`h-2 w-2 rounded-full ${auto ? "animate-pulse bg-brand-bright" : "bg-zinc-600"}`} />
                  {auto ? "Live" : "Paused"}
                </span>
                {data && <span>Updated {timeIST(data.serverTime)}</span>}
                <button type="button" className="underline-offset-2 hover:text-text hover:underline" onClick={() => setAuto((a) => !a)}>
                  {auto ? "Pause auto-refresh" : "Resume auto-refresh"}
                </button>
              </>
            ) : (
              date && <span>Showing {formatDate(`${date}T12:00:00Z`)} (no auto-refresh)</span>
            )}
            <button type="button" className="underline-offset-2 hover:text-text hover:underline" onClick={reload} disabled={loading}>
              {loading ? "Refreshing…" : "Refresh now"}
            </button>
            {data && data.totals.cancelled > 0 && <span>{data.totals.cancelled} cancelled (hidden)</span>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={region} onChange={(e) => chooseRegion(e.target.value)} className={`${inputClass} py-2 sm:w-52`} aria-label="State">
            <option value="">All India</option>
            {MAP_STATES.map((st) => (
              <option key={st.code} value={st.code}>
                {st.name}
              </option>
            ))}
          </select>
          <select value={campaign} onChange={(e) => setCampaign(e.target.value)} className={`${inputClass} py-2 sm:w-56`} aria-label="Campaign">
            <option value="">All campaigns</option>
            {(campaigns.data?.campaigns ?? []).map((c) => (
              <option key={c._id} value={c._id}>
                {c.name} ({c.code})
              </option>
            ))}
          </select>
          <input
            type="date"
            value={date}
            onChange={(e) => {
              setPicked(e.target.value || null);
              setSelectedId(null);
            }}
            className={`${inputClass} py-2 sm:w-44`}
            aria-label="Date"
          />
          {!isToday && today && (
            <button type="button" className={smallButton} onClick={() => setPicked(null)}>
              Today
            </button>
          )}
        </div>
      </div>

      {error && !data && <ErrorState message={error} onRetry={reload} />}
      {!data && !error && <PageLoader />}

      {data && (
        <>
          {error && <p className="shrink-0 text-xs text-red-400">Couldn&apos;t refresh: {error}. Showing the last update.</p>}

          {/* KPIs */}
          <div className="grid shrink-0 grid-cols-2 gap-3 md:grid-cols-4">
            {kpis.map((k) => (
              <div key={k.label} className={`${cardClass} flex items-baseline justify-between gap-2 px-4 py-3`}>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{k.label}</p>
                <p className={`tabular text-2xl font-bold ${k.tone ?? ""}`}>{k.value}</p>
              </div>
            ))}
          </div>

          {/* Map (left half) + panels (right half) */}
          <div className="grid gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-2">
            <section className={`${cardClass} flex flex-col p-4 lg:min-h-0`}>
              <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-3">
                <div className="flex rounded-lg border border-line p-0.5 text-xs font-semibold">
                  {(
                    [
                      ["events", isToday ? "Events today" : "Events"],
                      ["campuses", "Campus network"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setShade(key)}
                      className={`rounded-md px-3 py-1.5 transition ${shade === key ? "bg-raised-2 text-text" : "text-muted hover:text-text"}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
                  <Legend color="#ff1e1e" label="Live" />
                  <Legend color="#60a5fa" label="Not started" />
                  <Legend color="#fbbf24" label="Proofs due" />
                  <Legend color="#34d399" label="Done" />
                  <Legend color="#60a5fa" label="No GPS" hollow />
                </div>
              </div>
              <div className="lg:min-h-0 lg:flex-1">
                <IndiaMap
                  values={shade === "events" ? eventsByState : data.campusesByState}
                  valueLabel={(v) => (shade === "events" ? `${v} event${v === 1 ? "" : "s"}` : `${v} campus${v === 1 ? "" : "es"}`)}
                  pins={pins}
                  selectedId={selectedId}
                  onSelectPin={(id) => setSelectedId((cur) => (cur === id ? null : id))}
                  focusState={region || null}
                  onStateClick={chooseRegion}
                  onShowAll={() => chooseRegion("")}
                />
              </div>
            </section>

            <div className="flex flex-col gap-4 lg:min-h-0">
              {selected && <SelectedEvent event={selected} onClose={() => setSelectedId(null)} />}

              <section className={`${cardClass} flex flex-col lg:min-h-0 lg:flex-[3]`}>
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
                  <h2 className="text-sm font-bold">Events ({shown.length})</h2>
                  <div className="flex gap-1">
                    {FILTERS.map((f) => (
                      <button
                        key={f.key}
                        type="button"
                        onClick={() => setFilter(f.key)}
                        className={`rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                          filter === f.key ? "bg-raised-2 text-text" : "text-muted hover:text-text"
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>
                {shown.length === 0 ? (
                  <p className="px-4 py-8 text-center text-sm text-muted">
                    {events.length === 0
                      ? `No events${regionName ? ` in ${regionName}` : ""} ${isToday ? "today" : "on this day"}.`
                      : "Nothing matches this filter."}
                  </p>
                ) : (
                  <ul className="max-h-[420px] divide-y divide-line/60 overflow-y-auto lg:max-h-none lg:min-h-0 lg:flex-1">
                    {shown.map((e) => (
                      <li key={e._id}>
                        <button
                          type="button"
                          onClick={() => setSelectedId((cur) => (cur === e._id ? null : e._id))}
                          className={`w-full px-4 py-3 text-left transition hover:bg-raised ${selectedId === e._id ? "bg-raised-2" : ""}`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="truncate text-sm font-semibold">
                                {e.campus.name}
                                <span className="font-normal text-muted"> • {e.campus.city}</span>
                              </p>
                              <p className="truncate text-xs text-muted">
                                {e.code} • {e.campaign.brand} • reports {e.reportTime}
                              </p>
                            </div>
                            <EventStatusBadge status={e.status} />
                          </div>
                          <div className="mt-2 flex items-center gap-3 text-[11px] text-muted">
                            <span className="tabular">
                              Crew <span className="font-semibold text-text">{e.crew.onGround}</span> on ground / {e.crew.confirmed} confirmed
                            </span>
                            {e.crew.noShow > 0 && <span className="text-red-400">{e.crew.noShow} no-show</span>}
                          </div>
                          <Progress event={e} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className={`${cardClass} flex flex-col lg:min-h-0 lg:flex-[2]`}>
                <h2 className="shrink-0 border-b border-line px-4 py-3 text-sm font-bold">Crew check-ins</h2>
                {feed.length === 0 ? (
                  <p className="px-4 py-6 text-center text-sm text-muted">No one has checked in yet.</p>
                ) : (
                  <ul className="max-h-[300px] divide-y divide-line/60 overflow-y-auto lg:max-h-none lg:min-h-0 lg:flex-1">
                    {feed.map((f) => (
                      <li key={`${f.assignment}-${f.kind}`} className="flex items-start gap-3 px-4 py-2.5 text-xs">
                        <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${f.kind === "CheckIn" ? "bg-emerald-400" : "bg-zinc-500"}`} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate">
                            <span className="font-semibold text-text">{f.name}</span>
                            <span className="text-muted">
                              {" "}
                              {f.kind === "CheckIn" ? "checked in" : "checked out"}
                              {f.role ? ` (${f.role})` : ""}
                            </span>
                          </p>
                          <p className="truncate text-muted">
                            <Link href={`/events/${f.event._id}`} className="hover:text-brand-bright">
                              {f.event.code}
                            </Link>{" "}
                            • {f.campus}
                          </p>
                        </div>
                        <span className="shrink-0 text-muted">{ago(f.at, data.serverTime)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function Legend({ color, label, hollow = false }: { color: string; label: string; hollow?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="h-2.5 w-2.5 rounded-full" style={hollow ? { border: `2px solid ${color}` } : { background: color }} />
      {label}
    </span>
  );
}

function Progress({ event }: { event: LiveEvent }) {
  if (!event.metricTarget) {
    return event.metricCount > 0 ? (
      <p className="tabular mt-1 text-[11px] text-muted">
        {event.metricCount.toLocaleString("en-IN")} {event.metricType.toLowerCase()}
      </p>
    ) : null;
  }
  const pct = Math.min(100, Math.round((event.metricCount / event.metricTarget) * 100));
  return (
    <div className="mt-2">
      <div className="h-1.5 overflow-hidden rounded-full bg-raised-2">
        <div className="h-full rounded-full bg-brand-bright" style={{ width: `${pct}%` }} />
      </div>
      <p className="tabular mt-1 text-[11px] text-muted">
        {event.metricCount.toLocaleString("en-IN")} / {event.metricTarget.toLocaleString("en-IN")} {event.metricType.toLowerCase()} ({pct}%)
      </p>
    </div>
  );
}

function SelectedEvent({ event: e, onClose }: { event: LiveEvent; onClose: () => void }) {
  return (
    <section className={`${cardClass} shrink-0 border-brand/40 px-4 py-3`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 text-[11px] font-semibold uppercase tracking-wider text-brand-bright">
            {e.code}
            <EventStatusBadge status={e.status} />
          </p>
          <h2 className="truncate text-base font-bold">
            {e.campus.name}
            <span className="text-sm font-normal text-muted">
              {" "}
              • {e.campus.city}, {stateName(e.campus.state)} • Tier {e.campus.tier.replace(/\D/g, "") || e.campus.tier}
            </span>
          </h2>
          <p className="truncate text-xs text-muted">
            {e.campaign.name} • {e.venue} • report {e.reportTime}
            {e.endTime && `–${e.endTime}`}
            {e.startedAt && ` • live since ${timeIST(e.startedAt)}`}
          </p>
        </div>
        <button type="button" onClick={onClose} className="text-muted hover:text-text" aria-label="Close">
          ✕
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <span className="tabular">
          <span className="text-base font-bold">{e.crew.onGround}</span> <span className="text-muted">on ground</span>
        </span>
        <span className="tabular">
          <span className="text-base font-bold">{e.crew.confirmed}</span> <span className="text-muted">confirmed</span>
        </span>
        <span className="tabular">
          <span className="text-base font-bold">{e.crew.checkedOut}</span> <span className="text-muted">checked out</span>
        </span>
        {e.crew.noShow > 0 && <span className="text-red-400">{e.crew.noShow} no-show</span>}
        <Link href={`/events/${e._id}`} className={`${smallButton} ml-auto`}>
          Open event →
        </Link>
      </div>
      <Progress event={e} />
      {!e.campus.location && <p className="mt-1 text-[11px] text-amber-400">No GPS on this campus yet, so its pin is approximate.</p>}
    </section>
  );
}
