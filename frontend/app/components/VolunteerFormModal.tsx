"use client";

import { useState, type FormEvent } from "react";
import Modal from "./Modal";
import Field from "./Field";
import { errorBox, inputClass, primaryButton, secondaryButton } from "./ui";
import { api, getErrorMessage } from "../lib/api";
import { splitList } from "../lib/format";
import { CREW_ROLES, CREW_ROLE_LABELS, INDIAN_STATES, type CrewRole, type Volunteer } from "../lib/types";

interface Props {
  open: boolean;
  volunteer?: Volunteer | null; // given = edit, missing = add
  onClose: () => void;
  onSaved: (volunteer: Volunteer) => void;
}

function VolunteerForm({ volunteer, onClose, onSaved }: Omit<Props, "open">) {
  const editing = !!volunteer;

  const [name, setName] = useState(volunteer?.name ?? "");
  const [phone, setPhone] = useState(volunteer?.phoneNumber ?? "");
  const [email, setEmail] = useState(volunteer?.email ?? "");
  const [city, setCity] = useState(volunteer?.city ?? "");
  const [state, setState] = useState(volunteer?.state ?? "MH");
  const [roles, setRoles] = useState<CrewRole[]>(volunteer?.roleTags ?? []);
  const [primaryRole, setPrimaryRole] = useState<CrewRole | "">(volunteer?.primaryRole ?? "");
  const [dayRate, setDayRate] = useState(volunteer?.defaultDayRate !== undefined ? String(volunteer.defaultDayRate) : "");
  const [languages, setLanguages] = useState(volunteer?.languages.join(", ") ?? "");
  const [ecName, setEcName] = useState(volunteer?.emergencyContact?.name ?? "");
  const [ecPhone, setEcPhone] = useState(volunteer?.emergencyContact?.phoneNumber ?? "");
  const [ecRelation, setEcRelation] = useState(volunteer?.emergencyContact?.relation ?? "");
  const [notes, setNotes] = useState(volunteer?.notes ?? "");
  const [createLogin, setCreateLogin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const toggleRole = (role: CrewRole) => {
    setRoles((prev) => {
      const next = prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role];
      if (primaryRole && !next.includes(primaryRole)) setPrimaryRole("");
      return next;
    });
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");

    if (!name.trim() || !phone.trim() || !city.trim()) {
      setError("Name, phone and city are required.");
      return;
    }
    if (roles.length === 0) {
      setError("Pick at least one role.");
      return;
    }
    if ((ecName.trim() === "") !== (ecPhone.trim() === "")) {
      setError("Emergency contact needs both a name and a phone number.");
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
      roleTags: roles,
      primaryRole: primaryRole || clear,
      email: email.trim() || clear,
      defaultDayRate: dayRate.trim() ? Number(dayRate) : clear,
      languages: splitList(languages),
      emergencyContact: ecName.trim()
        ? { name: ecName, phoneNumber: ecPhone, ...(ecRelation.trim() ? { relation: ecRelation } : {}) }
        : clear,
      notes: notes.trim() || clear,
    };
    if (!editing && createLogin) body.createLogin = true;

    setBusy(true);
    try {
      const res = editing
        ? await api.patch<{ volunteer: Volunteer }>(`/volunteers/${volunteer._id}`, body)
        : await api.post<{ volunteer: Volunteer }>("/volunteers", body);
      onSaved(res.data.volunteer);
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
        <Field label="Full Name" htmlFor="v-name">
          <input id="v-name" className={inputClass} placeholder="Kabir Nair" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Phone" htmlFor="v-phone">
          <input id="v-phone" type="tel" className={inputClass} placeholder="+91 98201 77001" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <Field label="City" htmlFor="v-city">
          <input id="v-city" className={inputClass} placeholder="Mumbai" value={city} onChange={(e) => setCity(e.target.value)} />
        </Field>
        <Field label="State" htmlFor="v-state">
          <select id="v-state" className={inputClass} value={state} onChange={(e) => setState(e.target.value)}>
            {INDIAN_STATES.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Email" htmlFor="v-email">
          <input id="v-email" type="email" className={inputClass} placeholder="kabir@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Usual Day Rate (₹)" htmlFor="v-rate" hint="Pre-fills the agreed payout when assigning">
          <input id="v-rate" type="number" min={0} className={`${inputClass} tabular`} placeholder="2500" value={dayRate} onChange={(e) => setDayRate(e.target.value)} />
        </Field>
      </div>

      <Field label="Roles they can do">
        <div className="flex flex-wrap gap-2">
          {CREW_ROLES.map((role) => {
            const on = roles.includes(role);
            return (
              <button
                key={role}
                type="button"
                onClick={() => toggleRole(role)}
                className={`rounded-md border px-3 py-1.5 text-xs font-semibold transition ${
                  on ? "border-brand bg-brand/15 text-brand-bright" : "border-line text-muted hover:text-text"
                }`}
              >
                {CREW_ROLE_LABELS[role]}
              </button>
            );
          })}
        </div>
      </Field>

      {roles.length > 1 && (
        <Field label="Primary Role" htmlFor="v-primary" hint="Shown in the roster. Defaults to the first role picked.">
          <select id="v-primary" className={inputClass} value={primaryRole} onChange={(e) => setPrimaryRole(e.target.value as CrewRole | "")}>
            <option value="">First role picked</option>
            {roles.map((r) => (
              <option key={r} value={r}>
                {CREW_ROLE_LABELS[r]}
              </option>
            ))}
          </select>
        </Field>
      )}

      <Field label="Languages" htmlFor="v-lang" hint="Separate with commas">
        <input id="v-lang" className={inputClass} placeholder="Hindi, English, Marathi" value={languages} onChange={(e) => setLanguages(e.target.value)} />
      </Field>

      <div className="rounded-lg border border-line p-4">
        <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">Emergency Contact (optional)</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <input className={inputClass} placeholder="Name" value={ecName} onChange={(e) => setEcName(e.target.value)} />
          <input type="tel" className={inputClass} placeholder="Phone" value={ecPhone} onChange={(e) => setEcPhone(e.target.value)} />
          <input className={inputClass} placeholder="Relation" value={ecRelation} onChange={(e) => setEcRelation(e.target.value)} />
        </div>
      </div>

      <Field label="Notes" htmlFor="v-notes">
        <textarea id="v-notes" rows={2} className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} />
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
          {busy ? "Saving..." : editing ? "Save Changes" : "Add Volunteer"}
        </button>
      </div>
    </form>
  );
}

export default function VolunteerFormModal({ open, volunteer, onClose, onSaved }: Props) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      eyebrow={volunteer ? "EDIT VOLUNTEER" : "CREW ROSTER"}
      title={volunteer ? volunteer.name : "Add Volunteer"}
      width="max-w-2xl"
    >
      <VolunteerForm key={volunteer?._id ?? "new"} volunteer={volunteer ?? null} onClose={onClose} onSaved={onSaved} />
    </Modal>
  );
}
