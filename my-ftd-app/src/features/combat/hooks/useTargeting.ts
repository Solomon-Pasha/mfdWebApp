// ---------------------------------------------------------------------------
// useTargeting.ts
// Targeting mode and the roll / cast dialog it leads to. The rules for what
// can be picked are in lib/targeting.ts. Escape cancels.
// ---------------------------------------------------------------------------

import { useEffect, useMemo, useState } from "react";
import type { AbilityItem } from "../lib/abilities";
import {
  beginTargeting, pickArea, pickUnit, pickZone, reachableZones, type AbilityDialog, type Pick, type Targeting,
} from "../lib/targeting";
import type { CombatSession } from "../lib/types";
import type { Notify } from "./useNotice";

export function useTargeting(session: CombatSession | null, notify: Notify) {
  const [targeting, setTargeting] = useState<Targeting | null>(null);
  const [dialog, setDialog]       = useState<AbilityDialog | null>(null);

  /** Zones to tint: what the ability can reach. */
  const reach = useMemo(
    () => (targeting && session ? reachableZones(session, targeting) : []),
    [targeting, session]);

  useEffect(() => {
    if (!targeting) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setTargeting(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [targeting]);

  function start(entityId: string, item: AbilityItem, maneuver: boolean, buff = false) {
    if (!session) return;
    const next = beginTargeting(session, entityId, item, maneuver, buff);
    setTargeting("targeting" in next ? next.targeting : null);
    if ("dialog" in next) setDialog(next.dialog);
  }

  /** A refused pick stays in targeting mode, so another can be made. */
  function pick(choose: (session: CombatSession, targeting: Targeting) => Pick) {
    const picked = session && targeting ? choose(session, targeting) : null;
    if (!picked) return;
    if ("warn" in picked) { notify(picked.warn, "warn"); return; }
    setTargeting(null);
    setDialog(picked.dialog);
  }

  return {
    targeting, reach, dialog, start,
    cancel: () => setTargeting(null),
    closeDialog: () => setDialog(null),
    pickUnit: (unitId: string) => pick((s, t) => pickUnit(s, t, unitId)),
    pickArea: (zoneId: string, unitId: string | null) => pick((s, t) => pickArea(s, t, zoneId, unitId)),
    pickZone: (zoneId: string) => pick((s, t) => pickZone(s, t, zoneId)),
  };
}
