// ---------------------------------------------------------------------------
// features/combat/lib/rejuvenation.ts
// Rapid Rejuvenation's arithmetic for the heal dialog (known-jutsu.md, "Rapid
// Rejuvenation"): TN = 10 × the ally's physical stress, and each step down
// costs shifts equal to the stress it leaves. Mirrors the server's
// Combat/Rejuvenation.cs; the server decides, this previews.
// ---------------------------------------------------------------------------

import type { AbilityRef } from "./types";

export function rejuvenationTn(stress: number): number {
  return 10 * stress;
}

/** How far `shifts` of success lower `stress`. A step from s to s−1 costs s shifts. */
export function rejuvenationSteps(stress: number, shifts: number): { cleared: number; spent: number; unspent: number } {
  let s = stress;
  let left = shifts;
  let cleared = 0;
  let spent = 0;
  while (s > 0 && left >= s) {
    left -= s;
    spent += s;
    s -= 1;
    cleared += 1;
  }
  return { cleared, spent, unspent: shifts - spent };
}

/** POST .../rejuvenate body (mirrors RejuvenateRequest in CombatDtos.cs). */
export interface RejuvenateBody {
  ability: AbilityRef;
  targetEntityId: string;
  modifier: number;
  healerInvokes: { aspectId?: string; sheetAspect?: string }[];
  healerConsequences: string[];
}

/** What the server answers (the log has the itemised roll). */
export interface RejuvenateResult {
  total: number;
  tn: number;
  success: boolean;
  shifts: number;
  cleared: number;
  spent: number;
  stress: number;
  targetLostStandard: boolean;
}
