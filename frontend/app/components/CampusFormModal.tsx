"use client";

import { useState, type FormEvent } from "react";
import Modal from "./Modal";
import Field from "./Field";
import { errorBox, inputClass, primaryButton, secondaryButton } from "./ui";
import { api, getErrorMessage } from "../lib/api";
import { splitList } from "../lib/format";
import {
  CAMPUS_TIERS,
  CAMPUS_TIER_LABELS,
  INDIAN_STATES,
  PERMISSION_RATINGS,
  type Campus,
  type CampusTier,
  type PermissionRating,
} from "../lib/types";

interface Props {
  open: boolean;
  campus?: Campus | null; // given = edit, missing = add
  onClose: () => void;
  onSaved: (campus: Campus) => void;
}

function CampusForm({ campus, onClose, onSaved }: Omit<Props, "open">) {
  const editing = !!campus;

  const [name, setName] = useState(campus?.name ?? "");
  const [city, setCity] = useState(campus?.city ?? "");
  const [state, setState] = useState(campus?.state ?? "MH");
  const [tier, setTier] = useState<CampusTier>(campus?.tier ?? "Tier1");
  const [address, setAddress] = useState(campus?.address ?? "");
  const [pincode, setPincode] = useState(campus?.pincode ?? "");
  const [footfall, setFootfall] = useState(campus ? String(campus.footfallScore) : "");
  const [permission, setPermission] = useState<PermissionRating>(campus?.permissionRating ?? "Moderate");
  const [brands, setBrands] = useState(campus?.pastBrands.join(", ") ?? "");
  const [notes, setNotes] = useState(campus?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");

    if (!name.trim() || !city.trim()) {
      setError("College name and city are required.");
      return;
    }
    if (footfall.trim()) {
      const f = Number(footfall);
      if (!Number.isFinite(f) || f < 0 || f > 100) {
        setError("Footfall score must be a number from 0 to 100.");
        return;
      }
    }

    const body: Record<string, unknown> = {
      name,
      city,
      state,
      tier,
      permissionRating: permission,
      pastBrands: splitList(brands),
      // On edit, empty values clear the field; on add, they're left out
      address: address.trim() || (editing ? null : undefined),
      pincode: pincode.trim() || (editing ? null : undefined),
      notes: notes.trim() || (editing ? null : undefined),
    };
    if (footfall.trim()) body.footfallScore = Number(footfall);

    setBusy(true);
    try {
      const res = editing
        ? await api.patch<{ campus: Campus }>(`/campuses/${campus._id}`, body)
        : await api.post<{ campus: Campus }>("/campuses", body);
      onSaved(res.data.campus);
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
        <Field label="College Name" htmlFor="cp-name" className="sm:col-span-2">
          <input id="cp-name" className={inputClass} placeholder="e.g. IIT Bombay" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="City" htmlFor="cp-city">
          <input id="cp-city" className={inputClass} placeholder="e.g. Mumbai" value={city} onChange={(e) => setCity(e.target.value)} />
        </Field>
        <Field label="State" htmlFor="cp-state">
          <select id="cp-state" className={inputClass} value={state} onChange={(e) => setState(e.target.value)}>
            {INDIAN_STATES.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Tier" htmlFor="cp-tier">
          <select id="cp-tier" className={inputClass} value={tier} onChange={(e) => setTier(e.target.value as CampusTier)}>
            {CAMPUS_TIERS.map((t) => (
              <option key={t} value={t}>
                {CAMPUS_TIER_LABELS[t]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Permission Rating" htmlFor="cp-perm">
          <select
            id="cp-perm"
            className={inputClass}
            value={permission}
            onChange={(e) => setPermission(e.target.value as PermissionRating)}
          >
            {PERMISSION_RATINGS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Address" htmlFor="cp-address" className="sm:col-span-2">
          <input id="cp-address" className={inputClass} placeholder="Main Convocation Lawns, Powai" value={address} onChange={(e) => setAddress(e.target.value)} />
        </Field>
        <Field label="Pincode" htmlFor="cp-pin">
          <input id="cp-pin" inputMode="numeric" maxLength={6} className={`${inputClass} tabular`} placeholder="400076" value={pincode} onChange={(e) => setPincode(e.target.value.replace(/\D/g, ""))} />
        </Field>
        <Field label="Footfall Score (0–100)" htmlFor="cp-foot">
          <input id="cp-foot" type="number" min={0} max={100} className={`${inputClass} tabular`} placeholder="94" value={footfall} onChange={(e) => setFootfall(e.target.value)} />
        </Field>
        <Field label="Past Brands Hosted" htmlFor="cp-brands" hint="Separate with commas" className="sm:col-span-2">
          <input id="cp-brands" className={inputClass} placeholder="Red Bull, Thums Up, Nothing" value={brands} onChange={(e) => setBrands(e.target.value)} />
        </Field>
        <Field label="Notes" htmlFor="cp-notes" className="sm:col-span-2">
          <textarea id="cp-notes" rows={2} className={inputClass} placeholder="e.g. Needs NOC 2 weeks before" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>

      {error && <p className={errorBox}>{error}</p>}

      <div className="flex justify-end gap-3 pt-2">
        <button type="button" onClick={onClose} className={secondaryButton}>
          Cancel
        </button>
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? "Saving..." : editing ? "Save Changes" : "Add Campus"}
        </button>
      </div>
    </form>
  );
}

export default function CampusFormModal({ open, campus, onClose, onSaved }: Props) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      eyebrow={campus ? "EDIT CAMPUS" : "CAMPUS SOURCING"}
      title={campus ? campus.name : "Add Campus"}
      width="max-w-2xl"
    >
      <CampusForm key={campus?._id ?? "new"} campus={campus ?? null} onClose={onClose} onSaved={onSaved} />
    </Modal>
  );
}
