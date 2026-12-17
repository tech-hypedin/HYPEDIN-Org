"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "../../context/AuthContext";
import { useFetch } from "../../lib/useFetch";
import { useDebounce } from "../../lib/useDebounce";
import { withQuery } from "../../lib/api";
import {
  CAMPUS_TIERS,
  CAMPUS_TIER_LABELS,
  INDIAN_STATES,
  PERMISSION_RATINGS,
  type Campus,
  type CampusStats,
  type Pagination,
  type PermissionRating,
} from "../../lib/types";
import PageHeader from "../../components/PageHeader";
import { Tag } from "../../components/Badges";
import { PageLoader } from "../../components/Spinner";
import { EmptyState, ErrorState } from "../../components/States";
import PaginationBar from "../../components/PaginationBar";
import CampusFormModal from "../../components/CampusFormModal";
import { cardClass, inputClass, primaryButton, tableCell, tableHead } from "../../components/ui";

const PERMISSION_TONE: Record<PermissionRating, "green" | "amber" | "red"> = {
  Smooth: "green",
  Moderate: "amber",
  Strict: "red",
};

export default function CampusesPage() {
  const router = useRouter();
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";

  const [tier, setTier] = useState("");
  const [state, setState] = useState("");
  const [permission, setPermission] = useState("");
  const [sort, setSort] = useState("footfall");
  const [search, setSearch] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebounce(search);

  const list = useFetch<{ campuses: Campus[]; pagination: Pagination }>(
    withQuery("/campuses", {
      tier,
      state,
      permission,
      sort,
      search: debouncedSearch,
      includeInactive: showHidden || undefined,
      page,
    })
  );
  const stats = useFetch<CampusStats>("/campuses/stats");
  const [formOpen, setFormOpen] = useState(false);

  const filterChange = (setter: (v: string) => void) => (e: React.ChangeEvent<HTMLSelectElement | HTMLInputElement>) => {
    setter(e.target.value);
    setPage(1);
  };

  return (
    <>
      <PageHeader
        title="Campus Sourcing CRM"
        subtitle="Colleges across India with permission ratings, footfall scores and past brand history."
        actions={
          <button type="button" className={primaryButton} onClick={() => setFormOpen(true)}>
            + Add Campus
          </button>
        }
      />

      <div className="mb-5 flex flex-col gap-3 xl:flex-row">
        <input
          type="search"
          placeholder="Search colleges, cities or brands..."
          value={search}
          onChange={filterChange(setSearch)}
          className={`${inputClass} xl:w-80`}
        />
        <div className="grid flex-1 grid-cols-2 gap-3 md:grid-cols-4">
          <select value={tier} onChange={filterChange(setTier)} className={inputClass} aria-label="Tier">
            <option value="">All Tiers{stats.data ? ` (${stats.data.total})` : ""}</option>
            {CAMPUS_TIERS.map((t) => (
              <option key={t} value={t}>
                {CAMPUS_TIER_LABELS[t]}
                {stats.data ? ` (${stats.data.byTier[t]})` : ""}
              </option>
            ))}
          </select>
          <select value={state} onChange={filterChange(setState)} className={inputClass} aria-label="State">
            <option value="">All States</option>
            {INDIAN_STATES.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </select>
          <select value={permission} onChange={filterChange(setPermission)} className={inputClass} aria-label="Permission">
            <option value="">Any Permission</option>
            {PERMISSION_RATINGS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <select value={sort} onChange={filterChange(setSort)} className={inputClass} aria-label="Sort">
            <option value="footfall">Sort: Footfall</option>
            <option value="name">Sort: Name</option>
            <option value="recent">Sort: Recently added</option>
          </select>
        </div>
      </div>

      {isAdmin && (
        <label className="mb-4 flex items-center gap-2 text-sm text-muted">
          <input
            type="checkbox"
            checked={showHidden}
            onChange={(e) => {
              setShowHidden(e.target.checked);
              setPage(1);
            }}
            className="h-4 w-4 accent-brand"
          />
          Show hidden campuses
        </label>
      )}

      {list.error && <ErrorState message={list.error} onRetry={list.reload} />}
      {list.loading && !list.data && <PageLoader />}

      {list.data && list.data.campuses.length === 0 && (
        <EmptyState title="No campuses found" hint="Try a different filter, or add a campus." />
      )}

      {list.data && list.data.campuses.length > 0 && (
        <div className={`${cardClass} overflow-x-auto ${list.loading ? "opacity-60" : ""}`}>
          <table className="w-full min-w-[820px]">
            <thead className="border-b border-line">
              <tr>
                <th className={tableHead}>College Name</th>
                <th className={tableHead}>City & State</th>
                <th className={tableHead}>Tier</th>
                <th className={tableHead}>Footfall</th>
                <th className={tableHead}>Permission</th>
                <th className={tableHead}>Past Brands</th>
              </tr>
            </thead>
            <tbody>
              {list.data.campuses.map((c) => (
                <tr
                  key={c._id}
                  onClick={() => router.push(`/campuses/${c._id}`)}
                  className="cursor-pointer border-b border-line/60 transition last:border-0 hover:bg-raised"
                >
                  <td className={tableCell}>
                    <span className="font-semibold">{c.name}</span>
                    <span className="ml-2 inline-flex gap-1.5 align-middle">
                      {!c.isVerified && <Tag tone="amber">Unverified</Tag>}
                      {!c.isActive && <Tag>Hidden</Tag>}
                    </span>
                  </td>
                  <td className={`${tableCell} text-muted`}>
                    {c.city}, {c.state}
                  </td>
                  <td className={tableCell}>{CAMPUS_TIER_LABELS[c.tier]}</td>
                  <td className={`${tableCell} tabular`}>
                    <span className="font-semibold">{c.footfallScore}</span>
                    <span className="text-muted"> / 100</span>
                  </td>
                  <td className={tableCell}>
                    <Tag tone={PERMISSION_TONE[c.permissionRating]}>{c.permissionRating}</Tag>
                  </td>
                  <td className={`${tableCell} max-w-xs truncate text-muted`}>{c.pastBrands.join(", ") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {list.data && <PaginationBar pagination={list.data.pagination} onPage={setPage} />}

      <CampusFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        onSaved={() => {
          list.reload();
          stats.reload();
        }}
      />
    </>
  );
}
