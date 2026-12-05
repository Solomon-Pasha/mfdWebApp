// ---------------------------------------------------------------------------
// xpCost.ts
// XP cost of a character sheet, shared by the character creator's ledger
// and the version-history compare view so both use the same rules
// (rules: Skills → Purchasing Skills).
//
// Skills: cumulative triangular cost × the skill's cost multiplier
// (skillData.cumulativeCost). Jutsu: triangular, except every jutsu below
// the strongest one in its element costs half; when several share the top
// level only one pays full. Civilians can't hold jutsu, so theirs cost 0.
// Aspects and condition (stress, CP) cost no XP.
// ---------------------------------------------------------------------------

import { cumulativeCost } from "./skillData";

/** What the cost calculation needs to know about a skill. */
export interface SkillCostInfo {
  name: string;
  costMultiplier: number;
}

/**
 * XP cost of each known jutsu, keyed by jutsu id. Per element, the single
 * highest-level jutsu pays the full triangular cost; every other jutsu of
 * that element is half price (ties: only the first pays full).
 */
export function jutsuCosts(
  levels: Record<number, number>,
  elementOf: (id: number) => string
): Record<number, number> {
  const fullPayer = new Map<string, number>(); // element -> jutsu id paying full
  for (const [idStr, level] of Object.entries(levels)) {
    const id = Number(idStr);
    const element = elementOf(id);
    const current = fullPayer.get(element);
    if (current === undefined || level > levels[current]) fullPayer.set(element, id);
  }
  const costs: Record<number, number> = {};
  for (const [idStr, level] of Object.entries(levels)) {
    const id = Number(idStr);
    costs[id] = cumulativeCost(level, fullPayer.get(elementOf(id)) === id ? 1 : 0.5);
  }
  return costs;
}

/** XP cost of every registry skill at the given ranks (0 for unranked). */
export function skillCosts(
  skillRanks: Record<string, number>,
  skills: SkillCostInfo[]
): Record<string, number> {
  const costs: Record<string, number> = {};
  for (const skill of skills) {
    costs[skill.name] = cumulativeCost(skillRanks[skill.name] ?? 0, skill.costMultiplier);
  }
  return costs;
}

export interface SheetXp {
  skills: Record<string, number>;
  jutsu: Record<number, number>;
  skillTotal: number;
  jutsuTotal: number;
  total: number;
}

/** Full XP breakdown of a sheet — the same numbers the creator's ledger shows. */
export function sheetXp(
  sheet: { skillRanks: Record<string, number>; jutsuLevels: Record<number, number>; isCivilian: boolean },
  skills: SkillCostInfo[],
  elementOf: (id: number) => string
): SheetXp {
  const skillMap = skillCosts(sheet.skillRanks, skills);
  const jutsuMap = jutsuCosts(sheet.isCivilian ? {} : sheet.jutsuLevels, elementOf);
  const skillTotal = Object.values(skillMap).reduce((a, b) => a + b, 0);
  const jutsuTotal = Object.values(jutsuMap).reduce((a, b) => a + b, 0);
  return { skills: skillMap, jutsu: jutsuMap, skillTotal, jutsuTotal, total: skillTotal + jutsuTotal };
}
