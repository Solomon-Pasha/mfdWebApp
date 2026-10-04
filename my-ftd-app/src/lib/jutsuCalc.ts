// ---------------------------------------------------------------------------
// jutsuCalc.ts
// Strain and CP calculation for jutsu spec sheets.
// All values taken directly from "Jutsu Design System: Strain and Chakra
// Cost" in MfD_Rules__Fated_to_Die.docx.
// ---------------------------------------------------------------------------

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
  { label: "N specific targets",      strain: -1,  mode: "n_targets" },
  { label: "Scales with Effect",      strain: -2,  mode: "scaling" },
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
// Advantages (design-time)
// ---------------------------------------------------------------------------

export const COMMON_ADVANTAGES = [
  { label: "Adjustable Casting Time",   strain: 10,   note: "+10 base; further reduces strain at cast time" },
  { label: "Affects Initiative",         strain: 30,   note: "Required if Skill Bonus targets Alertness and should affect initiative" },
  { label: "Multi-Taggable (2× total)", strain: 30,   note: "Aspect can be tagged 2× on the same roll" },
  { label: "Multi-Taggable (3× total)", strain: 60,   note: "" },
  { label: "Multi-Taggable (4× total)", strain: 100,  note: "" },
  { label: "Multi-Taggable (5× total)", strain: 150,  note: "" },
  { label: "Non-Ablative Armor",        strain: 0,    note: "Special: costs 5× the Effect strain — enter total manually" },
  { label: "Permanent Effect",          strain: 10,   note: "+10 to +50 depending on scope" },
  { label: "Reflexive Casting",         strain: 30,   note: "Can be used when it isn't your turn" },
  { label: "Skill Bonus (minor, +AB/2)",strain: 10,   note: "" },
  { label: "Skill Bonus (+AB)",         strain: 20,   note: "" },
  { label: "Skill Bonus (major)",       strain: 40,   note: "Max per rules" },
  { label: "Tunable Lethality",         strain: 60,   note: "Can be used lethally or non-lethally" },
  { label: "Custom",                    strain: 0,    note: "" },
];

// ---------------------------------------------------------------------------
// Disadvantages (design-time)
// Note: at-time-of-use modifiers (Available Elemental Source -10,
// Available Infused Source -40) are NOT design-time — they apply at
// casting and are NOT entered here.
// ---------------------------------------------------------------------------

export const COMMON_DISADVANTAGES = [
  { label: "Breaks Painfully",                 strain: -20,  note: "Damages user when jutsu ends unexpectedly" },
  { label: "Clear Path to Target",             strain: -5,   note: "Must see target with unobstructed (curved OK) path" },
  { label: "Clear and Straight Path",          strain: -10,  note: "Must see target with straight unobstructed path" },
  { label: "Elemental Requirement",            strain: -20,  note: "Cannot cast without nearby source of element. Not available for Wind." },
  { label: "Skill Penalty (irrelevant, 0)",    strain: 0,    note: "Penalty to skill you wouldn't use with this jutsu anyway" },
  { label: "Skill Penalty (minor, -10)",       strain: -10,  note: "Minor penalty to relevant-but-noncritical skill" },
  { label: "Skill Penalty (moderate, -20)",    strain: -20,  note: "Major penalty to noncritical, or minor to important skill" },
  { label: "Skill Penalty (severe, -30)",      strain: -30,  note: "Major penalty to important skill" },
  { label: "Skill Penalty (complete, -40)",    strain: -40,  note: "Completely eliminates an important skill for duration" },
  { label: "Special Requirement",              strain: -20,  note: "Typical range -10 to -30, GM's judgement" },
  { label: "Static Effect",                    strain: -10,  note: "Effect level cannot be varied at casting time" },
  { label: "Custom",                           strain: 0,    note: "" },
];

// ---------------------------------------------------------------------------
// Core calculation types and totals
// ---------------------------------------------------------------------------

export type EffectRangeType = "ab_times" | "custom";

export interface EffectSpec {
  rangeType: EffectRangeType;
  multiplier?: number;
  formula: string;
  strainPerLevel: number[];
}

export interface JutsuRow {
  key: string;
  label?: string;
  strain?: number | null;
  strainPerLevel?: number[];
  value?: string;
  note?: string;
}

export interface JutsuFeatures {
  rows: JutsuRow[];
  effectSpec: EffectSpec;
  notes?: string;
  // Legacy fallback fields
  effectFormula?: string;
  effectStrainPerLevel?: number[];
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
