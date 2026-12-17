"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "../../context/AuthContext";
import { useFetch } from "../../lib/useFetch";
import { useDebounce } from "../../lib/useDebounce";
import { withQuery } from "../../lib/api";
import { formatINR } from "../../lib/format";
import { KYC_STATUS, VENDOR_SERVICES, VENDOR_SERVICE_LABELS, type Pagination, type Vendor } from "../../lib/types";
import PageHeader from "../../components/PageHeader";
import { KycBadge, Tag } from "../../components/Badges";
import { PageLoader } from "../../components/Spinner";
import { EmptyState, ErrorState } from "../../components/States";
import PaginationBar from "../../components/PaginationBar";
import VendorFormModal from "../../components/VendorFormModal";
import { cardClass, inputClass, primaryButton, tableCell, tableHead } from "../../components/ui";

export default function VendorsPage() {
  const router = useRouter();
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";

  const [service, setService] = useState("");
  const [kycStatus, setKycStatus] = useState("");
  const [city, setCity] = useState("");
  const [sort, setSort] = useState("rating");
  const [search, setSearch] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebounce(search);
  const debouncedCity = useDebounce(city);

  const list = useFetch<{ vendors: Vendor[]; pagination: Pagination }>(
    withQuery("/vendors", {
      service,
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
        title="Vendor Directory"
        subtitle="Fabricators, printers, AV and logistics partners by city, with rate cards and KYC."
        actions={
          <button type="button" className={primaryButton} onClick={() => setFormOpen(true)}>
            + Add Vendor
          </button>
        }
      />

      <div className="mb-5 flex flex-col gap-3 xl:flex-row">
        <input type="search" placeholder="Search name, phone, contact or item..." value={search} onChange={onFilter(setSearch)} className={`${inputClass} xl:w-72`} />
        <div className="grid flex-1 grid-cols-2 gap-3 md:grid-cols-4">
          <input placeholder="City served" value={city} onChange={onFilter(setCity)} className={inputClass} aria-label="City" />
          <select value={service} onChange={onFilter(setService)} className={inputClass} aria-label="Service">
            <option value="">All services</option>
            {VENDOR_SERVICES.map((s) => (
              <option key={s} value={s}>
                {VENDOR_SERVICE_LABELS[s]}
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
            <option value="rate">Sort: Lowest day rate</option>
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
          Show hidden vendors
        </label>
      )}

      {list.error && <ErrorState message={list.error} onRetry={list.reload} />}
      {list.loading && !list.data && <PageLoader />}
      {list.data && list.data.vendors.length === 0 && <EmptyState title="No vendors found" hint="Try a different filter, or add a vendor." />}

      {list.data && list.data.vendors.length > 0 && (
        <div className={`${cardClass} overflow-x-auto ${list.loading ? "opacity-60" : ""}`}>
          <table className="w-full min-w-[860px]">
            <thead className="border-b border-line">
              <tr>
                <th className={tableHead}>Vendor</th>
                <th className={tableHead}>Services</th>
                <th className={tableHead}>Rating</th>
                <th className={tableHead}>Events</th>
                <th className={tableHead}>Day Rate</th>
                <th className={tableHead}>Bank / UPI KYC</th>
              </tr>
            </thead>
            <tbody>
              {list.data.vendors.map((v) => (
                <tr
                  key={v._id}
                  onClick={() => router.push(`/vendors/${v._id}`)}
                  className="cursor-pointer border-b border-line/60 transition last:border-0 hover:bg-raised"
                >
                  <td className={tableCell}>
                    <p className="font-semibold">
                      {v.name} {!v.isActive && <Tag>Hidden</Tag>}
                    </p>
                    <p className="text-xs text-muted">
                      {v.city}
                      {v.serviceCities.length > 0 && ` +${v.serviceCities.length} cities`}
                    </p>
                  </td>
                  <td className={tableCell}>
                    <div className="flex flex-wrap gap-1">
                      {v.services.slice(0, 2).map((s) => (
                        <Tag key={s} tone="red">
                          {VENDOR_SERVICE_LABELS[s]}
                        </Tag>
                      ))}
                      {v.services.length > 2 && <span className="text-xs text-muted">+{v.services.length - 2}</span>}
                    </div>
                  </td>
                  <td className={`${tableCell} tabular`}>
                    <span className="font-semibold">{v.ratingAverage.toFixed(1)}</span>
                    <span className="text-muted"> / 5</span>
                  </td>
                  <td className={`${tableCell} tabular`}>{v.eventsCompleted}</td>
                  <td className={`${tableCell} tabular text-muted`}>{v.dayRate !== undefined ? `${formatINR(v.dayRate)}/day` : "—"}</td>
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

      <VendorFormModal open={formOpen} onClose={() => setFormOpen(false)} onSaved={list.reload} />
    </>
  );
}
