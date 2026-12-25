// ---------------------------------------------------------------------------
// jutsuCalc.ts
// Strain and CP calculation for jutsu spec sheets.
// All values taken directly from "Jutsu Design System: Strain and Chakra
// Cost" in MfD_Rules__Fated_to_Die.docx.
// ---------------------------------------------------------------------------

import { aspectBonusForRank } from "../../skills/lib/skillData";
import type { CombatEffectsSpec, EffectFormula } from "../../combat/lib/types";

// ---------------------------------------------------------------------------
// Effect
// ---------------------------------------------------------------------------

/**
 * Strain for Effect level N:
 * +10 for the 1st point, +20 for the 2nd, +30 for the 3rd, etc.
 * Cumulative: E1=10, E2=30, E3=60, E4=100, E5=150, E6=210...
 * Formula: sum(10*i for i in 1..N) = 10 * N*(N+1)/2
 */
export function effectStrainAtLevel(n: number): number {
  return 10 * n * (n + 1) / 2;
}

/** Standard effect strain array for N levels. */
export function standardStrainList(levels: number): number[] {
  return Array.from({ length: levels }, (_, i) => effectStrainAtLevel(i + 1));
}

/** The standard 5-level table [10, 30, 60, 100, 150]. */
export const STANDARD_EFFECT_STRAIN = standardStrainList(8);

// ---------------------------------------------------------------------------
// Time Ladder
// From MfD_Rules__Fated_to_Die.docx "Time Ladder" (p.84).
// 1 combat turn = 3 seconds (confirmed from rules: a Standard action takes
// "Seconds"; turns are 3-second intervals in the MfD system).
// "Several X" rungs are placed at the log10 midpoint between adjacent
// fixed rungs, so each vague rung sits halfway between its neighbours
// on a logarithmic scale.
//
// Casting Speed rules (Jutsu Design System):
//   Default = Standard = "Seconds" = 0 strain
//   Supplemental = "An instant" = +75 strain (attack jutsu forbidden)
//   Each level DOWN from "Seconds" = -10 strain (NON-cumulative)
//   Cannot reduce cost by >50% or below 5 strain
// ---------------------------------------------------------------------------

export const TIME_LADDER_STEPS = [
  "AnInstant",
  "Seconds",
  "HalfAMinute",
  "AMinute",
  "SeveralMinutes",
  "TenMinutes",
  "HalfAnHour",
  "AnHour",
  "AFewHours",
  "TwelveHours",
  "ADay",
  "AFewDays",
  "AWeek",
  "ACoupleWeeks",
  "AMonth",
  "ThreeMonths",
  "HalfAYear",
  "AYear",
  "SeveralYears",
  "ADecade",
  "AGeneration",
  "ACentury",
  "SeveralCenturies",
] as const;

export type TimeLadderStep = (typeof TIME_LADDER_STEPS)[number];

export interface TimeLadderEntry {
  step: TimeLadderStep;
  label: string;
  /** Duration in combat turns. 1 turn = 3 seconds. */
  turns: number;
  /** Position on the ladder, 0 = An Instant. */
  index: number;
}

export const TIME_LADDER: Record<TimeLadderStep, TimeLadderEntry> = {
  // Fixed rungs (exact durations)
  AnInstant:        { step: "AnInstant",        label: "An instant",               turns: 0.033,       index: 0  },
  Seconds:          { step: "Seconds",          label: "Seconds",                  turns: 1,           index: 1  },
  HalfAMinute:      { step: "HalfAMinute",      label: "Half a minute",            turns: 10,          index: 2  },
  AMinute:          { step: "AMinute",          label: "A minute",                 turns: 20,          index: 3  },
  // Vague rung: log10 midpoint of 1 min (20t) and 10 min (200t)
  SeveralMinutes:   { step: "SeveralMinutes",   label: "Several minutes (~3 min)", turns: 63,          index: 4  },
  TenMinutes:       { step: "TenMinutes",       label: "10 minutes",               turns: 200,         index: 5  },
  HalfAnHour:       { step: "HalfAnHour",       label: "Half an hour",             turns: 600,         index: 6  },
  AnHour:           { step: "AnHour",           label: "An hour",                  turns: 1200,        index: 7  },
  // Vague rung: log10 midpoint of 1 hr (1200t) and 12 hr (14400t)
  AFewHours:        { step: "AFewHours",        label: "A few hours (~3.5 hr)",    turns: 4157,        index: 8  },
  TwelveHours:      { step: "TwelveHours",      label: "12 hours",                 turns: 14400,       index: 9  },
  ADay:             { step: "ADay",             label: "A day",                    turns: 28800,       index: 10 },
  // Vague rung: log10 midpoint of 1 day (28800t) and 1 week (201600t)
  AFewDays:         { step: "AFewDays",         label: "A few days (~2.6 days)",   turns: 76198,       index: 11 },
  AWeek:            { step: "AWeek",            label: "A week",                   turns: 201600,      index: 12 },
  // Vague rung: log10 midpoint of 1 week (201600t) and 1 month (864000t)
  ACoupleWeeks:     { step: "ACoupleWeeks",     label: "A couple of weeks (~2 wk)",turns: 417352,      index: 13 },
  AMonth:           { step: "AMonth",           label: "A month",                  turns: 864000,      index: 14 },
  ThreeMonths:      { step: "ThreeMonths",      label: "Three months",             turns: 2592000,     index: 15 },
  HalfAYear:        { step: "HalfAYear",        label: "Half a year",              turns: 5184000,     index: 16 },
  AYear:            { step: "AYear",            label: "A year",                   turns: 10512000,    index: 17 },
  // Vague rung: log10 midpoint of 1 year (10512000t) and 1 decade (105120000t)
  SeveralYears:     { step: "SeveralYears",     label: "Several years (~3.2 yr)",  turns: 33242000,    index: 18 },
  ADecade:          { step: "ADecade",          label: "A decade",                 turns: 105120000,   index: 19 },
  // Vague rung: log10 midpoint of 1 decade and 1 century
  AGeneration:      { step: "AGeneration",      label: "A generation (~32 yr)",    turns: 332419000,   index: 20 },
  ACentury:         { step: "ACentury",         label: "A century",                turns: 1051200000,  index: 21 },
  // Vague rung: log10 midpoint of 1 century and 1 millennium
  SeveralCenturies: { step: "SeveralCenturies", label: "Several centuries (~316 yr)", turns: 3324186000, index: 22 },
};

/** Ordered array of all ladder entries. */
export const TIME_LADDER_ORDERED: TimeLadderEntry[] =
  TIME_LADDER_STEPS.map(s => TIME_LADDER[s]);

// ---------------------------------------------------------------------------
// Duration options (jutsu-relevant subset with strain costs)
// ---------------------------------------------------------------------------

export interface DurationOption {
  step: TimeLadderStep;
  label: string;
  turns: number;
  strain: number;
}

export const DURATION_OPTIONS: DurationOption[] = [
  { step: "AnInstant",      label: "An instant",                   turns: TIME_LADDER.AnInstant.turns,      strain: 0   },
  { step: "Seconds",        label: "Seconds (~1 turn = 3s)",       turns: TIME_LADDER.Seconds.turns,        strain: 10  },
  { step: "HalfAMinute",    label: "Half a minute (10 turns)",     turns: TIME_LADDER.HalfAMinute.turns,    strain: 30  },
  { step: "AMinute",        label: "A minute (20 turns)",          turns: TIME_LADDER.AMinute.turns,        strain: 60  },
  { step: "SeveralMinutes", label: "Several minutes (~63 turns)",  turns: TIME_LADDER.SeveralMinutes.turns, strain: 100 },
  { step: "TenMinutes",     label: "10 minutes (200 turns)",       turns: TIME_LADDER.TenMinutes.turns,     strain: 150 },
  { step: "HalfAnHour",     label: "Half an hour (600 turns)",     turns: TIME_LADDER.HalfAnHour.turns,     strain: 210 },
  { step: "AnHour",         label: "An hour (1200 turns)",         turns: TIME_LADDER.AnHour.turns,         strain: 280 },
  { step: "AFewHours",      label: "A few hours (~4157 turns)",    turns: TIME_LADDER.AFewHours.turns,      strain: 360 },
  { step: "TwelveHours",    label: "12 hours (14400 turns)",       turns: TIME_LADDER.TwelveHours.turns,    strain: 450 },
  { step: "ADay",           label: "A day (28800 turns)",          turns: TIME_LADDER.ADay.turns,           strain: 550 },
];

// ---------------------------------------------------------------------------
// Casting Speed options
// ---------------------------------------------------------------------------

export interface CastSpeedOption {
  step: TimeLadderStep;
  label: string;
  turns: number;
  strain: number;
  attackForbidden: boolean;
  levelsBelow: number; // steps below "Seconds" (-1 = above = Supplemental)
}

export const CAST_SPEED_OPTIONS: CastSpeedOption[] = [
  { step: "AnInstant",      label: "Supplemental / An instant (+75)", turns: TIME_LADDER.AnInstant.turns,      strain: 75,  attackForbidden: true,  levelsBelow: -1 },
  { step: "Seconds",        label: "Standard / Seconds (0)",          turns: TIME_LADDER.Seconds.turns,        strain: 0,   attackForbidden: false, levelsBelow: 0  },
  { step: "HalfAMinute",    label: "Half a minute (-10)",             turns: TIME_LADDER.HalfAMinute.turns,    strain: -10, attackForbidden: false, levelsBelow: 1  },
  { step: "AMinute",        label: "A minute (-20)",                  turns: TIME_LADDER.AMinute.turns,        strain: -20, attackForbidden: false, levelsBelow: 2  },
  { step: "SeveralMinutes", label: "Several minutes (-30)",           turns: TIME_LADDER.SeveralMinutes.turns, strain: -30, attackForbidden: false, levelsBelow: 3  },
  { step: "TenMinutes",     label: "10 minutes (-40)",                turns: TIME_LADDER.TenMinutes.turns,     strain: -40, attackForbidden: false, levelsBelow: 4  },
  { step: "HalfAnHour",     label: "Half an hour (-50)",              turns: TIME_LADDER.HalfAnHour.turns,     strain: -50, attackForbidden: false, levelsBelow: 5  },
  { step: "AnHour",         label: "An hour (-60)",                   turns: TIME_LADDER.AnHour.turns,         strain: -60, attackForbidden: false, levelsBelow: 6  },
];

/**
 * Applies casting speed strain with the 50% cap and 5-strain floor.
 * Returns the final adjusted strain delta (negative for slow casting).
 */
export function castSpeedStrainCapped(baseTotalStrain: number, speedStrain: number): number {
  if (speedStrain >= 0) return speedStrain;
  const maxReduction = Math.floor(baseTotalStrain * 0.5);
  const cappedReduction = Math.max(speedStrain, -maxReduction);
  const result = baseTotalStrain + cappedReduction;
  return Math.max(5, result) - baseTotalStrain;
}

// ---------------------------------------------------------------------------
// Durability
// From the rules doc directly: 1→6, 2→21, 3→47, 4→82 strain.
// Formula: 1 Dur = 1 stress box + TN 10. Cost = 55 XP ÷ 10, rounded up = 6.
// ---------------------------------------------------------------------------

export const DURABILITY_STRAIN: Record<number, number> = {
  0: 0, 1: 6, 2: 21, 3: 47, 4: 82, 5: 128, 6: 183, 7: 249,
};

export function durabilityStrain(boxes: number): number {
  return DURABILITY_STRAIN[boxes] ?? boxes * 40;
}

// ---------------------------------------------------------------------------
// Range
// +20 strain per zone increment. Default: Attack jutsu = zone 0 (+40),
// Sprint/Maneuver/Block = personal -2 (0).
// ---------------------------------------------------------------------------

export const RANGE_OPTIONS = [
  { label: "Personal (-2) — caster only",       zones: -2,   strain: 0   },
  { label: "Melee (-1) — target in melee",       zones: -1,   strain: 20  },
  { label: "Zone (0) — target in caster's zone", zones:  0,   strain: 40  },
  { label: "1 zone",                             zones:  1,   strain: 60  },
  { label: "2 zones",                            zones:  2,   strain: 80  },
  { label: "3 zones",                            zones:  3,   strain: 100 },
  { label: "Scales with Effect",                 zones: -99,  strain: 0   },
  { label: "Custom",                             zones: -100, strain: 0   },
];

export function rangeStrain(zones: number): number {
  if (zones <= -2) return 0;
  return (zones + 2) * 20;
}

export function defaultRangeForType(type: string): number {
  return type === "Attack" ? 0 : -2;
}

// ---------------------------------------------------------------------------
// AOE
// Rules:
//   Default: single target (0 strain)
//   +20: target + everyone in melee with them
//   +40: entire zone (friendly fire risk)
//   +(20×N): select N specific targets in range
// ---------------------------------------------------------------------------

export const AOE_OPTIONS = [
  { label: "Single target (default)", strain: 0,   mode: "single"  },
  { label: "+20 — target + melee",    strain: 20,  mode: "melee"   },
  { label: "+40 — entire zone",       strain: 40,  mode: "zone"    },
  { label: "N specific targets",      strain: -2,  mode: "n_targets" },
  { label: "Scales with Effect",      strain: -1,  mode: "scaling" },
  { label: "Custom",                  strain: -3,  mode: "custom"  },
];

/** AOE strain for N specific targets: 20×N. */
export function aoeNTargetsStrain(n: number): number {
  return 20 * Math.max(1, n);
}

// ---------------------------------------------------------------------------
// Weapons
// (Not in the rules table directly, but standard Weapon:N gives +N*30 strain
// based on the stat blocks throughout the known jutsu document.)
// ---------------------------------------------------------------------------

export function weaponsStrain(n: number): number {
  return n * 30;
}

// ---------------------------------------------------------------------------
// Advantages & disadvantages (design-time) — rules: Jutsu Design System →
// Advantages & Disadvantages; costs from the rules table and the known-jutsu
// spec sheets. Each preset is saved on its row as `preset: key`; the combat
// server (Combat/JutsuAdvantages.cs) reads the key with any trailing "-N"
// dropped (skill-bonus-20 → skill-bonus) and applies the mechanic. Presets
// with an empty `mechanic` only cost strain (story effects).
// At-time-of-use modifiers (Available Elemental Source −10) aren't rows:
// combat dialogs offer them when casting.
// ---------------------------------------------------------------------------

export interface AdvPreset {
  /** Unique; saved as the row's `preset`. */
  key: string;
  type: "advantage" | "disadvantage";
  label: string;
  /** Fixed strain (ignored when `rule` is set). */
  strain: number;
  /** "nonAblative": 5 × the Effect strain at each level. */
  rule?: "nonAblative";
  /** What the combat simulator does with it; "" = story only. */
  mechanic: string;
  /** Takes skills / amount / who (Skill Bonus, Skill Penalty). */
  params?: boolean;
}

/** Row params for Skill Bonus / Skill Penalty presets. */
export interface AdvParams {
  skills: string[];
  element?: string | null;
  formula: { kind: "effect" | "level" | "ab" | "flat"; k: number; round: "up" | "down" };
  /** "target": whoever the jutsu is cast on; "caster": its user, whenever used. */
  who: "target" | "caster";
}

const A = (key: string, label: string, strain: number, mechanic: string, extra: Partial<AdvPreset> = {}): AdvPreset =>
  ({ key, type: "advantage", label, strain, mechanic, ...extra });
const D = (key: string, label: string, strain: number, mechanic: string, extra: Partial<AdvPreset> = {}): AdvPreset =>
  ({ key, type: "disadvantage", label, strain, mechanic, ...extra });

const SKILL_TIERS: [number, string][] = [
  [0,  "irrelevant skill"],
  [10, "minor, relevant-but-noncritical skill"],
  [20, "major noncritical, or minor important skill"],
  [30, "major, important skill"],
  [40, "complete, important skill"],
];

export const ADV_PRESETS: AdvPreset[] = [
  // ── Advantages ──
  A("reflexive", "Reflexive Casting", 30, "May be used off-turn; jutsu without it are refused off-turn"),
  A("reflexive-restricted", "Restricted Reflexive Cast", 20, "May be used off-turn (the GM judges the restriction)"),
  A("affects-initiative", "Affects Initiative", 30, "An Alertness Skill Bonus also adds to initiative when cast before combat"),
  A("multi-tag-2", "Multi-Taggable (2× total)", 30, "Its aspects can be tagged 2× on one roll"),
  A("multi-tag-3", "Multi-Taggable (3× total)", 60, "Its aspects can be tagged 3× on one roll"),
  A("multi-tag-4", "Multi-Taggable (4× total)", 100, "Tagged 4× on one roll; using all 4 costs 1 stress"),
  A("multi-tag-5", "Multi-Taggable (5× total)", 150, "Tagged 5× on one roll; using all 5 costs 1 stress"),
  A("non-ablative", "Non-Ablative Armor", 0, "Its armor doesn't wear down", { rule: "nonAblative" }),
  ...SKILL_TIERS.map(([n, what]) => A(`skill-bonus-${n || 5}`, `Skill Bonus (${what})`, n || 5,
    "Bonus to the skills named — on the target, or on the user whenever it's used", { params: true })),
  A("attack-ab", "Attack Bonus: +AB", 30, "+AB on its attack rolls"),
  A("attack-effect", "Attack Bonus: +Effect", 30, "+Effect on its attack rolls"),
  A("attack-2effect", "Attack Bonus: +2×Effect", 90, "+2×Effect on its attack rolls"),
  A("cond-attack-ab", "Conditional Attack Bonus: +AB", 20, "+AB on its attack rolls when the GM ticks “condition met”"),
  A("block-ab", "Block Bonus: +AB", 30, "+AB when it's rolled to defend"),
  A("armor-piercing", "Armor-Piercing", 30, "Halves the target's armor"),
  A("no-counter", "Disallows Counterattack", 50, "Can't be counterattacked"),
  A("no-counter-20", "Counterattack Immunity (conditional)", 20, "Can't be counterattacked"),
  A("excludes-melee", "Excludes User + Melee", 30, "Area attacks don't catch the user's melee partners"),
  A("selective", "Selective Damage", 20, "Area attacks may leave units in the area out"),
  A("creates-aspect", "Creates Aspect", 30, "An attack that hits also puts an aspect on the target (1 free tag)"),
  A("tunable-lethality", "Tunable Lethality", 60, ""),
  A("adjustable-casting-time", "Adjustable Casting Time", 10, ""),
  A("permanent-effect-10", "Permanent Effect (minor)", 10, ""),
  A("permanent-effect-30", "Permanent Effect (moderate)", 30, ""),
  A("permanent-effect-50", "Permanent Effect (major)", 50, ""),
  A("sealless", "Handsealless", 30, "Needs no handseals: works while the user holds a melee weapon. Every other jutsu needs handseals and is refused while one is held"),
  A("moves-target", "Moves Target", 30, ""),
  A("variable-range", "Variable Range", 15, ""),
  // ── Disadvantages ──
  ...SKILL_TIERS.map(([n, what]) => D(`skill-penalty-${n}`, `Skill Penalty (${what})`, -n,
    "Penalty to the skills named — on the target, or on the user whenever it's used", { params: true })),
  D("penalty-ab", "Attack Penalty: −AB", -30, "−AB on its attack rolls"),
  D("cond-malus-ab", "Conditional Attack Malus: −AB", -30, "−AB on its attack rolls when the GM ticks “condition met”"),
  D("no-stress", "Does Not Deal Stress", -50, "Hits deal no stress (aspects and effects only)"),
  D("static-effect", "Static Effect", -10, "Always cast at its highest Effect"),
  D("breaks-painfully", "Breaks Painfully", -20, "If its armor is broken, the user takes the cast Effect as physical stress"),
  D("elemental-req", "Elemental Requirement", -20, "Refused unless the user ticks “source nearby”; no source discount. Not for Wind."),
  D("clear-path", "Clear Path to Target", -5, "Refused if walls cut the target off (curves and zigzags are fine)"),
  D("straight-path", "Clear + Straight Path to Target", -10, "Refused if a wall lies anywhere between user and target"),
  D("self-damage-max", "Self-Damage at Maximum Power", -40, "Tagging its aspect the maximum times on one roll costs 1 stress"),
  D("special-requirement-10", "Special Requirement (easy)", -10, ""),
  D("special-requirement-20", "Special Requirement (moderate)", -20, ""),
  D("special-requirement-30", "Special Requirement (hard)", -30, ""),
  D("prerequisite", "Prerequisite skills", -20, ""),
  D("ongoing-chakra", "Ongoing Chakra Cost", -10, ""),
];

export const CUSTOM_PRESET = "custom";

export function presetFor(key: string | undefined | null): AdvPreset | undefined {
  return key ? ADV_PRESETS.find(p => p.key === key) : undefined;
}

/** Strain per level of a preset that follows a rule (index 0 = lowest Effect). */
export function presetStrainPerLevel(p: AdvPreset, effectStrains: number[]): number[] | null {
  return p.rule === "nonAblative" ? effectStrains.map(s => 5 * s) : null;
}

// ---------------------------------------------------------------------------
// Core calculation types and totals
// ---------------------------------------------------------------------------

/** "ab_times": min … round(multiplier × AB) + plus, capped (AB of the jutsu
 *  level, or of `abSkill`); "fixed": one Effect; "custom": free text only. */
export type EffectRangeType = "ab_times" | "fixed" | "custom";

/** Read by the combat server too (CombatProfiles.EffectRange). */
export interface EffectSpec {
  rangeType: EffectRangeType;
  multiplier?: number;
  /** How multiplier × AB rounds. Default "down". */
  rounding?: "up" | "down";
  /** Added after multiplying (AB+4). */
  plus?: number;
  /** Lowest Effect: 0 or 1 (default 1). */
  min?: number;
  /** Highest Effect regardless of AB ("max 3"). */
  cap?: number | null;
  /** The Effect of a "fixed" sheet. */
  fixed?: number;
  /** Use this skill's AB instead of the jutsu level's (e.g. Medical Ninjutsu). */
  abSkill?: string | null;
  formula: string;
  /** Effect strain per level, index 0 = the lowest Effect. */
  strainPerLevel: number[];
}

export interface JutsuRow {
  key: string;
  label?: string;
  strain?: number | null;
  /** Strain per Effect level (index 0 = the lowest Effect). */
  strainPerLevel?: number[];
  /** Value per Effect level: zones (Range), boxes (Durability), weapon
   *  rating (Weapons), text (AOE). Combat reads the numbers. */
  valuePerLevel?: (number | string)[];
  value?: string;
  note?: string;
  /** Advantage / disadvantage preset key (ADV_PRESETS). */
  preset?: string;
  /** Skill Bonus / Penalty params. */
  params?: AdvParams;
  /** Durability in formula mode (k×Effect, level÷k, k×AB, flat). Combat
   *  evaluates it per cast (CombatProfiles → AbilityProfile.DurabilityAt). */
  formula?: EffectFormula;
  /** Durability formulas on level / AB: the jutsu level the strain was
   *  priced at (the caster's real level isn't known at design time). */
  pricedAtLevel?: number;
}

/** Legacy single-buff block (before `effects`); still read on load. */
export interface JutsuBuff {
  target: "skill" | "element";
  skill?: string;
  element?: string;
  perEffect: number;
}

export interface JutsuFeatures {
  rows: JutsuRow[];
  effectSpec: EffectSpec;
  notes?: string;
  /** Stunt actions: the skill whose rank is this jutsu's level
   *  (CombatController.LoadAbilities; e.g. Kamui → Resolve). */
  levelSkill?: string;
  /** What casting it does on the combat board (Combat/JutsuEffects.cs). */
  effects?: CombatEffectsSpec;
  /** Legacy — converted to `effects` when loaded. */
  buff?: JutsuBuff;
  // Legacy fallback fields
  effectFormula?: string;
  effectStrainPerLevel?: number[];
}

/** Highest skill / jutsu level a character can have (character creator). */
export const MAX_SKILL_LEVEL = 120;

/**
 * Highest Effect an "ab_times" sheet reaches at a given level (or rank of
 * its AB skill) — mirrors CombatProfiles.EffectRange on the server:
 * N × AB, rounded, + plus, capped. AB = 1 + level ÷ 10.
 */
export function maxEffectAtLevel(
  spec: Pick<EffectSpec, "rangeType" | "multiplier" | "rounding" | "plus" | "min" | "cap" | "fixed">, level: number,
): number {
  const min = spec.min === 0 ? 0 : 1;
  if (spec.rangeType === "fixed") return Math.max(0, spec.fixed ?? 1);
  const m = spec.multiplier && spec.multiplier > 0 ? spec.multiplier : 1;
  const raw = m * aspectBonusForRank(level);
  let max = (spec.rounding === "up" ? Math.ceil(raw - 1e-9) : Math.floor(raw + 1e-9)) + (spec.plus ?? 0);
  if (spec.cap && spec.cap > 0) max = Math.min(max, spec.cap);
  return Math.max(min, max);
}

/** How many Effect levels a sheet needs to cost out so a level-120
 *  caster can use its full range (combat caps Effect at the costed levels). */
export function levelsForMaxLevel(
  spec: Pick<EffectSpec, "rangeType" | "multiplier" | "rounding" | "plus" | "min" | "cap" | "fixed">,
): number {
  if (spec.rangeType === "fixed") return 1;
  const min = spec.min === 0 ? 0 : 1;
  return Math.max(1, maxEffectAtLevel(spec, MAX_SKILL_LEVEL) - min + 1);
}

/** Effects a sheet can be cast at, lowest first. AB-based sheets list
 *  `count` levels from the minimum, since the caster's AB isn't known here. */
export function effectLevelsFor(spec: Pick<EffectSpec, "rangeType" | "min" | "fixed" | "cap">, count: number): number[] {
  if (spec.rangeType === "fixed") return [Math.max(0, spec.fixed ?? 1)];
  const min = spec.min === 0 ? 0 : 1;
  let n = Math.max(1, count);
  if (spec.cap && spec.cap > 0) n = Math.min(n, Math.max(1, spec.cap - min + 1));
  return Array.from({ length: n }, (_, i) => min + i);
}

/**
 * Compute strain and CP per effect level.
 * CP = ceil(total_strain / 5), minimum 1.
 */
export function calculateTotals(features: JutsuFeatures): { strain: number[]; cp: number[] } {
  const effectStrains =
    features.effectSpec?.strainPerLevel ??
    features.effectStrainPerLevel ??
    [];

  const maxLevels = Math.max(
    effectStrains.length,
    ...features.rows.map(r => r.strainPerLevel?.length ?? 0),
    1,
  );

  const strains: number[] = [];
  const cps: number[] = [];

  for (let i = 0; i < maxLevels; i++) {
    let total = 0;
    for (const row of features.rows) {
      if (row.strain != null) total += row.strain;
      if (row.strainPerLevel) {
        total += row.strainPerLevel[i] ?? row.strainPerLevel[row.strainPerLevel.length - 1] ?? 0;
      }
    }
    total += effectStrains[i] ?? 0;
    // Minimum 5 strain per the rules ("cost cannot be below 5 Strain")
    total = Math.max(5, total);
    strains.push(total);
    cps.push(Math.ceil(total / 5));
  }

  return { strain: strains, cp: cps };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function parseStrainList(raw: string): number[] | null {
  const parts = raw.split(",").map(s => s.trim()).filter(Boolean);
  if (!parts.length) return [];
  const nums = parts.map(Number);
  if (nums.some(isNaN)) return null;
  return nums;
}

export function formatStrainList(arr: number[]): string {
  return arr.join(", ");
}
