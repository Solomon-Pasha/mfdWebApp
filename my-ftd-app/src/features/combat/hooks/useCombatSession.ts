// ---------------------------------------------------------------------------
// useCombatSession.ts
// The fight being shown, and the two ways the board changes it. Both fetch
// the session again afterwards, whether or not the server agreed:
//   act      buttons and moves — a refusal becomes a notice
//   submit   dialogs — a refusal is thrown, and the dialog shows it
// ---------------------------------------------------------------------------

import { useCallback, useEffect, useState } from "react";
import { api, errorText, noticeTone } from "../../../shared/api";
import type { CombatSession } from "../lib/types";
import type { Notify } from "./useNotice";

export function useCombatSession(id: string | undefined, notify: Notify) {
  const [session, setSession] = useState<CombatSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    api<CombatSession>(`/api/combat/${id}`, { fallback: "Session not found." })
      .then(data => { setSession(data); setLoading(false); })
      .catch(err => { setError(errorText(err, "Failed to load session.")); setLoading(false); });
  }, [id]);

  const refresh = useCallback(async () => {
    if (!id) return;
    const data = await api<CombatSession>(`/api/combat/${id}`).catch(() => null);
    if (data) setSession(data);
  }, [id]);

  /** Returns whether it worked; `fallback` is shown if the server gives no reason. */
  const act = useCallback(async (method: string, path: string, fallback: string, body?: unknown): Promise<boolean> => {
    try {
      await api(`/api/combat/${id}${path}`, { method, body, fallback });
      return true;
    } catch (err) {
      notify(errorText(err, fallback), noticeTone(err));
      return false;
    } finally {
      await refresh();
    }
  }, [id, refresh, notify]);

  const submit = useCallback(async <T = unknown>(path: string, body: unknown): Promise<T> => {
    try {
      return await api<T>(`/api/combat/${id}${path}`, { method: "POST", body, fallback: "Request failed." });
    } finally {
      await refresh();
    }
  }, [id, refresh]);

  return { session, loading, error, setError, act, submit };
}
