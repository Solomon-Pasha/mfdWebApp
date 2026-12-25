// ---------------------------------------------------------------------------
// features/combat/lib/fatePoints.ts
// The Fate Points a fight with meaningful stakes earns (rules.md, "Fate
// Points from Conflicts"): 1 per Consequence taken in the fight, not the
// ones the sheet came in with, and 1 more for a winner. Mirrors
// FatePointAward in Controllers/CombatController.Results.cs. The server
// makes the real award on save; this only previews it.
// ---------------------------------------------------------------------------

export interface FateAward {
  /** Consequences taken in this fight. */
  newConsequences: number;
  /** 1 for a winner, else 0. */
  victory: number;
  /** Fate Points earned in total. */
  points: number;
}

export function fateAward(consequences: { fromSheet: boolean; afterFight?: boolean }[], won: boolean): FateAward {
  // Not from the sheet, and not added after the fight (Borrowed Energy came after the conflict)
  const newConsequences = consequences.filter((c) => !c.fromSheet && !c.afterFight).length;
  const victory = won ? 1 : 0;
  return { newConsequences, victory, points: newConsequences + victory };
}

/** "2 Consequences, 1 victory", the wording the fight log uses. Empty when nothing is earned. */
export function fateAwardText(award: FateAward): string {
  const parts: string[] = [];
  if (award.newConsequences > 0) {
    parts.push(`${award.newConsequences} Consequence${award.newConsequences === 1 ? "" : "s"}`);
  }
  if (award.victory > 0) parts.push("1 victory");
  return parts.join(", ");
}
