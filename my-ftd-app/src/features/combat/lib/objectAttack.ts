// ---------------------------------------------------------------------------
// features/combat/lib/objectAttack.ts
// Decisions for the object attack dialog (rules: Attacking Objects): which
// object to show, whether it still stands, and whether Attack may be pressed.
// The dialog keeps the object it opened with, so its result stays on screen
// after a hit destroys it. Pure, so the rules are tested (tests/objectAttack.test.ts).
// ---------------------------------------------------------------------------

import type { AbilityProfile } from "./types";
import { asksSource } from "../panels/AdvOptions";

/** live: the object still stands. gone-before-roll: it was broken (by someone
 *  else, or the GM) before the player rolled. gone-by-roll: this roll broke it. */
export type ObjectAttackState = "live" | "gone-before-roll" | "gone-by-roll";

/** The object to show: the live one while it stands, else the last one seen,
 *  so a destroying hit keeps its result on screen. */
export function objectToShow<T>(live: T | null, lastSeen: T): T {
  return live ?? lastSeen;
}

/** Where the object stands. A gone object counts as broken by the roll once a
 *  roll has started, because the session refreshes before the result arrives. */
export function objectAttackState(stillThere: boolean, rollStarted: boolean): ObjectAttackState {
  if (stillThere) return "live";
  return rollStarted ? "gone-by-roll" : "gone-before-roll";
}

/** What to say when there is nothing left to attack; null when the result speaks. */
export function objectGoneText(state: ObjectAttackState, name: string): string | null {
  return state === "gone-before-roll" ? `${name} was broken before the roll; there's nothing to attack.` : null;
}

/** Attack may be pressed only against a live object, before any roll, when the
 *  other checks (range, chakra, fate points) pass. */
export function mayAttackObject(state: ObjectAttackState, rollStarted: boolean, otherChecksPass: boolean): boolean {
  return state === "live" && !rollStarted && otherChecksPass;
}

/** Choices that belong to one ability: switching ability resets the effect to
 *  the new ability's minimum, drops invokes and the condition, and keeps the
 *  elemental source only if the new ability asks for one. */
export function resetForAbility(p: AbilityProfile, source: boolean): { effect: number; source: boolean; condition: false; clearInvokes: true } {
  return { effect: p.minEffect ?? 1, source: source && asksSource(p), condition: false, clearInvokes: true };
}
