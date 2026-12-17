"use client";

import { useState, type FormEvent } from "react";
import { useAuth } from "../../context/AuthContext";
import { api, getErrorMessage } from "../../lib/api";
import { formatDateTime } from "../../lib/format";
import PageHeader from "../../components/PageHeader";
import Field from "../../components/Field";
import { cardClass, errorBox, inputClass, primaryButton, successBox } from "../../components/ui";

export default function SettingsPage() {
  const { user } = useAuth();

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");
    setSuccess("");

    if (!currentPassword || !newPassword) {
      setError("Fill in both passwords.");
      return;
    }
    if (newPassword.length < 6) {
      setError("New password must be at least 6 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("The new passwords don't match.");
      return;
    }

    setBusy(true);
    try {
      const res = await api.patch<{ message: string }>("/auth/change-password", { currentPassword, newPassword });
      setSuccess(res.data.message);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Settings" subtitle="Your account and password." />

      <div className="grid max-w-4xl gap-4 lg:grid-cols-2">
        <section className={`${cardClass} p-5`}>
          <h2 className="mb-4 font-bold">Account</h2>
          <dl className="space-y-3 text-sm">
            {[
              ["Name", user?.name],
              ["Role", user?.role],
              ["Email", user?.email],
              ["Phone", user?.phoneNumber],
              ["Last login", formatDateTime(user?.lastLoginAt)],
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4">
                <dt className="text-muted">{label}</dt>
                <dd className="text-right font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className={`${cardClass} p-5`}>
          <h2 className="mb-4 font-bold">Change Password</h2>
          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <Field label="Current Password" htmlFor="s-current">
              <input id="s-current" type="password" autoComplete="current-password" className={inputClass} value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} />
            </Field>
            <Field label="New Password" htmlFor="s-new" hint="At least 6 characters">
              <input id="s-new" type="password" autoComplete="new-password" className={inputClass} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
            </Field>
            <Field label="Confirm New Password" htmlFor="s-confirm">
              <input id="s-confirm" type="password" autoComplete="new-password" className={inputClass} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
            </Field>

            {error && <p className={errorBox}>{error}</p>}
            {success && <p className={successBox}>{success}</p>}

            <button type="submit" disabled={busy} className={primaryButton}>
              {busy ? "Saving..." : "Change Password"}
            </button>
          </form>
        </section>
      </div>
    </>
  );
}
