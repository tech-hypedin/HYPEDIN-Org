"use client";

import { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useFetch } from "../lib/useFetch";
import { useTodayIST } from "../lib/today";
import type { FieldEventsResponse, FieldMe } from "../lib/types";
import { BookingCard, PocEventCard } from "../components/FieldCards";
import { PageLoader } from "../components/Spinner";
import { ErrorState } from "../components/States";
import { cardClass } from "../components/ui";

const ROLE_LINE: Record<FieldMe["type"], string> = {
  Volunteer: "Your bookings, check-in and proofs for every event.",
  Vendor: "Your bookings, check-in and proofs for every event.",
  Poc: "Events at your campus: track the crew, the count and proofs.",
};

export default function FieldHomePage() {
  const { user } = useAuth();
  const today = useTodayIST();
  const [when, setWhen] = useState<"upcoming" | "past">("upcoming");

  const me = useFetch<FieldMe>("/field/me");
  const list = useFetch<FieldEventsResponse>(`/field/events?when=${when}`);

  const reloadAll = () => {
    me.reload();
    list.reload();
  };

  // A login that isn't linked to a crew / vendor / POC profile gets a clear message instead of a broken page
  if (me.error) return <ErrorState message={me.error} onRetry={me.reload} />;

  const firstName = (me.data?.profile.name ?? user?.name ?? "").split(" ")[0];
  const data = list.data;
  const items = data ? ("bookings" in data ? data.bookings : data.events) : [];

  return (
    <>
      <section className={`${cardClass} mb-5 border-t-2 border-t-brand p-5`}>
        <p className="text-xs font-semibold uppercase tracking-widest text-brand-bright">
          {me.data?.type === "Poc" ? "Campus POC" : (me.data?.type ?? user?.role)}
          {me.data?.profile.campus && ` • ${me.data.profile.campus.name}`}
        </p>
        <h1 className="mt-1 text-2xl font-bold">Hi, {firstName || "there"}</h1>
        {me.data && <p className="mt-1 text-sm text-muted">{ROLE_LINE[me.data.type]}</p>}
        {me.data && (
          <div className="mt-4 grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-raised px-3 py-2.5">
              <p className="tabular text-xl font-bold">{me.data.upcoming}</p>
              <p className="text-[11px] uppercase tracking-wider text-muted">Upcoming</p>
            </div>
            <div className={`rounded-lg px-3 py-2.5 ${me.data.pendingInvites ? "bg-amber-500/10" : "bg-raised"}`}>
              <p className={`tabular text-xl font-bold ${me.data.pendingInvites ? "text-amber-400" : ""}`}>{me.data.pendingInvites}</p>
              <p className="text-[11px] uppercase tracking-wider text-muted">Invites to answer</p>
            </div>
          </div>
        )}
      </section>

      <div className="mb-3 grid grid-cols-2 rounded-lg border border-line p-1 text-sm font-semibold">
        {(["upcoming", "past"] as const).map((w) => (
          <button
            key={w}
            type="button"
            onClick={() => setWhen(w)}
            className={`rounded-md py-2 transition ${when === w ? "bg-raised-2 text-text" : "text-muted"}`}
          >
            {w === "upcoming" ? "Upcoming" : "Past"}
          </button>
        ))}
      </div>

      {list.error && <ErrorState message={list.error} onRetry={list.reload} />}
      {list.loading && !data && <PageLoader />}
      {data && items.length === 0 && (
        <p className={`${cardClass} px-4 py-10 text-center text-sm text-muted`}>
          {when === "upcoming" ? "Nothing coming up yet. New invites will show here." : "No past events yet."}
        </p>
      )}

      <div className={`space-y-3 ${list.loading ? "opacity-60" : ""}`}>
        {data &&
          ("bookings" in data
            ? data.bookings
                .filter((b) => b.event) // an event deleted from the office side leaves nothing to show
                .map((b) => <BookingCard key={b._id} booking={b} today={today} onChanged={reloadAll} />)
            : data.events.map((e) => <PocEventCard key={e._id} event={e} today={today} />))}
      </div>
    </>
  );
}
