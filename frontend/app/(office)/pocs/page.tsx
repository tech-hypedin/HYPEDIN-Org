"use client";

import { useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { useFetch } from "../../lib/useFetch";
import { useDebounce } from "../../lib/useDebounce";
import { withQuery } from "../../lib/api";
import { KYC_STATUS, POC_TYPES, type Pagination, type Poc } from "../../lib/types";
import PageHeader from "../../components/PageHeader";
import { PageLoader } from "../../components/Spinner";
import { EmptyState, ErrorState } from "../../components/States";
import PaginationBar from "../../components/PaginationBar";
import PocFormModal from "../../components/PocFormModal";
import PocCard from "../../components/PocCard";
import { inputClass, primaryButton } from "../../components/ui";

export default function PocsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";

  const [type, setType] = useState("");
  const [kycStatus, setKycStatus] = useState("");
  const [search, setSearch] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebounce(search);

  const list = useFetch<{ pocs: Poc[]; pagination: Pagination }>(
    withQuery("/pocs", { type, kycStatus, search: debouncedSearch, includeInactive: showHidden || undefined, page })
  );
  const [formOpen, setFormOpen] = useState(false);

  return (
    <>
      <PageHeader
        title="POC Directory"
        subtitle="Student and faculty leads at each campus, with KYC and reliability."
        actions={
          <button type="button" className={primaryButton} onClick={() => setFormOpen(true)}>
            + Add POC
          </button>
        }
      />

      <div className="mb-5 flex flex-col gap-3 md:flex-row">
        <input
          type="search"
          placeholder="Search name, designation, phone or email..."
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          className={`${inputClass} md:w-80`}
        />
        <select
          value={type}
          onChange={(e) => {
            setType(e.target.value);
            setPage(1);
          }}
          className={`${inputClass} md:w-44`}
          aria-label="Type"
        >
          <option value="">Students & Faculty</option>
          {POC_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <select
          value={kycStatus}
          onChange={(e) => {
            setKycStatus(e.target.value);
            setPage(1);
          }}
          className={`${inputClass} md:w-44`}
          aria-label="KYC status"
        >
          <option value="">Any KYC status</option>
          {KYC_STATUS.map((s) => (
            <option key={s} value={s}>
              KYC {s}
            </option>
          ))}
        </select>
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
          Show hidden POCs
        </label>
      )}

      {list.error && <ErrorState message={list.error} onRetry={list.reload} />}
      {list.loading && !list.data && <PageLoader />}
      {list.data && list.data.pocs.length === 0 && <EmptyState title="No POCs found" hint="Try a different filter, or add a POC." />}
      {list.data && list.data.pocs.length > 0 && (
        <div className={`grid gap-4 sm:grid-cols-2 xl:grid-cols-3 ${list.loading ? "opacity-60" : ""}`}>
          {list.data.pocs.map((p) => (
            <PocCard key={p._id} poc={p} />
          ))}
        </div>
      )}
      {list.data && <PaginationBar pagination={list.data.pagination} onPage={setPage} />}

      <PocFormModal open={formOpen} onClose={() => setFormOpen(false)} onSaved={list.reload} />
    </>
  );
}
