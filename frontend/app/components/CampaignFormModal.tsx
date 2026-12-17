"use client";

import { useState, type FormEvent } from "react";
import Modal from "./Modal";
import Field from "./Field";
import { errorBox, inputClass, primaryButton, secondaryButton } from "./ui";
import { api, getErrorMessage } from "../lib/api";
import { toDateInput } from "../lib/format";
import {
  CAMPAIGN_TIERS,
  CAMPAIGN_TIER_LABELS,
  CREW_ROLES,
  CREW_ROLE_LABELS,
  DEFAULT_CREW_TEMPLATE,
  INDIAN_STATES,
  type Campaign,
  type CampaignTier,
  type CrewRole,
} from "../lib/types";

interface Props {
  open: boolean;
  campaign?: Campaign | null; // given = edit, missing = create
  onClose: () => void;
  onSaved: (campaign: Campaign) => void;
}

const isDefaultTemplate = (crew: { role: CrewRole; count: number }[]): boolean =>
  DEFAULT_CREW_TEMPLATE.every((slot) => crew.find((c) => c.role === slot.role)?.count === slot.count) &&
  crew.length === DEFAULT_CREW_TEMPLATE.length;

function CampaignForm({ campaign, onClose, onSaved }: Omit<Props, "open">) {
  const editing = !!campaign;

  const [name, setName] = useState(campaign?.name ?? "");
  const [code, setCode] = useState(campaign?.code ?? "");
  const [brand, setBrand] = useState(campaign?.brand ?? "");
  const [tier, setTier] = useState<CampaignTier>(campaign?.tier ?? "Both");
  const [startDate, setStartDate] = useState(campaign ? toDateInput(campaign.startDate) : "");
  const [endDate, setEndDate] = useState(campaign ? toDateInput(campaign.endDate) : "");
  const [budget, setBudget] = useState(campaign ? String(campaign.budgetAllocated) : "");
  const [states, setStates] = useState<string[]>(campaign?.targetStates ?? []);
  const [useDefaultCrew, setUseDefaultCrew] = useState(campaign ? isDefaultTemplate(campaign.crewTemplate) : true);
  const [crew, setCrew] = useState<Record<CrewRole, number>>(() => {
    const source = campaign?.crewTemplate ?? DEFAULT_CREW_TEMPLATE;
    return Object.fromEntries(CREW_ROLES.map((role) => [role, source.find((s) => s.role === role)?.count ?? 0])) as Record<
      CrewRole,
      number
    >;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const toggleState = (code: string) =>
    setStates((prev) => (prev.includes(code) ? prev.filter((s) => s !== code) : [...prev, code]));

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");

    if (!name.trim() || !code.trim() || !brand.trim() || !startDate || !endDate || !budget.trim()) {
      setError("Please fill in every field.");
      return;
    }

    const crewTemplate = CREW_ROLES.filter((role) => crew[role] > 0).map((role) => ({ role, count: crew[role] }));
    if (!useDefaultCrew && crewTemplate.length === 0) {
      setError("Add at least one crew role.");
      return;
    }

    const body: Record<string, unknown> = {
      name,
      code,
      brand,
      tier,
      startDate,
      endDate,
      budgetAllocated: budget,
      targetStates: states,
    };
    if (editing) body.crewTemplate = useDefaultCrew ? DEFAULT_CREW_TEMPLATE : crewTemplate;
    else if (useDefaultCrew) body.useDefaultCrew = true;
    else Object.assign(body, { useDefaultCrew: false, crewTemplate });

    setBusy(true);
    try {
      const res = editing
        ? await api.patch<{ campaign: Campaign }>(`/campaigns/${campaign._id}`, body)
        : await api.post<{ campaign: Campaign }>("/campaigns", body);
      onSaved(res.data.campaign);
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
        <Field label="Campaign Name" htmlFor="c-name" className="sm:col-span-2">
          <input id="c-name" className={inputClass} placeholder="e.g. Thums Up Campus Tour" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Brand Client" htmlFor="c-brand">
          <input id="c-brand" className={inputClass} placeholder="e.g. Thums Up" value={brand} onChange={(e) => setBrand(e.target.value)} />
        </Field>
        <Field label="Campaign Code" htmlFor="c-code" hint="Short ID shown on cards">
          <input id="c-code" className={`${inputClass} uppercase`} placeholder="TU-2026" value={code} onChange={(e) => setCode(e.target.value)} />
        </Field>
        <Field label="Campus Tier" htmlFor="c-tier">
          <select id="c-tier" className={inputClass} value={tier} onChange={(e) => setTier(e.target.value as CampaignTier)}>
            {CAMPAIGN_TIERS.map((t) => (
              <option key={t} value={t}>
                {CAMPAIGN_TIER_LABELS[t]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Total Budget (₹)" htmlFor="c-budget">
          <input id="c-budget" inputMode="numeric" className={`${inputClass} tabular`} placeholder="15,00,000" value={budget} onChange={(e) => setBudget(e.target.value)} />
        </Field>
        <Field label="Start Date" htmlFor="c-start">
          <input id="c-start" type="date" className={inputClass} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </Field>
        <Field label="End Date" htmlFor="c-end">
          <input id="c-end" type="date" className={inputClass} value={endDate} min={startDate || undefined} onChange={(e) => setEndDate(e.target.value)} />
        </Field>
      </div>

      <Field label={`Target States (${states.length} selected)`}>
        <div className="flex flex-wrap gap-1.5">
          {INDIAN_STATES.map((s) => {
            const on = states.includes(s.code);
            return (
              <button
                key={s.code}
                type="button"
                title={s.name}
                onClick={() => toggleState(s.code)}
                className={`rounded-md border px-2 py-1 text-xs font-semibold transition ${
                  on ? "border-brand bg-brand/15 text-brand-bright" : "border-line text-muted hover:text-text"
                }`}
              >
                {s.code}
              </button>
            );
          })}
        </div>
      </Field>

      <div className="rounded-lg border border-line bg-raised/50 p-4">
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={useDefaultCrew}
            onChange={(e) => setUseDefaultCrew(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-brand"
          />
          <span>
            Use the 6-Role Standard Crew Template
            <span className="block text-xs text-muted">1 Lead, 1 Ground Manager, 1 Video, 1 Photo, 2 Sampling</span>
          </span>
        </label>

        {!useDefaultCrew && (
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {CREW_ROLES.map((role) => (
              <label key={role} className="flex items-center justify-between gap-3 text-sm">
                <span className="text-muted">{CREW_ROLE_LABELS[role]}</span>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={crew[role]}
                  onChange={(e) => setCrew((prev) => ({ ...prev, [role]: Math.max(0, Number(e.target.value) || 0) }))}
                  className={`${inputClass} tabular w-20 py-1.5`}
                />
              </label>
            ))}
          </div>
        )}
      </div>

      {error && <p className={errorBox}>{error}</p>}

      <div className="flex justify-end gap-3 pt-2">
        <button type="button" onClick={onClose} className={secondaryButton}>
          Cancel
        </button>
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? "Saving..." : editing ? "Save Changes" : "Launch Campaign"}
        </button>
      </div>
    </form>
  );
}

export default function CampaignFormModal({ open, campaign, onClose, onSaved }: Props) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      eyebrow={campaign ? "EDIT CAMPAIGN" : "NEW CAMPAIGN"}
      title={campaign ? campaign.name : "Create New Campaign"}
      width="max-w-2xl"
    >
      {/* key resets the form each time it opens */}
      <CampaignForm key={campaign?._id ?? "new"} campaign={campaign ?? null} onClose={onClose} onSaved={onSaved} />
    </Modal>
  );
}
