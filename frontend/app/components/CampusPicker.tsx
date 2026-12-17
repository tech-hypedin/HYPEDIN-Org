"use client";

import { useState } from "react";
import { useFetch } from "../lib/useFetch";
import { useDebounce } from "../lib/useDebounce";
import { withQuery } from "../lib/api";
import type { CampusSummary } from "../lib/types";
import { inputClass } from "./ui";

// Search box + dropdown of campuses, using GET /campuses/options
export default function CampusPicker({
  id,
  value,
  initial,
  onChange,
}: {
  id?: string;
  value: string;
  initial?: CampusSummary | null; // the current campus when editing
  onChange: (campusId: string) => void;
}) {
  const [search, setSearch] = useState("");
  const debounced = useDebounce(search);
  const { data, loading } = useFetch<{ campuses: CampusSummary[] }>(withQuery("/campuses/options", { search: debounced }));

  const options = data?.campuses ?? [];
  // Keep the selected campus in the list even if the search hides it
  const withCurrent = initial && !options.some((c) => c._id === initial._id) ? [initial, ...options] : options;

  return (
    <div className="space-y-2">
      <input
        type="search"
        placeholder="Search college or city..."
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className={`${inputClass} py-2`}
      />
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={inputClass}>
        <option value="">{loading ? "Loading..." : withCurrent.length ? "Select a campus" : "No campuses found"}</option>
        {withCurrent.map((c) => (
          <option key={c._id} value={c._id}>
            {c.name} — {c.city}
          </option>
        ))}
      </select>
    </div>
  );
}
