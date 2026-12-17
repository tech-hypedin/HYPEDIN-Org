"use client";

import { useCallback, useEffect, useState } from "react";
import { api, getErrorMessage } from "./api";

interface FetchState<T> {
  data: T | null;
  error: string;
  loading: boolean;
  reload: () => void;
}

// GETs `path` whenever it changes. Pass null to skip.
export function useFetch<T>(path: string | null): FetchState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(path !== null);
  const [version, setVersion] = useState<number>(0);

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (path === null) return;
    let cancelled = false;

    const run = async () => {
      setLoading(true);
      setError("");
      try {
        const res = await api.get<T>(path);
        if (!cancelled) setData(res.data);
      } catch (err) {
        if (!cancelled) setError(getErrorMessage(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [path, version]);

  return { data, error, loading, reload };
}
