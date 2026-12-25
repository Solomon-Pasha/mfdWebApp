// ---------------------------------------------------------------------------
// skillData.ts
// Mirrors FatedToDie.Models.Skills (C#) for the frontend. Keep the cost
// formula and per-skill cost multipliers in sync with that file by hand
// for now — see the project README for the plan to generate this from the
// backend instead once the ruleset stabilizes.
// ---------------------------------------------------------------------------

export interface SkillDefinition {
  name: string;
  category: SkillCategory;
  /**
   * Multiplier applied to the base triangular XP cost. 1 = normal cost,
   * 2 = double (e.g. Chakra Reserves, Sealing), 0.5 = half cost, and any
   * other positive rational is valid (e.g. 3 for triple, 4 for quadruple)
   * if a future skill needs it. See `cumulativeCost` for how this is
   * applied — multiply the whole triangular total once, then round once,
   * rather than rounding per-rank.
   */
  costMultiplier: number;
  requiresSpecialization?: boolean;
  description: string;
  /** Registry id (absent in the offline fallback list). */
  id?: number;
  /** Seeded rules skills: always listed on a sheet. Custom skills
   *  (false) are added to a sheet one by one, like jutsu. */
  isCanonical?: boolean;
  /** Requirements to learn it (warned in the creator, never blocking). */
  prerequisites?: StuntPrerequisites;
  /** Tag ids (TagsJson) — stunt bonuses can target "tag:<id>". */
  tags?: string[];
}

import type { StuntPrerequisites } from "../../stunts/lib/stunts";

export type SkillCategory = "combat" | "social" | "knowledge" | "physical" | "ninjutsu" | "bloodline";

export const SKILL_CATEGORIES: { id: SkillCategory; label: string }[] = [
  { id: "combat", label: "Combat" },
  { id: "physical", label: "Physical" },
  { id: "social", label: "Social" },
  { id: "knowledge", label: "Knowledge" },
  { id: "ninjutsu", label: "Ninjutsu & chakra" },
  { id: "bloodline", label: "Bloodline" },
];

export const SKILLS: SkillDefinition[] = [
  { name: "Taijutsu", category: "combat", costMultiplier: 1, description: "Unarmed and hand-to-hand combat technique." },
  { name: "Melee Weapons", category: "combat", costMultiplier: 1, description: "Fighting with blades, blunt weapons, and other handheld arms." },
  { name: "Ranged Weapons", category: "combat", costMultiplier: 1, description: "Bows, thrown weapons, and other ranged attacks." },
  { name: "Alertness", category: "combat", costMultiplier: 1, description: "Noticing danger and reacting before it's too late." },

  { name: "Athletics", category: "combat", costMultiplier: 1, description: "Running, jumping, climbing, acrobatic movement." },
  { name: "Physique", category: "physical", costMultiplier: 1, description: "Raw toughness and physical resilience. Sets physical stress track size." },
  { name: "Stealth", category: "physical", costMultiplier: 1, description: "Moving unseen and unheard." },
  { name: "Survival", category: "physical", costMultiplier: 1, description: "Living off the land and enduring harsh conditions." },

  { name: "Deceit", category: "social", costMultiplier: 1, description: "Lying convincingly and misdirection." },
  { name: "Empathy", category: "social", costMultiplier: 1, description: "Reading people's true feelings and intentions." },
  { name: "Intimidation", category: "social", costMultiplier: 1, description: "Coercing others through fear." },
  { name: "Performance", category: "social", costMultiplier: 1, description: "Entertaining, persuading through showmanship." },
  { name: "Presence", category: "social", costMultiplier: 1, description: "Force of personality and charisma." },
  { name: "Rapport", category: "social", costMultiplier: 1, description: "Building genuine connection and trust." },
  { name: "Resolve", category: "social", costMultiplier: 1, description: "Mental fortitude. Sets mental stress track size." },

  { name: "Cracking", category: "physical", costMultiplier: 1, description: "Bypassing locks, traps, and security measures." },
  // NOTE: per the rules, Cryptography is half-cost for any level <= your
  // Sealing level — that's a CONDITIONAL discount based on another
  // skill's rank, not a flat per-skill multiplier, so it can't be
  // expressed via costMultiplier alone. costMultiplier stays 1 here;
  // the conditional discount needs separate logic in cumulativeCost (or
  // a wrapper) if/when this rule gets implemented. Flagging rather than
  // silently mis-modeling it as a flat 0.5.
  { name: "Cryptography", category: "knowledge", costMultiplier: 1, description: "Codes, ciphers, and hidden messages. Half-cost per level <= your Sealing level (not yet modeled — see code comment)." },
  { name: "Craftsmanship", category: "physical", costMultiplier: 1, requiresSpecialization: true, description: "A chosen craft or trade. Requires a specialization, e.g. Craftsmanship (Calligraphy)." },
  { name: "Examination", category: "physical", costMultiplier: 1, description: "Careful investigation and forensic observation." },
  { name: "Medical Knowledge", category: "knowledge", costMultiplier: 1, description: "Diagnosis, treatment, and anatomy." },

  { name: "Chakra Reserves", category: "ninjutsu", costMultiplier: 2, description: "Total chakra pool. Costs double XP per rank. Sets max chakra (10 x rank)." },
  { name: "Medical Ninjutsu", category: "ninjutsu", costMultiplier: 1, description: "Chakra-based healing techniques." },
  { name: "Sealing", category: "ninjutsu", costMultiplier: 2, description: "Fuinjutsu — sealing arrays and barrier techniques. Costs double XP per rank." },
  { name: "Technique Hacking", category: "ninjutsu", costMultiplier: 2, description: "Reverse-engineering and countering others' jutsu. Costs double XP per rank." },
];

export const SKILLS_BY_CATEGORY: Record<SkillCategory, SkillDefinition[]> = SKILL_CATEGORIES.reduce(
  (acc, { id }) => {
    acc[id] = SKILLS.filter((s) => s.category === id);
    return acc;
  },
  {} as Record<SkillCategory, SkillDefinition[]>
);

/**
 * Stress track boxes from the key skill's rank (Physique / Resolve), per the
 * rules' Stress Tracks table: 2 + one per 20 ranks below 60; from 60 it is
 * 1 + one per 20 ranks. Mirrors StressTracks.BoxCountForRank.
 */
export function stressBoxCountForRank(rank: number): number {
  if (rank < 1) return 2;
  return rank < 60 ? 2 + Math.floor(rank / 20) : 1 + Math.floor(rank / 20);
}

/** Max chakra (CP) = 10 x Chakra Reserves. Mirrors ChakraPool.MaxChakraForRank. */
export function maxChakraForRank(chakraReservesRank: number): number {
  return 10 * Math.max(chakraReservesRank, 0);
}

/** Aspect Bonus for a given rank: floor(rank / 10) + 1. Matches Skills.cs. */
export function aspectBonusForRank(rank: number): number {
  return Math.floor(Math.max(rank, 0) / 10) + 1;
}

/**
 * Cumulative XP cost to reach `rank` in a skill: the base triangular total
 * N*(N+1)/2, multiplied once by `costMultiplier` and rounded once — not
 * rounded per-rank. This matters for fractional multipliers (e.g. 0.5):
 * rounding per-rank would compound small errors across many ranks,
 * whereas rounding the final total once gives a single, predictable
 * rounding step.
 */
/** An XP cost multiplier as text, without the "×": 1.5 → "1.5", 2 → "2". */
export function formatMultiplier(m: number): string {
  return Number.isInteger(m) ? String(m) : m.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

export function cumulativeCost(rank: number, costMultiplier: number): number {
  const base = (rank * (rank + 1)) / 2;
  return Math.round(base * costMultiplier);
}

/**
 * Skill Pyramid check. Returns a list of human-readable violations (empty
 * if valid). Per the rules, two conditions must both hold:
 *
 * 1. For every Aspect Bonus tier N >= 2, the count of skills at AB N must
 *    be <= the count at AB (N-1). AB 1 (rank 0-9) is treated as
 *    unlimited/free and is never the bottleneck for this comparison.
 *
 * 2. Anchored at the single highest tier actually reached (call it AB
 *    `top`): there must be at least 2 skills at AB(top-1), at least 3 at
 *    AB(top-2), and so on — i.e. at least (top - N + 1) skills at AB N,
 *    for every N from 1 up to top. This is a STRICTER, separate check
 *    from #1 — see the rules doc's own example: one skill at AB6 and one
 *    at AB5 passes the adjacent-pairwise check (1 <= 1) but still
 *    violates the peak rule, which demands >= 2 at AB5 when the peak is
 *    AB6.
 */
export function checkSkillPyramid(skillRanks: Record<string, number>): string[] {
  const violations: string[] = [];

  const countsByAB = new Map<number, number>();

  for (const rank of Object.values(skillRanks)) {
    if (rank < 10) continue; // AB 1 is unlimited, excluded from counting entirely
    const ab = aspectBonusForRank(rank);
    countsByAB.set(ab, (countsByAB.get(ab) ?? 0) + 1);
  }

  const topAB = Math.max(1, ...countsByAB.keys());

  // Check 1: adjacent-tier comparison, AB 2 and up only. AB 1 is unlimited
  // by rule, so a tier never fails for "not enough below it" against AB 1
  // specifically — the loop simply starts at 2 vs 1 only when there IS a
  // count recorded at AB1, which can't happen since we skip rank < 10.
  // So in practice this loop only ever compares tier >= 2 against tier
  // >= 1 where both come from countsByAB, and AB1 is never populated —
  // meaning the lowest real comparison is AB3 vs AB2, etc. The tier
  // directly above AB1 (i.e. AB2) is therefore unconstrained by this
  // check, matching the rule that there's no upper bound until AB2 stacks
  // against AB3.
  for (let ab = topAB; ab >= 3; ab--) {
    const countAtThis = countsByAB.get(ab) ?? 0;
    const countAtLower = countsByAB.get(ab - 1) ?? 0;
    if (countAtThis > countAtLower) {
      violations.push(
        `${countAtThis} skill(s) at Aspect Bonus +${ab} but only ${countAtLower} at +${ab - 1} — need at least as many at +${ab - 1}.`
      );
    }
  }

  // Check 2: peak-anchored rule. At least 2 skills at AB(topAB-1), at
  // least 3 at AB(topAB-2), ..., at least (topAB - n + 1) at AB n, down to
  // AB 2 (AB 1 is unlimited so never needs checking). This catches cases
  // the adjacent check alone misses, like exactly 1 skill at AB6 and
  // exactly 1 at AB5 (1 <= 1 passes check 1, but the peak rule requires
  // >= 2 at AB5 once something sits at AB6).
  for (let n = topAB - 1; n >= 2; n--) {
    const required = topAB - n + 1;
    const actual = countsByAB.get(n) ?? 0;
    if (actual < required) {
      violations.push(
        `Need at least ${required} skill(s) at Aspect Bonus +${n} to support a peak of +${topAB}, but only have ${actual}.`
      );
    }
  }

  return violations;
}
