// ---------------------------------------------------------------------------
// xpCost.ts
// XP cost of a character sheet, shared by the character creator's ledger
// and the version-history compare view so both use the same rules
// (rules: Skills → Purchasing Skills).
//
// Skills: cumulative triangular cost × the skill's cost multiplier
// (skillData.cumulativeCost). Jutsu: triangular, except every jutsu below
// the strongest one in its element costs half; when several share the top
// level only one pays full. Non-elemental jutsu ("None") always pay full:
// they share no element (owner's ruling, matching the players' sheets). Civilians can't hold jutsu, so theirs cost 0.
// Stunts: their fixed XP cost (rules: Experience → Buy Stunts), as stored
// on the sheet entry when it was taken — so a version keeps the price it
// was bought at. Bloodlines are 0-XP stunts. Repeatable stunts count once
// per entry.
// Stunt actions (jutsu tagged stunt:Action, e.g. Kamui: Space Stretch) cost
// nothing: the stunt paid for them, and their level follows a skill. They
// don't count as the full-price jutsu of their element either.
// Aspects and condition (stress, CP) cost no XP.
// ---------------------------------------------------------------------------

import { cumulativeCost } from "../../skills/lib/skillData";

/** What the cost calculation needs to know about a skill. */
export interface SkillCostInfo {
  name: string;
  costMultiplier: number;
}

/**
 * XP cost of each known jutsu, keyed by jutsu id. Per element, the single
 * highest-level jutsu pays the full triangular cost; every other jutsu of
 * that element is half price (ties: only the first pays full).
 * Non-elemental jutsu are never halved.
 */
export function jutsuCosts(
  levels: Record<number, number>,
  elementOf: (id: number) => string,
  isFree: (id: number) => boolean = () => false
): Record<number, number> {
  const fullPayer = new Map<string, number>(); // element -> jutsu id paying full
  for (const [idStr, level] of Object.entries(levels)) {
    const id = Number(idStr);
    if (isFree(id)) continue;
    const element = elementOf(id);
    const current = fullPayer.get(element);
    if (current === undefined || level > levels[current]) fullPayer.set(element, id);
  }
  const costs: Record<number, number> = {};
  for (const [idStr, level] of Object.entries(levels)) {
    const id = Number(idStr);
    const element = elementOf(id);
    const full = element === "None" || fullPayer.get(element) === id;
    costs[id] = isFree(id) ? 0 : cumulativeCost(level, full ? 1 : 0.5);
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

/** A stunt entry as far as XP is concerned (CharacterStunt in features/stunts/lib/stunts.ts). */
export interface StuntCostInfo {
  stuntId: number;
  name: string;
  xpCost: number;
}

/** Total XP of a sheet's stunts (one entry = one purchase). */
export function stuntTotal(stunts: StuntCostInfo[]): number {
  return stunts.reduce((a, s) => a + Math.max(0, s.xpCost || 0), 0);
}

export interface SheetXp {
  skills: Record<string, number>;
  jutsu: Record<number, number>;
  stunts: StuntCostInfo[];
  skillTotal: number;
  jutsuTotal: number;
  stuntTotal: number;
  total: number;
}

/** Full XP breakdown of a sheet — the same numbers the creator's ledger shows. */
export function sheetXp(
  sheet: {
    skillRanks: Record<string, number>;
    jutsuLevels: Record<number, number>;
    isCivilian: boolean;
    stunts?: StuntCostInfo[];
  },
  skills: SkillCostInfo[],
  elementOf: (id: number) => string,
  isFreeJutsu?: (id: number) => boolean
): SheetXp {
  const skillMap = skillCosts(sheet.skillRanks, skills);
  const jutsuMap = jutsuCosts(sheet.isCivilian ? {} : sheet.jutsuLevels, elementOf, isFreeJutsu);
  const skillTotal = Object.values(skillMap).reduce((a, b) => a + b, 0);
  const jutsuTotal = Object.values(jutsuMap).reduce((a, b) => a + b, 0);
  const stunts = sheet.stunts ?? [];
  const stuntXp = stuntTotal(stunts);
  return {
    skills: skillMap, jutsu: jutsuMap, stunts, skillTotal, jutsuTotal, stuntTotal: stuntXp,
    total: skillTotal + jutsuTotal + stuntXp,
  };
}
