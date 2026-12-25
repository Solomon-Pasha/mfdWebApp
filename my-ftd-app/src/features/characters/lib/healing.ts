// ---------------------------------------------------------------------------
// healing.ts
// How long a Consequence takes to heal, as the sheet describes it (rules:
// Consequences and Injury — the Time to Heal table; Healing — about 400 /
// 2,800 / 44,800 shifts). Display text only: nothing here heals anything.
// Medical care changes the rate and in-game time is not real time, so no
// healed-by date is calculated. Mirrors Consequences.HealShifts in
// Models/Character.cs.
// ---------------------------------------------------------------------------

// A Map, not an object: a plain object would also answer to keys such as
// "constructor" inherited from Object.prototype.
const HEAL_TIME = new Map<string, string>([
  ["Mild", "about a day (400 shifts)"],
  ["Moderate", "about a week (2,800 shifts)"],
  ["Severe", "months (44,800 shifts)"],
]);

/** "about a day (400 shifts)" for a known severity; null for anything else. */
export function healTimeText(severity: string): string | null {
  return HEAL_TIME.get(severity) ?? null;
}

/** "taken 12 Mar 2026" from a stored timestamp; null if missing or not a date. */
export function takenOnText(appliedAt: string | null | undefined): string | null {
  if (!appliedAt) return null;
  const d = new Date(appliedAt);
  if (Number.isNaN(d.getTime())) return null;
  return `taken ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`;
}
