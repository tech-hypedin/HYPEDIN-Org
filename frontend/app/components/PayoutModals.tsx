"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import Modal from "./Modal";
import Field from "./Field";
import { errorBox, inputClass, primaryButton, secondaryButton, successBox } from "./ui";
import { api, getErrorMessage } from "../lib/api";
import { downloadFile } from "../lib/download";
import { useFetch } from "../lib/useFetch";
import { formatINR } from "../lib/format";
import { PAYOUT_METHODS, payeeName, type Campaign, type Payout, type PayoutMethod } from "../lib/types";

// ---------- edit amounts (Pending / On hold only) ----------

function EditForm({ payout, onClose, onSaved }: { payout: Payout; onClose: () => void; onSaved: () => void }) {
  const [quantity, setQuantity] = useState(String(payout.quantity));
  const [allowance, setAllowance] = useState(String(payout.allowance));
  const [deductions, setDeductions] = useState(String(payout.deductions));
  const [deductionNote, setDeductionNote] = useState(payout.deductionNote ?? "");
  const [notes, setNotes] = useState(payout.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const gross = payout.rate * (Number(quantity) || 0) + (Number(allowance) || 0);
  const net = Math.max(0, gross - (Number(deductions) || 0));

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");
    if (Number(deductions) > 0 && !deductionNote.trim()) {
      setError("Say why the amount was reduced.");
      return;
    }
    if (Number(deductions) > gross) {
      setError("Deductions can't be more than the gross amount.");
      return;
    }
    setBusy(true);
    try {
      await api.patch(`/payouts/${payout._id}`, {
        quantity: Number(quantity),
        allowance: Number(allowance) || 0,
        deductions: Number(deductions) || 0,
        deductionNote: deductionNote.trim() || null,
        notes: notes.trim() || null,
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm text-muted">
        Rate: <span className="tabular font-semibold text-text">{formatINR(payout.rate)}</span> per unit
      </p>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Quantity (days / units)" htmlFor="po-qty">
          <input id="po-qty" type="number" min={0} step="0.5" className={`${inputClass} tabular`} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        </Field>
        <Field label="Allowance (₹)" htmlFor="po-allow" hint="Travel, food">
          <input id="po-allow" type="number" min={0} className={`${inputClass} tabular`} value={allowance} onChange={(e) => setAllowance(e.target.value)} />
        </Field>
        <Field label="Deductions (₹)" htmlFor="po-ded" hint="Late, damage, TDS">
          <input id="po-ded" type="number" min={0} className={`${inputClass} tabular`} value={deductions} onChange={(e) => setDeductions(e.target.value)} />
        </Field>
      </div>
      <Field label="Reason for deduction" htmlFor="po-dednote">
        <input id="po-dednote" className={inputClass} placeholder="e.g. Reported 2 hours late" value={deductionNote} onChange={(e) => setDeductionNote(e.target.value)} />
      </Field>
      <Field label="Notes" htmlFor="po-notes">
        <textarea id="po-notes" rows={2} className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      <p className="tabular rounded-lg bg-raised px-3 py-2 text-sm">
        Gross {formatINR(gross)} − deductions {formatINR(Number(deductions) || 0)} ={" "}
        <span className="font-bold text-brand-bright">{formatINR(net)}</span>
      </p>
      {error && <p className={errorBox}>{error}</p>}
      <div className="flex justify-end gap-3">
        <button type="button" className={secondaryButton} onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className={primaryButton} disabled={busy}>
          {busy ? "Saving..." : "Save"}
        </button>
      </div>
    </form>
  );
}

export function PayoutEditModal({ payout, onClose, onSaved }: { payout: Payout | null; onClose: () => void; onSaved: () => void }) {
  return (
    <Modal open={!!payout} onClose={onClose} eyebrow="EDIT PAYOUT" title={payout ? payeeName(payout) : ""} width="max-w-lg">
      {payout && <EditForm key={payout._id} payout={payout} onClose={onClose} onSaved={onSaved} />}
    </Modal>
  );
}

// ---------- export approved payouts to a CSV batch (Admin) ----------

function ExportForm({ onClose, onExported }: { onClose: () => void; onExported: () => void }) {
  const [method, setMethod] = useState<PayoutMethod>("UPI");
  const [campaignId, setCampaignId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ code: string; skipped: number } | null>(null);
  const campaigns = useFetch<{ campaigns: Campaign[] }>("/campaigns?limit=100");

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const headers = await downloadFile("post", "/payouts/export", { method, ...(campaignId ? { campaign: campaignId } : {}) }, `payouts-${method}.csv`);
      setDone({ code: headers["x-batch-code"] ?? "", skipped: Number(headers["x-skipped-count"] ?? 0) });
      onExported();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed");
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="space-y-4">
        <p className={successBox}>
          Batch <span className="tabular font-bold">{done.code}</span> downloaded. Its payouts are now marked Exported.
        </p>
        {done.skipped > 0 && (
          <p className="rounded-lg border border-amber-900/60 bg-amber-950/30 px-3 py-2 text-sm text-amber-300">
            {done.skipped} approved payout(s) were left out because the person&apos;s KYC or bank / UPI details aren&apos;t ready.
            Fix those profiles, then export again.
          </p>
        )}
        <p className="text-sm text-muted">
          Send the file to finance. After they pay, record each UTR on the batch page.
        </p>
        <div className="flex justify-end gap-3">
          <button type="button" className={secondaryButton} onClick={onClose}>
            Close
          </button>
          <Link href="/payments/batches" className={primaryButton} onClick={onClose}>
            Open Batches
          </Link>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="rounded-lg border border-amber-900/60 bg-amber-950/30 px-3 py-2 text-xs text-amber-300">
        The file holds full bank account numbers and UPI IDs. Store it safely, share it only with finance, and delete it once paid.
        Every export and download is logged.
      </p>
      <Field label="Payment Method" htmlFor="ex-method" hint="One file per method. Each person goes in the file for the method they prefer.">
        <select id="ex-method" className={inputClass} value={method} onChange={(e) => setMethod(e.target.value as PayoutMethod)}>
          {PAYOUT_METHODS.map((m) => (
            <option key={m} value={m}>
              {m === "UPI" ? "UPI" : "Bank transfer (NEFT)"}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Campaign" htmlFor="ex-campaign">
        <select id="ex-campaign" className={inputClass} value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
          <option value="">All campaigns</option>
          {(campaigns.data?.campaigns ?? []).map((c) => (
            <option key={c._id} value={c._id}>
              {c.name} ({c.code})
            </option>
          ))}
        </select>
      </Field>
      {error && <p className={errorBox}>{error}</p>}
      <div className="flex justify-end gap-3">
        <button type="button" className={secondaryButton} onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className={primaryButton} disabled={busy}>
          {busy ? "Exporting..." : "Export & Download CSV"}
        </button>
      </div>
    </form>
  );
}

export function ExportModal({ open, onClose, onExported }: { open: boolean; onClose: () => void; onExported: () => void }) {
  return (
    <Modal open={open} onClose={onClose} eyebrow="ADMIN ONLY" title="Export Approved Payouts" width="max-w-lg">
      <ExportForm key={open ? "open" : "closed"} onClose={onClose} onExported={onExported} />
    </Modal>
  );
}

// ---------- record one payment: Paid with UTR, or Failed with a reason (Admin) ----------

export const UTR_PATTERN = /^[A-Za-z0-9]{10,22}$/;
const today = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function PaymentForm({ payout, onClose, onSaved }: { payout: Payout; onClose: () => void; onSaved: () => void }) {
  const [result, setResult] = useState<"Paid" | "Failed">("Paid");
  const [utr, setUtr] = useState("");
  const [paidOn, setPaidOn] = useState(today());
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");
    const cleanUtr = utr.trim().toUpperCase();
    if (result === "Paid" && !UTR_PATTERN.test(cleanUtr)) {
      setError("UTR must be 10-22 letters or digits, as shown on the bank statement.");
      return;
    }
    if (result === "Failed" && !reason.trim()) {
      setError("Say why the payment failed.");
      return;
    }
    setBusy(true);
    try {
      await api.post(
        `/payouts/${payout._id}/payment`,
        result === "Paid"
          ? { result, utr: cleanUtr, ...(paidOn && paidOn !== today() ? { paidAt: new Date(`${paidOn}T12:00:00`).toISOString() } : {}) }
          : { result, reason: reason.trim() }
      );
      onSaved();
      onClose();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm text-muted">
        Amount <span className="tabular font-bold text-text">{formatINR(payout.amount)}</span>
        {payout.payeeLabel && <span className="tabular"> • {payout.method} {payout.payeeLabel}</span>}
      </p>
      <div className="grid grid-cols-2 gap-2">
        {(["Paid", "Failed"] as const).map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => setResult(r)}
            className={`rounded-lg border px-3 py-2 text-sm font-semibold transition ${
              result === r
                ? r === "Paid"
                  ? "border-emerald-700 bg-emerald-950/50 text-emerald-400"
                  : "border-red-800 bg-red-950/50 text-red-400"
                : "border-line bg-raised text-muted hover:bg-raised-2"
            }`}
          >
            {r === "Paid" ? "Paid" : "Payment failed"}
          </button>
        ))}
      </div>
      {result === "Paid" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="UTR / reference" htmlFor="pay-utr">
            <input id="pay-utr" className={`${inputClass} tabular uppercase`} placeholder="e.g. 434512345678" value={utr} onChange={(e) => setUtr(e.target.value)} autoFocus />
          </Field>
          <Field label="Paid on" htmlFor="pay-date">
            <input id="pay-date" type="date" max={today()} className={inputClass} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
          </Field>
        </div>
      ) : (
        <Field label="Why did it fail?" htmlFor="pay-reason" hint="It goes back to Failed; fix the payee's details, then re-approve it.">
          <input id="pay-reason" className={inputClass} placeholder="e.g. Invalid UPI ID / account closed" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      )}
      {error && <p className={errorBox}>{error}</p>}
      <div className="flex justify-end gap-3">
        <button type="button" className={secondaryButton} onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className={primaryButton} disabled={busy}>
          {busy ? "Saving..." : "Save"}
        </button>
      </div>
    </form>
  );
}

export function RecordPaymentModal({ payout, onClose, onSaved }: { payout: Payout | null; onClose: () => void; onSaved: () => void }) {
  return (
    <Modal open={!!payout} onClose={onClose} eyebrow="RECORD PAYMENT" title={payout ? payeeName(payout) : ""} width="max-w-lg">
      {payout && <PaymentForm key={payout._id} payout={payout} onClose={onClose} onSaved={onSaved} />}
    </Modal>
  );
}

// ---------- import many UTRs at once from finance's sheet (Admin) ----------

type PaymentRow = { payoutId: string; utr: string; paidAt?: string } | { payoutId: string; failed: true; reason: string };
type ParsedLine = { line: number; row?: PaymentRow; problem?: string };

const OBJECT_ID = /^[a-f0-9]{24}$/i;
const DATE_ISO = /^\d{4}-\d{2}-\d{2}$/;
const DATE_IN = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/; // 16/12/2026 or 16-12-2026 (day first)

const toPaidAt = (value: string): string | null | undefined => {
  if (!value) return undefined;
  let iso = "";
  if (DATE_ISO.test(value)) iso = value;
  else {
    const m = DATE_IN.exec(value);
    if (m) iso = `${m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
  }
  const date = iso ? new Date(`${iso}T12:00:00`) : null;
  // Reject dates like 31/02 that JavaScript would quietly roll into March
  const valid = date && !Number.isNaN(date.getTime()) && date.getDate() === Number(iso.slice(8, 10));
  return valid ? date.toISOString() : null;
};

// Splits one CSV / spreadsheet line on commas or tabs, honouring "quoted, values"
const splitLine = (line: string): string[] => {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = !quoted;
    } else if ((ch === "," || ch === "\t") && !quoted) {
      cells.push(cell.trim());
      cell = "";
    } else cell += ch;
  }
  cells.push(cell.trim());
  return cells;
};

// Each line: PayoutID, UTR, date(optional)   or   PayoutID, FAILED, reason
// Lines without a payout ID (headers, totals, blanks) are ignored.
export const parsePaymentLines = (text: string): ParsedLine[] => {
  const out: ParsedLine[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const cells = splitLine(raw.replace(/^﻿/, ""));
    const id = cells[0] ?? "";
    if (!OBJECT_ID.test(id)) return;
    const second = (cells[1] ?? "").toUpperCase();
    const line = index + 1;
    if (second === "FAILED" || second === "FAIL") {
      const reason = cells.slice(2).join(", ").trim();
      out.push(reason ? { line, row: { payoutId: id, failed: true, reason } } : { line, problem: "Failed row needs a reason" });
      return;
    }
    if (!UTR_PATTERN.test(second)) {
      out.push({ line, problem: second ? `"${cells[1]}" isn't a valid UTR` : "No UTR" });
      return;
    }
    const paidAt = toPaidAt(cells[2] ?? "");
    if (paidAt === null) {
      out.push({ line, problem: `Can't read date "${cells[2]}" (use YYYY-MM-DD or DD/MM/YYYY)` });
      return;
    }
    out.push({ line, row: { payoutId: id, utr: second, ...(paidAt ? { paidAt } : {}) } });
  });
  return out;
};

function ImportForm({ batchId, onClose, onSaved }: { batchId: string; onClose: () => void; onSaved: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ message: string; failed: { payoutId: unknown; message: string }[] } | null>(null);

  const parsed = parsePaymentLines(text);
  const rows = parsed.flatMap((p) => (p.row ? [p.row] : []));
  const problems = parsed.filter((p) => p.problem);

  const loadFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 2_000_000) {
      setError("That file is too big. Save the sheet as CSV first.");
      return;
    }
    setText(await file.text());
    setResult(null);
  };

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");
    if (rows.length === 0) {
      setError("No rows to record. Each line needs a payout ID and a UTR.");
      return;
    }
    setBusy(true);
    try {
      const res = await api.post<{ message: string; recorded: number; failed: { payoutId: unknown; message: string }[] }>(
        `/payouts/batches/${batchId}/payments`,
        { rows }
      );
      setResult(res.data);
      if (res.data.failed.length === 0) setText("");
      onSaved();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm text-muted">
        Paste rows from finance&apos;s sheet, or pick the CSV. Keep the <span className="font-semibold text-text">Payout ID</span> column from
        the bank file first, then the UTR, then the date (optional). For a failed payment write <span className="tabular">FAILED</span> and
        the reason instead of the UTR.
      </p>
      <pre className="tabular overflow-x-auto rounded-lg bg-raised px-3 py-2 text-xs text-muted">
        {"6762a1f0c2b9e5a1d4f0a111, 434512345678, 2026-12-16\n6762a1f0c2b9e5a1d4f0a112, FAILED, Invalid UPI ID"}
      </pre>
      <Field label="Rows" htmlFor="imp-text">
        <textarea
          id="imp-text"
          rows={8}
          className={`${inputClass} tabular text-xs`}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setResult(null);
          }}
        />
      </Field>
      <input
        type="file"
        accept=".csv,.tsv,.txt,text/csv,text/plain"
        className="block text-xs text-muted file:mr-3 file:rounded-md file:border file:border-line file:bg-raised file:px-2.5 file:py-1.5 file:text-xs file:font-semibold file:text-text"
        onChange={(e) => {
          void loadFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {text.trim() && (
        <p className="text-sm">
          <span className="font-semibold">{rows.length}</span> row{rows.length === 1 ? "" : "s"} ready
          {problems.length > 0 && <span className="text-amber-400"> • {problems.length} skipped</span>}
        </p>
      )}
      {problems.length > 0 && (
        <ul className="max-h-28 space-y-0.5 overflow-y-auto text-xs text-amber-400">
          {problems.map((p) => (
            <li key={p.line}>
              Line {p.line}: {p.problem}
            </li>
          ))}
        </ul>
      )}
      {result && (
        <div className={result.failed.length ? errorBox : successBox}>
          <p>{result.message}.</p>
          {result.failed.map((f, i) => (
            <p key={i} className="text-xs">
              {String(f.payoutId)}: {f.message}
            </p>
          ))}
        </div>
      )}
      {error && <p className={errorBox}>{error}</p>}
      <div className="flex justify-end gap-3">
        <button type="button" className={secondaryButton} onClick={onClose}>
          Close
        </button>
        <button type="submit" className={primaryButton} disabled={busy || rows.length === 0}>
          {busy ? "Saving..." : `Record ${rows.length || ""} payment${rows.length === 1 ? "" : "s"}`}
        </button>
      </div>
    </form>
  );
}

export function ImportPaymentsModal({ batchId, open, onClose, onSaved }: { batchId: string; open: boolean; onClose: () => void; onSaved: () => void }) {
  return (
    <Modal open={open} onClose={onClose} eyebrow="IMPORT UTRS" title="Record payments from the bank sheet" width="max-w-2xl">
      {open && <ImportForm batchId={batchId} onClose={onClose} onSaved={onSaved} />}
    </Modal>
  );
}
