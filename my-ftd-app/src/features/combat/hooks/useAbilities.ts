// ---------------------------------------------------------------------------
// useAbilities.ts
// Units' skills and jutsu with their combat profiles (GET .../abilities),
// loaded once per unit and kept for the rest of the visit.
// ---------------------------------------------------------------------------

import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText } from "../../../shared/api";
import type { EntityAbilities } from "../lib/types";

export interface AbilityLoader {
  load: (entityId: string) => Promise<EntityAbilities>;
  loaded: (entityId: string) => EntityAbilities | null;
}

export function useAbilityLoader(sessionId: string | undefined): AbilityLoader {
  const cache = useRef(new Map<string, EntityAbilities>());
  const loaded = useCallback((entityId: string) => cache.current.get(entityId) ?? null, []);
  const load = useCallback(async (entityId: string) => {
    const known = cache.current.get(entityId);
    if (known) return known;
    const data = await api<EntityAbilities>(`/api/combat/${sessionId}/entities/${entityId}/abilities`, { fallback: "Couldn't load skills." });
    cache.current.set(entityId, data);
    return data;
  }, [sessionId]);
  return { load, loaded };
}

/** One unit's abilities; both null while they load. */
export function useUnitAbilities({ load, loaded }: AbilityLoader, entityId: string | null) {
  const [result, setResult] = useState<{ entityId: string; data: EntityAbilities | null; error: string | null } | null>(null);

  useEffect(() => {
    setResult(null);
    if (!entityId || loaded(entityId)) return;
    let cancelled = false;
    load(entityId)
      .then(data => { if (!cancelled) setResult({ entityId, data, error: null }); })
      .catch(err => { if (!cancelled) setResult({ entityId, data: null, error: errorText(err, "Couldn't load skills.") }); });
    return () => { cancelled = true; };
  }, [entityId, load, loaded]);

  const current = result?.entityId === entityId ? result : null;
  return { data: current?.data ?? (entityId ? loaded(entityId) : null), error: current?.error ?? null };
}
