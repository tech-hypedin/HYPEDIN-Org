"use client";

import { useState, type FormEvent } from "react";
import Modal from "./Modal";
import Field from "./Field";
import { errorBox, inputClass, primaryButton, secondaryButton, smallButton } from "./ui";
import { api, getErrorMessage } from "../lib/api";
import { splitList } from "../lib/format";
import {
  INDIAN_STATES,
  RATE_UNITS,
  RATE_UNIT_LABELS,
  VENDOR_SERVICES,
  VENDOR_SERVICE_LABELS,
  type RateUnit,
  type Vendor,
  type VendorService,
} from "../lib/types";

interface Props {
  open: boolean;
  vendor?: Vendor | null; // given = edit, missing = add
  onClose: () => void;
  onSaved: (vendor: Vendor) => void;
}

// Rate is kept as text while typing, so an empty box stays empty
interface RateLine {
  key: number;
  item: string;
  unit: RateUnit;
  rate: string;
}

const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

let nextKey = 1;

function VendorForm({ vendor, onClose, onSaved }: Omit<Props, "open">) {
  const editing = !!vendor;

  const [name, setName] = useState(vendor?.name ?? "");
  const [phone, setPhone] = useState(vendor?.phoneNumber ?? "");
  const [email, setEmail] = useState(vendor?.email ?? "");
  const [city, setCity] = useState(vendor?.city ?? "");
  const [state, setState] = useState(vendor?.state ?? "MH");
  const [services, setServices] = useState<VendorService[]>(vendor?.services ?? []);
  const [serviceCities, setServiceCities] = useState(vendor?.serviceCities.join(", ") ?? "");
  const [dayRate, setDayRate] = useState(vendor?.dayRate !== undefined ? String(vendor.dayRate) : "");
  const [gstin, setGstin] = useState(vendor?.gstin ?? "");
  const [cpName, setCpName] = useState(vendor?.contactPerson?.name ?? "");
  const [cpPhone, setCpPhone] = useState(vendor?.contactPerson?.phoneNumber ?? "");
  const [cpTitle, setCpTitle] = useState(vendor?.contactPerson?.designation ?? "");
  const [rateCard, setRateCard] = useState<RateLine[]>(
    () => vendor?.rateCard.map((line) => ({ key: nextKey++, item: line.item, unit: line.unit, rate: String(line.rate) })) ?? []
  );
  const [notes, setNotes] = useState(vendor?.notes ?? "");
  const [createLogin, setCreateLogin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const toggleService = (service: VendorService) =>
    setServices((prev) => (prev.includes(service) ? prev.filter((s) => s !== service) : [...prev, service]));

  const updateLine = (key: number, change: Partial<RateLine>) =>
    setRateCard((prev) => prev.map((line) => (line.key === key ? { ...line, ...change } : line)));

  const addLine = () => setRateCard((prev) => [...prev, { key: nextKey++, item: "", unit: "Piece", rate: "" }]);
  const removeLine = (key: number) => setRateCard((prev) => prev.filter((line) => line.key !== key));

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");

    if (!name.trim() || !phone.trim() || !city.trim()) {
      setError("Name, phone and city are required.");
      return;
    }
    if (services.length === 0) {
      setError("Pick at least one service.");
      return;
    }
    if ((cpName.trim() === "") !== (cpPhone.trim() === "")) {
      setError("Contact person needs both a name and a phone number.");
      return;
    }
    const gstinText = gstin.trim().toUpperCase();
    if (gstinText && !GSTIN_PATTERN.test(gstinText)) {
      setError("GSTIN looks wrong. It is 15 characters, e.g. 27ABCDE1234F1Z5.");
      return;
    }
    const lines = rateCard.filter((line) => line.item.trim() || line.rate.trim());
    if (lines.some((line) => !line.item.trim() || line.rate.trim() === "" || Number(line.rate) < 0)) {
      setError("Each rate card line needs an item and a rate.");
      return;
    }
    if (createLogin && !email.trim()) {
      setError("An email is required to create a login.");
      return;
    }

    const clear = editing ? null : undefined; // on edit, empty clears the field
    const body: Record<string, unknown> = {
      name,
      phoneNumber: phone,
      city,
      state,
      services,
      serviceCities: splitList(serviceCities),
      email: email.trim() || clear,
      dayRate: dayRate.trim() ? Number(dayRate) : clear,
      gstin: gstinText || clear,
      contactPerson: cpName.trim()
        ? { name: cpName, phoneNumber: cpPhone, ...(cpTitle.trim() ? { designation: cpTitle } : {}) }
        : clear,
      rateCard: lines.map((line) => ({ item: line.item.trim(), unit: line.unit, rate: Number(line.rate) })),
      notes: notes.trim() || clear,
    };
    if (!editing && createLogin) body.createLogin = true;

    setBusy(true);
    try {
      const res = editing
        ? await api.patch<{ vendor: Vendor }>(`/vendors/${vendor._id}`, body)
        : await api.post<{ vendor: Vendor }>("/vendors", body);
      onSaved(res.data.vendor);
      onClose();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Vendor / Company Name" htmlFor="vd-name">
          <input id="vd-name" className={inputClass} placeholder="Apex Fabricators" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Phone" htmlFor="vd-phone">
          <input id="vd-phone" type="tel" className={inputClass} placeholder="+91 98201 55001" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <Field label="Base City" htmlFor="vd-city">
          <input id="vd-city" className={inputClass} placeholder="Pune" value={city} onChange={(e) => setCity(e.target.value)} />
        </Field>
        <Field label="State" htmlFor="vd-state">
          <select id="vd-state" className={inputClass} value={state} onChange={(e) => setState(e.target.value)}>
            {INDIAN_STATES.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Email" htmlFor="vd-email">
          <input id="vd-email" type="email" className={inputClass} placeholder="orders@apex.in" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Day Rate (₹)" htmlFor="vd-rate" hint="Pre-fills the agreed amount when booking">
          <input id="vd-rate" type="number" min={0} className={`${inputClass} tabular`} placeholder="15000" value={dayRate} onChange={(e) => setDayRate(e.target.value)} />
        </Field>
        <Field label="GSTIN (optional)" htmlFor="vd-gstin">
          <input id="vd-gstin" className={`${inputClass} uppercase`} maxLength={15} placeholder="27ABCDE1234F1Z5" value={gstin} onChange={(e) => setGstin(e.target.value)} />
        </Field>
        <Field label="Also serves cities" htmlFor="vd-cities" hint="Separate with commas">
          <input id="vd-cities" className={inputClass} placeholder="Mumbai, Nashik" value={serviceCities} onChange={(e) => setServiceCities(e.target.value)} />
        </Field>
      </div>

      <Field label="Services">
        <div className="flex flex-wrap gap-2">
          {VENDOR_SERVICES.map((service) => {
            const on = services.includes(service);
            return (
              <button
                key={service}
                type="button"
                onClick={() => toggleService(service)}
                className={`rounded-md border px-3 py-1.5 text-xs font-semibold transition ${
                  on ? "border-brand bg-brand/15 text-brand-bright" : "border-line text-muted hover:text-text"
                }`}
              >
                {VENDOR_SERVICE_LABELS[service]}
              </button>
            );
          })}
        </div>
      </Field>

      <div className="rounded-lg border border-line p-4">
        <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">Contact Person (optional)</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <input className={inputClass} placeholder="Name" value={cpName} onChange={(e) => setCpName(e.target.value)} />
          <input type="tel" className={inputClass} placeholder="Phone" value={cpPhone} onChange={(e) => setCpPhone(e.target.value)} />
          <input className={inputClass} placeholder="Designation" value={cpTitle} onChange={(e) => setCpTitle(e.target.value)} />
        </div>
      </div>

      <div className="rounded-lg border border-line p-4">
        <div className="mb-3 flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Rate Card</p>
          <button type="button" className={smallButton} onClick={addLine}>
            + Add Line
          </button>
        </div>
        {rateCard.length === 0 && <p className="text-sm text-muted">No rate card lines yet.</p>}
        <div className="space-y-2">
          {rateCard.map((line) => (
            <div key={line.key} className="grid grid-cols-[1fr_7rem_7rem_auto] gap-2">
              <input className={inputClass} placeholder="Item, e.g. 10x10 canopy" value={line.item} onChange={(e) => updateLine(line.key, { item: e.target.value })} aria-label="Item" />
              <input type="number" min={0} className={`${inputClass} tabular`} placeholder="₹" value={line.rate} onChange={(e) => updateLine(line.key, { rate: e.target.value })} aria-label="Rate" />
              <select className={inputClass} value={line.unit} onChange={(e) => updateLine(line.key, { unit: e.target.value as RateUnit })} aria-label="Unit">
                {RATE_UNITS.map((unit) => (
                  <option key={unit} value={unit}>
                    {RATE_UNIT_LABELS[unit]}
                  </option>
                ))}
              </select>
              <button type="button" className={smallButton} onClick={() => removeLine(line.key)} aria-label="Remove line">
                ✕
              </button>
            </div>
          ))}
        </div>
      </div>

      <Field label="Notes" htmlFor="vd-notes">
        <textarea id="vd-notes" rows={2} className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>

      {!editing && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={createLogin} onChange={(e) => setCreateLogin(e.target.checked)} className="mt-0.5 h-4 w-4 accent-brand" />
          <span>
            Create a Field-portal login
            <span className="block text-xs text-muted">They sign in with an OTP sent to their phone. Needs an email.</span>
          </span>
        </label>
      )}

      {error && <p className={errorBox}>{error}</p>}

      <div className="flex justify-end gap-3 pt-2">
        <button type="button" onClick={onClose} className={secondaryButton}>
          Cancel
        </button>
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? "Saving..." : editing ? "Save Changes" : "Add Vendor"}
        </button>
      </div>
    </form>
  );
}

export default function VendorFormModal({ open, vendor, onClose, onSaved }: Props) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      eyebrow={vendor ? "EDIT VENDOR" : "VENDOR DIRECTORY"}
      title={vendor ? vendor.name : "Add Vendor"}
      width="max-w-2xl"
    >
      <VendorForm key={vendor?._id ?? "new"} vendor={vendor ?? null} onClose={onClose} onSaved={onSaved} />
    </Modal>
  );
}
