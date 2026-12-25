// ---------------------------------------------------------------------------
// useNotice.ts
// The short message at the bottom of the board: amber for a rule refusing
// something, red for a real error. It goes away after a few seconds.
// ---------------------------------------------------------------------------

import { useCallback, useEffect, useState } from "react";

export interface Notice {
  text: string;
  tone: "warn" | "error";
  key: number;      // forces a fresh element (and timer) for repeat messages
}

export type Notify = (text: string, tone?: Notice["tone"]) => void;

export function useNotice(): [Notice | null, Notify] {
  const [notice, setNotice] = useState<Notice | null>(null);
  const notify = useCallback<Notify>((text, tone = "error") => setNotice({ text, tone, key: Date.now() }), []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  return [notice, notify];
}
