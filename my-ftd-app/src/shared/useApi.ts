// ---------------------------------------------------------------------------
// useApi.ts
// Loads one GET endpoint into React state (registry lists, character lists,
// a single record). Uses api() so the server's message reaches `error`.
// Pass null as the url to skip loading; bump refreshKey to reload.
// ---------------------------------------------------------------------------

import { useEffect, useState } from "react";
import { api, errorText } from "./api";

export function useApi<T>(url: string | null, initial: T, refreshKey = 0) {
  const [data, setData] = useState<T>(initial);
  const [loading, setLoading] = useState(url !== null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (url === null) { setLoading(false); return; }
    let cancelled = false;
    setLoading(true);
    api<T>(url)
      .then((d) => { if (!cancelled) { setData(d); setError(null); } })
      .catch((e) => { if (!cancelled) setError(errorText(e, "Couldn't load from the server.")); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [url, refreshKey]);

  return { data, setData, loading, error };
}
