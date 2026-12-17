"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "../../context/AuthContext";
import { useFetch } from "../../lib/useFetch";
import { useDebounce } from "../../lib/useDebounce";
import { withQuery } from "../../lib/api";
import { formatINR } from "../../lib/format";
import { CREW_ROLES, CREW_ROLE_LABELS, KYC_STATUS, type Pagination, type Volunteer } from "../../lib/types";
import PageHeader from "../../components/PageHeader";
import { KycBadge, Tag } from "../../components/Badges";
import { PageLoader } from "../../components/Spinner";
import { EmptyState, ErrorState } from "../../components/States";
import PaginationBar from "../../components/PaginationBar";
import VolunteerFormModal from "../../components/VolunteerFormModal";
import { cardClass, inputClass, primaryButton, tableCell, tableHead } from "../../components/ui";

export default function VolunteersPage() {
  const router = useRouter();
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";

  const [role, setRole] = useState("");
  const [kycStatus, setKycStatus] = useState("");
  const [city, setCity] = useState("");
  const [sort, setSort] = useState("rating");
  const [search, setSearch] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebounce(search);
  const debouncedCity = useDebounce(city);

  const list = useFetch<{ volunteers: Volunteer[]; pagination: Pagination }>(
    withQuery("/volunteers", {
      role,
      kycStatus,
      city: debouncedCity,
      sort,
      search: debouncedSearch,
      includeInactive: showHidden || undefined,
      page,
    })
  );
  const [formOpen, setFormOpen] = useState(false);

  const onFilter = (setter: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setter(e.target.value);
    setPage(1);
  };

  return (
    <>
      <PageHeader
        title="Volunteer & Crew Roster"
        subtitle="Field crew by city and role, with bank / UPI KYC status."
        actions={
          <button type="button" className={primaryButton} onClick={() => setFormOpen(true)}>
            + Add Volunteer
          </button>
        }
      />

      <div className="mb-5 flex flex-col gap-3 xl:flex-row">
        <input type="search" placeholder="Search name, phone or email..." value={search} onChange={onFilter(setSearch)} className={`${inputClass} xl:w-72`} />
        <div className="grid flex-1 grid-cols-2 gap-3 md:grid-cols-4">
          <input placeholder="City" value={city} onChange={onFilter(setCity)} className={inputClass} aria-label="City" />
          <select value={role} onChange={onFilter(setRole)} className={inputClass} aria-label="Role">
            <option value="">All roles</option>
            {CREW_ROLES.map((r) => (
              <option key={r} value={r}>
                {CREW_ROLE_LABELS[r]}
              </option>
            ))}
          </select>
          <select value={kycStatus} onChange={onFilter(setKycStatus)} className={inputClass} aria-label="KYC status">
            <option value="">Any KYC status</option>
            {KYC_STATUS.map((s) => (
              <option key={s} value={s}>
                KYC {s}
              </option>
            ))}
          </select>
          <select value={sort} onChange={onFilter(setSort)} className={inputClass} aria-label="Sort">
            <option value="rating">Sort: Rating</option>
            <option value="events">Sort: Most events</option>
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
          Show hidden volunteers
        </label>
      )}

      {list.error && <ErrorState message={list.error} onRetry={list.reload} />}
      {list.loading && !list.data && <PageLoader />}
      {list.data && list.data.volunteers.length === 0 && (
        <EmptyState title="No volunteers found" hint="Try a different filter, or add a volunteer." />
      )}

      {list.data && list.data.volunteers.length > 0 && (
        <div className={`${cardClass} overflow-x-auto ${list.loading ? "opacity-60" : ""}`}>
          <table className="w-full min-w-[820px]">
            <thead className="border-b border-line">
              <tr>
                <th className={tableHead}>Crew Member</th>
                <th className={tableHead}>Role Tag</th>
                <th className={tableHead}>Rating</th>
                <th className={tableHead}>Attendance</th>
                <th className={tableHead}>Day Rate</th>
                <th className={tableHead}>Bank / UPI KYC</th>
              </tr>
            </thead>
            <tbody>
              {list.data.volunteers.map((v) => (
                <tr
                  key={v._id}
                  onClick={() => router.push(`/volunteers/${v._id}`)}
                  className="cursor-pointer border-b border-line/60 transition last:border-0 hover:bg-raised"
                >
                  <td className={tableCell}>
                    <p className="font-semibold">
                      {v.name} {!v.isActive && <Tag>Hidden</Tag>}
                    </p>
                    <p className="tabular text-xs text-muted">
                      {v.city} • {v.eventsCompleted} events
                    </p>
                  </td>
                  <td className={tableCell}>
                    {v.primaryRole && <Tag tone="red">{CREW_ROLE_LABELS[v.primaryRole]}</Tag>}
                    {v.roleTags.length > 1 && <span className="ml-1.5 text-xs text-muted">+{v.roleTags.length - 1}</span>}
                  </td>
                  <td className={`${tableCell} tabular`}>
                    <span className="font-semibold">{v.ratingAverage.toFixed(1)}</span>
                    <span className="text-muted"> / 5</span>
                  </td>
                  <td className={`${tableCell} tabular`}>{v.attendanceRate}%</td>
                  <td className={`${tableCell} tabular text-muted`}>
                    {v.defaultDayRate !== undefined ? `${formatINR(v.defaultDayRate)}/day` : "—"}
                  </td>
                  <td className={tableCell}>
                    <KycBadge status={v.payoutDetails.kycStatus} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {list.data && <PaginationBar pagination={list.data.pagination} onPage={setPage} />}

      <VolunteerFormModal open={formOpen} onClose={() => setFormOpen(false)} onSaved={list.reload} />
    </>
  );
}
