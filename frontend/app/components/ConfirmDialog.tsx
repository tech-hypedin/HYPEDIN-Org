"use client";

import { useState } from "react";
import Modal from "./Modal";
import { dangerButton, errorBox, primaryButton, secondaryButton } from "./ui";
import { getErrorMessage } from "../lib/api";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}

// "Are you sure?" box. Shows the backend's error if the action fails.
export default function ConfirmDialog({ open, title, message, confirmLabel, danger, onConfirm, onClose }: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const close = () => {
    setError("");
    onClose();
  };

  const confirm = async () => {
    setBusy(true);
    setError("");
    try {
      await onConfirm();
      close();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} title={title} onClose={close} width="max-w-md">
      <p className="text-sm text-muted">{message}</p>
      {error && <p className={`${errorBox} mt-4`}>{error}</p>}
      <div className="mt-6 flex justify-end gap-3">
        <button type="button" onClick={close} className={secondaryButton}>
          Cancel
        </button>
        <button type="button" onClick={confirm} disabled={busy} className={danger ? dangerButton : primaryButton}>
          {busy ? "Working..." : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
