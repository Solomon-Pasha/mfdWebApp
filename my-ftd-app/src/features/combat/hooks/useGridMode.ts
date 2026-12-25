// ---------------------------------------------------------------------------
// useGridMode.ts
// The grid movement switch: header button or G, remembered in the browser.
// ---------------------------------------------------------------------------

import { useEffect, useState } from "react";

const STORAGE_KEY = "combat.gridMovement";

export function useGridMode(): [boolean, () => void] {
  const [on, setOn] = useState<boolean>(() => {
    try { return localStorage.getItem(STORAGE_KEY) === "1"; } catch { return false; }
  });

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, on ? "1" : "0"); } catch { /* ignore */ }
  }, [on]);

  // Ignored while typing in a field
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "g" || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      setOn(g => !g);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return [on, () => setOn(g => !g)];
}
