"use client";

import { useState, type FormEvent } from "react";
import Modal from "./Modal";
import Field from "./Field";
import CampusPicker from "./CampusPicker";
import { errorBox, inputClass, primaryButton, secondaryButton } from "./ui";
import { api, getErrorMessage } from "../lib/api";
import { POC_TYPES, type CampusSummary, type Poc, type PocType } from "../lib/types";

interface Props {
  open: boolean;
  poc?: Poc | null; // given = edit, missing = add
  campus?: CampusSummary | null; // pre-selected campus when adding from a campus page
  onClose: () => void;
  onSaved: (poc: Poc) => void;
}

function PocForm({ poc, campus, onClose, onSaved }: Omit<Props, "open">) {
  const editing = !!poc;
  const startCampus = poc?.campus ?? campus ?? null;

  const [campusId, setCampusId] = useState(startCampus?._id ?? "");
  const [name, setName] = useState(poc?.name ?? "");
  const [type, setType] = useState<PocType>(poc?.type ?? "Student");
  const [designation, setDesignation] = useState(poc?.designation ?? "");
  const [phone, setPhone] = useState(poc?.phoneNumber ?? "");
  const [whatsapp, setWhatsapp] = useState(poc?.whatsappNumber ?? "");
  const [email, setEmail] = useState(poc?.email ?? "");
  const [gradYear, setGradYear] = useState(poc?.graduationYear ? String(poc.graduationYear) : "");
  const [notes, setNotes] = useState(poc?.notes ?? "");
  const [createLogin, setCreateLogin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");

    if (!campusId || !name.trim() || !designation.trim() || !phone.trim()) {
      setError("Campus, name, designation and phone are required.");
      return;
    }
    if (createLogin && !email.trim()) {
      setError("An email is required to create a login.");
      return;
    }

    const clear = editing ? null : undefined; // on edit, empty clears the field
    const body: Record<string, unknown> = {
      campus: campusId,
      name,
      type,
      designation,
      phoneNumber: phone,
      whatsappNumber: whatsapp.trim() || clear,
      email: email.trim() || clear,
      notes: notes.trim() || clear,
      graduationYear: type === "Student" && gradYear ? Number(gradYear) : clear,
    };
    if (!editing && createLogin) body.createLogin = true;

    setBusy(true);
    try {
      const res = editing
        ? await api.patch<{ poc: Poc }>(`/pocs/${poc._id}`, body)
        : await api.post<{ poc: Poc }>("/pocs", body);
      onSaved(res.data.poc);
      onClose();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      <Field label="Campus" htmlFor="p-campus">
        <CampusPicker id="p-campus" value={campusId} initial={startCampus} onChange={setCampusId} />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Full Name" htmlFor="p-name">
          <input id="p-name" className={inputClass} placeholder="Rohan Kulkarni" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Type" htmlFor="p-type">
          <select id="p-type" className={inputClass} value={type} onChange={(e) => setType(e.target.value as PocType)}>
            {POC_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Designation" htmlFor="p-desig">
          <input id="p-desig" className={inputClass} placeholder="Techfest Head" value={designation} onChange={(e) => setDesignation(e.target.value)} />
        </Field>
        {type === "Student" ? (
          <Field label="Graduation Year" htmlFor="p-grad">
            <input id="p-grad" type="number" className={`${inputClass} tabular`} placeholder="2027" value={gradYear} onChange={(e) => setGradYear(e.target.value)} />
          </Field>
        ) : (
          <div />
        )}
        <Field label="Phone" htmlFor="p-phone">
          <input id="p-phone" type="tel" className={inputClass} placeholder="+91 98204 11290" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <Field label="WhatsApp" htmlFor="p-wa" hint="Leave empty if same as phone">
          <input id="p-wa" type="tel" className={inputClass} placeholder="+91 98204 11290" value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} />
        </Field>
        <Field label="Email" htmlFor="p-email" className="sm:col-span-2">
          <input id="p-email" type="email" className={inputClass} placeholder="rohan.k@iitb.ac.in" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Notes" htmlFor="p-notes" className="sm:col-span-2">
          <textarea id="p-notes" rows={2} className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>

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
          {busy ? "Saving..." : editing ? "Save Changes" : "Add POC"}
        </button>
      </div>
    </form>
  );
}

export default function PocFormModal({ open, poc, campus, onClose, onSaved }: Props) {
  return (
    <Modal open={open} onClose={onClose} eyebrow={poc ? "EDIT POC" : "POC DIRECTORY"} title={poc ? poc.name : "Add POC"} width="max-w-2xl">
      <PocForm key={poc?._id ?? "new"} poc={poc ?? null} campus={campus ?? null} onClose={onClose} onSaved={onSaved} />
    </Modal>
  );
}
