"use client";

// Panels shared by the POC and Volunteer detail pages.
// `basePath` is "/pocs/<id>" or "/volunteers/<id>".

import { useState, type FormEvent } from "react";
import Modal from "./Modal";
import Field from "./Field";
import { KycBadge } from "./Badges";
import { cardClass, dangerButton, errorBox, inputClass, primaryButton, secondaryButton, smallButton, successBox } from "./ui";
import { api, getErrorMessage } from "../lib/api";
import { formatDateTime, refName } from "../lib/format";
import { PAYOUT_METHODS, type LinkedLogin, type PayoutDetails, type PayoutMethod } from "../lib/types";

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-2 text-sm">
      <span className="text-muted">{label}</span>
      <span className="text-right font-semibold">{value}</span>
    </div>
  );
}

// ---------- payout details + KYC ----------

function PayoutForm({ basePath, details, onClose, onSaved }: { basePath: string; details: PayoutDetails; onClose: () => void; onSaved: () => void }) {
  const [method, setMethod] = useState<PayoutMethod>(details.preferredMethod);
  const [upiId, setUpiId] = useState("");
  const [holderName, setHolderName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [ifsc, setIfsc] = useState("");
  const [bankName, setBankName] = useState("");
  const [pan, setPan] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");

    // Only send what was typed: empty boxes keep the saved values
    const body: Record<string, unknown> = {};
    if (method !== details.preferredMethod) body.preferredMethod = method;
    if (upiId.trim()) body.upiId = upiId;
    if (accountNumber.trim() || holderName.trim() || ifsc.trim()) {
      if (!accountNumber.trim() || !holderName.trim() || !ifsc.trim()) {
        setError("For bank details, fill in holder name, account number and IFSC.");
        return;
      }
      body.bank = { holderName, accountNumber, ifsc, ...(bankName.trim() ? { bankName } : {}) };
    }
    if (pan.trim()) body.pan = pan;

    if (Object.keys(body).length === 0) {
      setError("Nothing to save. Fill in at least one field.");
      return;
    }

    setBusy(true);
    try {
      await api.patch(`${basePath}/payout-details`, body);
      onSaved();
      onClose();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      <p className="rounded-lg border border-amber-900/60 bg-amber-950/30 px-3 py-2 text-xs text-amber-300">
        Saved numbers are hidden for safety. Leave a box empty to keep what&apos;s saved. Any change sends KYC back
        for an Admin to verify again.
      </p>

      <Field label="Preferred Method" htmlFor="pd-method">
        <select id="pd-method" className={inputClass} value={method} onChange={(e) => setMethod(e.target.value as PayoutMethod)}>
          {PAYOUT_METHODS.map((m) => (
            <option key={m} value={m}>
              {m === "UPI" ? "UPI" : "Bank transfer (NEFT)"}
            </option>
          ))}
        </select>
      </Field>

      <Field label="UPI ID" htmlFor="pd-upi" hint={details.upiId ? `Saved: ${details.upiId}` : undefined}>
        <input id="pd-upi" className={inputClass} placeholder="name@okicici" value={upiId} onChange={(e) => setUpiId(e.target.value)} />
      </Field>

      <div className="rounded-lg border border-line p-4">
        <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">
          Bank Account {details.bank && <span className="normal-case tracking-normal">(saved: •••• {details.bank.accountLast4})</span>}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <input className={inputClass} placeholder="Account holder name" value={holderName} onChange={(e) => setHolderName(e.target.value)} />
          <input className={`${inputClass} tabular`} inputMode="numeric" autoComplete="off" placeholder="Account number" value={accountNumber} onChange={(e) => setAccountNumber(e.target.value.replace(/\s/g, ""))} />
          <input className={`${inputClass} uppercase`} placeholder="IFSC (e.g. HDFC0001234)" value={ifsc} onChange={(e) => setIfsc(e.target.value)} />
          <input className={inputClass} placeholder="Bank name (optional)" value={bankName} onChange={(e) => setBankName(e.target.value)} />
        </div>
      </div>

      <Field label="PAN (optional)" htmlFor="pd-pan" hint={details.panLast4 ? `Saved: ••••••${details.panLast4}` : undefined}>
        <input id="pd-pan" className={`${inputClass} uppercase`} autoComplete="off" placeholder="ABCDE1234F" maxLength={10} value={pan} onChange={(e) => setPan(e.target.value)} />
      </Field>

      {error && <p className={errorBox}>{error}</p>}

      <div className="flex justify-end gap-3">
        <button type="button" onClick={onClose} className={secondaryButton}>
          Cancel
        </button>
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? "Saving..." : "Save Details"}
        </button>
      </div>
    </form>
  );
}

export function PayoutPanel({
  basePath,
  details,
  isAdmin,
  onChanged,
}: {
  basePath: string;
  details: PayoutDetails;
  isAdmin: boolean;
  onChanged: () => void;
}) {
  const [formOpen, setFormOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const review = async (status: "Verified" | "Rejected") => {
    setBusy(true);
    setError("");
    try {
      await api.patch(`${basePath}/kyc`, status === "Verified" ? { status } : { status, reason });
      setRejectOpen(false);
      setReason("");
      onChanged();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const canReview = isAdmin && details.kycStatus !== "Verified";

  return (
    <section className={`${cardClass} p-5`}>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-bold">Payout & KYC</h2>
        <KycBadge status={details.kycStatus} />
      </div>

      <div className="divide-y divide-line">
        <Row label="Method" value={details.preferredMethod} />
        <Row label="UPI" value={details.upiId ?? "Not added"} />
        <Row
          label="Bank"
          value={details.bank ? `${details.bank.bankName ?? details.bank.ifsc.slice(0, 4)} •••• ${details.bank.accountLast4}` : "Not added"}
        />
        <Row label="PAN" value={details.panLast4 ? `••••••${details.panLast4}` : "Not added"} />
        {details.kycStatus === "Verified" && (
          <Row label="Verified" value={`${formatDateTime(details.kycVerifiedAt)} • ${refName(details.kycVerifiedBy)}`} />
        )}
      </div>

      {details.kycStatus === "Rejected" && details.kycRejectionReason && (
        <p className={`${errorBox} mt-3`}>Rejected: {details.kycRejectionReason}</p>
      )}
      {error && <p className={`${errorBox} mt-3`}>{error}</p>}

      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className={smallButton} onClick={() => setFormOpen(true)}>
          Update Details
        </button>
        {canReview && (
          <>
            <button type="button" className={`${smallButton} border-emerald-800 text-emerald-400`} disabled={busy} onClick={() => review("Verified")}>
              Verify KYC
            </button>
            <button type="button" className={`${smallButton} border-red-900 text-red-400`} disabled={busy} onClick={() => setRejectOpen(true)}>
              Reject
            </button>
          </>
        )}
      </div>

      <Modal open={formOpen} title="Payout Details" eyebrow="UPI / BANK / PAN" onClose={() => setFormOpen(false)}>
        <PayoutForm basePath={basePath} details={details} onClose={() => setFormOpen(false)} onSaved={onChanged} />
      </Modal>

      <Modal open={rejectOpen} title="Reject KYC" onClose={() => setRejectOpen(false)} width="max-w-md">
        <Field label="Reason" htmlFor="kyc-reason" hint="Shown to your team so the details can be fixed">
          <textarea id="kyc-reason" rows={3} className={inputClass} placeholder="e.g. Name on bank account doesn't match" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <div className="mt-5 flex justify-end gap-3">
          <button type="button" className={secondaryButton} onClick={() => setRejectOpen(false)}>
            Cancel
          </button>
          <button type="button" className={dangerButton} disabled={busy || !reason.trim()} onClick={() => review("Rejected")}>
            {busy ? "Rejecting..." : "Reject KYC"}
          </button>
        </div>
      </Modal>
    </section>
  );
}

// ---------- field-portal login ----------

export function LoginPanel({
  basePath,
  login,
  hasEmail,
  isActive,
  onChanged,
}: {
  basePath: string;
  login?: LinkedLogin | string;
  hasEmail: boolean;
  isActive: boolean;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const createLogin = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await api.post<{ message: string }>(`${basePath}/login`);
      setDone(res.data.message);
      onChanged();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const linked = login && typeof login === "object" ? login : null;

  return (
    <section className={`${cardClass} p-5`}>
      <h2 className="mb-3 font-bold">Field-portal Login</h2>
      {linked ? (
        <div className="divide-y divide-line">
          <Row label="Email" value={linked.email} />
          <Row label="Status" value={linked.isActive ? "Active" : "Blocked"} />
          <Row label="Last login" value={formatDateTime(linked.lastLoginAt)} />
          <p className="pt-2 text-xs text-muted">Signs in with an OTP sent to their phone.</p>
        </div>
      ) : (
        <>
          <p className="text-sm text-muted">
            No login yet. With a login they can use the Field portal (check-in, proofs, payouts).
          </p>
          {!hasEmail && <p className="mt-2 text-xs text-amber-400">Add an email first.</p>}
          <button type="button" className={`${smallButton} mt-4`} disabled={busy || !hasEmail || !isActive} onClick={createLogin}>
            {busy ? "Creating..." : "Create Login"}
          </button>
        </>
      )}
      {done && <p className={`${successBox} mt-3`}>{done}</p>}
      {error && <p className={`${errorBox} mt-3`}>{error}</p>}
    </section>
  );
}

// ---------- rating ----------

export function RatingPanel({
  basePath,
  score,
  count,
  extra,
  onChanged,
}: {
  basePath: string;
  score: number;
  count: number;
  extra?: React.ReactNode;
  onChanged: () => void;
}) {
  const [rating, setRating] = useState("5");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      await api.post(`${basePath}/rating`, { rating: Number(rating) });
      onChanged();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={`${cardClass} p-5`}>
      <h2 className="mb-3 font-bold">Reliability</h2>
      <p className="tabular text-3xl font-bold">
        {score.toFixed(1)}
        <span className="text-base font-normal text-muted"> / 5.0</span>
      </p>
      <p className="tabular text-xs text-muted">
        from {count} rating{count === 1 ? "" : "s"}
      </p>
      {extra}
      <div className="mt-4 flex items-center gap-2">
        <select value={rating} onChange={(e) => setRating(e.target.value)} className={`${inputClass} w-24 py-1.5`} aria-label="Rating">
          {["5", "4.5", "4", "3.5", "3", "2.5", "2", "1.5", "1", "0.5", "0"].map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        <button type="button" className={smallButton} disabled={busy} onClick={submit}>
          {busy ? "Saving..." : "Add Rating"}
        </button>
      </div>
      {error && <p className={`${errorBox} mt-3`}>{error}</p>}
    </section>
  );
}
