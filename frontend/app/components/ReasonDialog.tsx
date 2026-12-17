"use client";

import { useState, type FormEvent } from "react";
import Modal from "./Modal";
import Field from "./Field";
import { dangerButton, errorBox, inputClass, secondaryButton } from "./ui";
import { getErrorMessage } from "../lib/api";

// A confirm dialog that asks for a reason, e.g. cancelling crew or rejecting a proof
function ReasonForm({
  label,
  placeholder,
  required,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  label: string;
  placeholder?: string;
  required: boolean;
  confirmLabel: string;
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onConfirm(reason.trim());
      onClose();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label={required ? label : `${label} (optional)`} htmlFor="reason-text">
        <textarea id="reason-text" rows={3} className={inputClass} placeholder={placeholder} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      {error && <p className={errorBox}>{error}</p>}
      <div className="flex justify-end gap-3">
        <button type="button" className={secondaryButton} onClick={onClose}>
          Back
        </button>
        <button type="submit" className={dangerButton} disabled={busy || (required && !reason.trim())}>
          {busy ? "Saving..." : confirmLabel}
        </button>
      </div>
    </form>
  );
}

export default function ReasonDialog({
  open,
  title,
  label = "Reason",
  placeholder,
  required = true,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  label?: string;
  placeholder?: string;
  required?: boolean;
  confirmLabel: string;
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
}) {
  return (
    <Modal open={open} title={title} onClose={onClose} width="max-w-md">
      {/* key: start with an empty box each time it opens */}
      <ReasonForm
        key={open ? title : "closed"}
        label={label}
        placeholder={placeholder}
        required={required}
        confirmLabel={confirmLabel}
        onConfirm={onConfirm}
        onClose={onClose}
      />
    </Modal>
  );
}
