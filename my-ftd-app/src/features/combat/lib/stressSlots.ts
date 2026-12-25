// ---------------------------------------------------------------------------
// features/combat/lib/stressSlots.ts
// Which Mild consequence rows the stress dialog offers on one track. A track
// has its Mild slots in total (rules: Stress Tracks table: 1, or 2 at key
// skill 60+ …); the ones already in use are shown disabled, the rest can be
// taken. Moderate and Severe stay one row each, handled in StressDialog.
// Pure, so the rule can be tested (tests/stressSlots.test.ts).
// ---------------------------------------------------------------------------

/** One entry per Mild slot on the track: true when that slot is free. Used
 *  slots come first, so with one slot this is the single row the dialog has
 *  always shown. Never fewer than one row. */
export function mildRowStates(mildSlots: number, mildUsed: number): boolean[] {
  const slots = Math.max(1, Math.floor(mildSlots));
  const used = Math.max(0, Math.floor(mildUsed));
  return Array.from({ length: slots }, (_, i) => i >= used);
}
