// ---------------------------------------------------------------------------
// stunts.ts
// Stunt types, the registry hook and the requirement checker
// (rules: Stunts; Buff Stacking → combination stunts). Mirrors
// Models/Stunts.cs and Controllers/StuntsController.cs — change both sides
// together.
//
// Bloodlines are stunts tagged "stunt:Bloodline" (0 XP, innate); a
// bloodline requirement is a stunt requirement on one of them.
//
// Requirements are checked here, not refused by the server: like the Skill
// Pyramid, unmet requirements are flagged in the character creator but
// don't block saving (the QM has the last word). Custom skills and jutsu
// carry the same requirements shape (PrerequisitesJson; parsePrerequisites).
//
// Passive bonuses (StuntBonusGroup; owner's formula, Dec 2026):
//   (Highest | Lowest) of { (+/−) N × (skill level | AB) to (Skill),
//                           capped by n × (skill level) }
// evaluated by stuntBonusesFor — mirrors StuntBonusCalc in Models/Stunts.cs.
// Stunt actions (Kamui: Space Stretch…) are jutsu tagged stunt:Action that
// require their stunt; their level follows features.levelSkill.
// ---------------------------------------------------------------------------

import { useMemo } from "react";
import type { BuffDef } from "../../combat/lib/types";
import { MAX_SKILL_LEVEL } from "../../jutsu/lib/jutsuCalc";
import { aspectBonusForRank } from "../../skills/lib/skillData";
import { clampAmount } from "../../../shared/amounts";
import { useApi } from "../../../shared/useApi";

export const STUNT_CATEGORIES = [
  "General", "Combat", "Combination", "Ninjutsu", "Sealing", "Summoning",
  "Social", "Knowledge", "Physical", "Bloodline", "Other",
] as const;

/** Tag ids (StuntTags in Models/Stunts.cs). */
export const STUNT_TAG = {
  bloodline: "stunt:Bloodline",
  combination: "stunt:Combination",
  martialArt: "stunt:MartialArt",
  notPurchasable: "stunt:NotPurchasable",
  repeatable: "stunt:Repeatable",
  draft: "stunt:Draft",
  /** On a jutsu: a stunt's action. No XP; level = rank in features.levelSkill. */
  action: "stunt:Action",
} as const;

export { JUTSU_ELEMENTS } from "../../../shared/elements";

export interface SkillRequirement {
  skill: string;
  minRank: number;
  /** Met if any one of these is at minRank ("Level 20 in one of …"). */
  anyOf?: string[] | null;
}

/** A specific jutsu, or `count` jutsu of an element ("Any" = one element of your choice). */
export interface JutsuRequirement {
  jutsuId?: number | null;
  name?: string | null;
  element?: string | null;
  minLevel?: number | null;
  count?: number | null;
}

export interface StuntRequirement {
  stuntId: number;
  name?: string | null;
}

export interface StuntPrerequisites {
  skills: SkillRequirement[];
  jutsu: JutsuRequirement[];
  stunts: StuntRequirement[];
  other?: string | null;
}

export interface CombinationPart {
  kind: "jutsu" | "element" | "other";
  jutsuId?: number | null;
  element?: string | null;
  label: string;
}

/** One term: (+/−) k × (level | AB of source), or flat k, to each target. */
export interface StuntBonusTerm {
  negative: boolean;
  k: number;
  basis: "level" | "ab" | "flat";
  /** Skill whose level / AB is used; empty = the target itself. */
  source?: string | null;
  targets: string[];
  round: "down" | "up" | "nearest";
  /** n × a skill's level (empty = source). total: level + bonus ≤ cap; bonus: bonus ≤ cap. */
  cap?: { k: number; skill?: string | null; applies: "total" | "bonus" } | null;
}

/** Highest / lowest of its terms, per target. Groups add up, except groups
 *  sharing a `stack` name, where only the largest counts. A `condition`
 *  group is shown but never applied automatically. */
export interface StuntBonusGroup {
  pick: "highest" | "lowest";
  condition?: string | null;
  stack?: string | null;
  terms: StuntBonusTerm[];
}

export interface StuntEffect {
  /** Legacy BuffDef bonuses (replaced by `bonuses`). */
  buffs?: BuffDef[] | null;
  combines?: CombinationPart[] | null;
  unlocksSkills?: string[] | null;
  bonuses?: StuntBonusGroup[] | null;
}

export interface Stunt {
  id: number;
  name: string;
  description: string | null;
  category: string;
  xpCost: number;
  prerequisites: StuntPrerequisites;
  effect: StuntEffect;
  effectText: string | null;
  notes: string | null;
  tags: string[];
  isCanonical: boolean;
  creatorId: string | null;
  /** You may change it: your own, ownerless, or you are an admin. */
  canEdit?: boolean;
  updatedAt: string;
}

/** A stunt on a character sheet (CharacterStunt in Models/Stunts.cs). */
export interface CharacterStunt {
  stuntId: number;
  name: string;
  xpCost: number;
  note?: string | null;
}

export const EMPTY_PREREQUISITES: StuntPrerequisites = { skills: [], jutsu: [], stunts: [], other: null };

export function isBloodline(s: Pick<Stunt, "tags">): boolean {
  return s.tags.includes(STUNT_TAG.bloodline);
}

function normalisePrerequisites(p: Partial<StuntPrerequisites> | null | undefined): StuntPrerequisites {
  return { skills: p?.skills ?? [], jutsu: p?.jutsu ?? [], stunts: p?.stunts ?? [], other: p?.other ?? null };
}

/** Reads a PrerequisitesJson column (skills, jutsu): "{}" / bad JSON = none. */
export function parsePrerequisites(json: string | null | undefined): StuntPrerequisites {
  if (!json) return normalisePrerequisites(null);
  try { return normalisePrerequisites(JSON.parse(json)); } catch { return normalisePrerequisites(null); }
}

export function hasPrerequisites(p: StuntPrerequisites): boolean {
  return p.skills.length + p.jutsu.length + p.stunts.length > 0 || !!p.other;
}

/** Fills missing lists so older / partial JSON is safe to read. */
export function normaliseStunt(raw: Stunt): Stunt {
  const e = raw.effect ?? {};
  return {
    ...raw,
    tags: raw.tags ?? [],
    effect: {
      ...e,
      buffs: e.buffs ?? [],
      unlocksSkills: e.unlocksSkills ?? [],
      bonuses: (e.bonuses ?? []).map((g) => ({ ...g, pick: g.pick ?? "highest", terms: g.terms ?? [] })),
    },
    prerequisites: normalisePrerequisites(raw.prerequisites),
  };
}

/** Loads GET /api/stunts. Bump refreshKey to reload. */
export function useStunts(apiBaseUrl = "/api", refreshKey = 0) {
  const { data, loading, error } = useApi<Stunt[]>(`${apiBaseUrl}/stunts`, [], refreshKey);
  const stunts = useMemo(() => data.map(normaliseStunt), [data]);
  return { stunts, loading, error };
}

// ---------------------------------------------------------------------------
// Describing and checking requirements
// ---------------------------------------------------------------------------

export function describeSkillReq(r: SkillRequirement): string {
  const name = r.anyOf && r.anyOf.length > 1 ? `one of ${r.anyOf.join(" / ")}` : r.skill;
  return `${name} ${r.minRank}+`;
}

export function describeJutsuReq(r: JutsuRequirement): string {
  const lvl = r.minLevel ? ` ${r.minLevel}+` : "";
  if (r.jutsuId != null) return `${r.name ?? `Jutsu #${r.jutsuId}`}${lvl}`;
  const n = r.count && r.count > 1 ? `${r.count}× ` : "a ";
  const el = r.element === "Any" ? "one element" : `${r.element}`;
  return `${n}${el} jutsu${r.count && r.count > 1 ? "s" : ""}${lvl ? ` at level${lvl}` : ""}`;
}

/** Every requirement of a stunt as one line of text (lists, pickers). */
export function describePrerequisites(p: StuntPrerequisites, stuntName: (id: number) => string | undefined): string[] {
  return [
    ...p.skills.map(describeSkillReq),
    ...p.jutsu.map(describeJutsuReq),
    ...p.stunts.map((s) => stuntName(s.stuntId) ?? s.name ?? `Stunt #${s.stuntId}`),
    ...(p.other ? [p.other] : []),
  ];
}

/** What the checker needs to know about a sheet. */
export interface SheetForRequirements {
  skillRanks: Record<string, number>;
  /** jutsu id → level */
  jutsuLevels: Record<number, number>;
  jutsuElement: (id: number) => string | undefined;
  stuntIds: Set<number>;
}

export interface RequirementStatus {
  text: string;
  /** null = can't be checked by the app (prerequisites.other). */
  met: boolean | null;
}

export function checkRequirements(
  stunt: Pick<Stunt, "prerequisites">,
  sheet: SheetForRequirements,
  stuntName: (id: number) => string | undefined
): RequirementStatus[] {
  const p = stunt.prerequisites;
  const out: RequirementStatus[] = [];
  const rank = (s: string) => sheet.skillRanks[s] ?? 0;

  for (const r of p.skills) {
    const names = r.anyOf && r.anyOf.length > 0 ? r.anyOf : [r.skill];
    out.push({ text: describeSkillReq(r), met: names.some((n) => rank(n) >= r.minRank) });
  }
  for (const r of p.jutsu) {
    const min = r.minLevel ?? 0;
    let met: boolean;
    if (r.jutsuId != null) {
      const lvl = sheet.jutsuLevels[r.jutsuId];
      met = lvl !== undefined && lvl >= min;
    } else {
      const need = Math.max(1, r.count ?? 1);
      const perElement = new Map<string, number>();
      for (const [idStr, lvl] of Object.entries(sheet.jutsuLevels)) {
        if (lvl < min) continue;
        const el = sheet.jutsuElement(Number(idStr)) ?? "?";
        perElement.set(el, (perElement.get(el) ?? 0) + 1);
      }
      met = r.element === "Any"
        ? [...perElement.entries()].some(([el, n]) => el !== "None" && n >= need)
        : (perElement.get(r.element ?? "") ?? 0) >= need;
    }
    out.push({ text: describeJutsuReq(r), met });
  }
  for (const r of p.stunts) {
    out.push({ text: stuntName(r.stuntId) ?? r.name ?? `Stunt #${r.stuntId}`, met: sheet.stuntIds.has(r.stuntId) });
  }
  if (p.other) out.push({ text: p.other, met: null });
  return out;
}

/** Checkable requirements all met (unknown "other" text doesn't count) —
 *  RequirementsMet in Models/Stunts.cs. Stunts with unmet ones give no bonus. */
export function requirementsMet(statuses: RequirementStatus[]): boolean {
  return statuses.every((s) => s.met !== false);
}

// ---------------------------------------------------------------------------
// Passive bonuses (StuntBonusCalc in Models/Stunts.cs)
// ---------------------------------------------------------------------------

const sameSkill = (a?: string | null, b?: string | null) =>
  (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

function roundBy(v: number, mode: string): number {
  if (mode === "up") return clampAmount(Math.ceil(v - 1e-9));
  if (mode === "nearest") return clampAmount(Math.sign(v) * Math.round(Math.abs(v)));
  return clampAmount(Math.floor(v + 1e-9));
}

/** A skill or jutsu a bonus might apply to (BonusSubject in Models/Stunts.cs).
 *  rank = base skill rank, or the jutsu's level. */
export interface BonusSubject {
  name: string;
  kind: "skill" | "jutsu";
  rank: number;
  category?: string | null;
  tags?: string[];
  element?: string | null;
}

/** Target token prefixes: a skill category, or a tag id (skills or jutsu). */
export const TARGET_CATEGORY = "category:";
export const TARGET_TAG = "tag:";

/** Does a target token pick out this skill / jutsu? (TargetMatches in C#)
 *  Plain names match skills only; "category:combat" a skill category;
 *  "tag:role:Combat" anything with that tag ("tag:elem:Fire" also matches
 *  a jutsu whose element is Fire). */
export function targetMatches(token: string, s: BonusSubject): boolean {
  const t = token.trim();
  const lower = t.toLowerCase();
  if (lower.startsWith(TARGET_CATEGORY)) return s.kind === "skill" && sameSkill(t.slice(TARGET_CATEGORY.length), s.category);
  if (lower.startsWith(TARGET_TAG)) {
    const tag = t.slice(TARGET_TAG.length).trim();
    if ((s.tags ?? []).some((x) => sameSkill(x, tag))) return true;
    return tag.toLowerCase().startsWith("elem:") && sameSkill(tag.slice(5), s.element && s.element !== "None" ? s.element : null);
  }
  return s.kind === "skill" && sameSkill(t, s.name);
}

/** A plain skill name as a subject (no tags / category known). */
const asSubject = (target: string | BonusSubject, rankOf: (s: string) => number): BonusSubject =>
  typeof target === "string" ? { name: target, kind: "skill", rank: rankOf(target) } : target;

/** One term's value for a target, from base ranks (bonuses never chain).
 *  Empty source / cap skill = the target itself (a jutsu: its level). */
export function termValue(t: StuntBonusTerm, target: string | BonusSubject, rankOf: (s: string) => number): number {
  const subj = asSubject(target, rankOf);
  const rk = (skill?: string | null) => (skill?.trim() ? rankOf(skill) : subj.rank);
  const src = rk(t.source);
  const raw = t.basis === "flat" ? t.k : t.basis === "ab" ? t.k * aspectBonusForRank(src) : t.k * src;
  let v = Math.max(0, roundBy(raw, t.round ?? "down"));
  if (t.cap) {
    const capRank = t.cap.skill?.trim() ? rankOf(t.cap.skill) : src;
    const limit = clampAmount(Math.floor(t.cap.k * capRank + 1e-9));
    v = t.cap.applies === "bonus" ? Math.min(v, limit) : Math.min(v, Math.max(0, limit - subj.rank));
  }
  return t.negative ? -v : v;
}

export function groupValue(g: StuntBonusGroup, target: string | BonusSubject, rankOf: (s: string) => number): number | null {
  const subj = asSubject(target, rankOf);
  const values = g.terms.filter((t) => t.targets.some((x) => targetMatches(x, subj))).map((t) => termValue(t, subj, rankOf));
  if (values.length === 0) return null;
  return g.pick === "lowest" ? Math.min(...values) : Math.max(...values);
}

export interface StuntBonusPart { stunt: string; value: number }

/** Unconditional bonuses to `target` from these stunts (requirements
 *  already checked by the caller). */
export function stuntBonusesFor(target: string | BonusSubject, stunts: { name: string; effect: StuntEffect }[],
  rankOf: (s: string) => number): StuntBonusPart[] {
  const parts: StuntBonusPart[] = [];
  const stacked = new Map<string, StuntBonusPart>();
  for (const st of stunts) for (const g of st.effect.bonuses ?? []) {
    if (g.condition?.trim()) continue;
    const v = groupValue(g, target, rankOf);
    if (v == null || v === 0) continue;
    const part = { stunt: st.name, value: v };
    const key = g.stack?.trim().toLowerCase();
    if (!key) parts.push(part);
    else {
      const best = stacked.get(key);
      if (!best || Math.abs(v) >= Math.abs(best.value)) stacked.set(key, part);
    }
  }
  return [...parts, ...stacked.values()];
}

/** Every skill a stunt's bonuses mention. */
export function bonusTargets(e: StuntEffect): string[] {
  const out = new Set<string>();
  for (const g of e.bonuses ?? []) for (const t of g.terms) for (const x of t.targets) out.add(x);
  return [...out];
}

const fraction = (k: number) => {
  for (const d of [2, 3, 4, 5, 6, 8, 10]) {
    const n = k * d;
    if (Math.abs(n - Math.round(n)) < 1e-6 && Math.round(n) < d) return `${Math.round(n)}/${d}`;
  }
  return `${+k.toFixed(2)}`;
};

/** "category:combat" → "combat skills", "tag:elem:Fire" → "Fire jutsu / skills". */
export function describeTarget(token: string): string {
  const t = token.trim();
  const lower = t.toLowerCase();
  if (lower.startsWith(TARGET_CATEGORY)) return `${t.slice(TARGET_CATEGORY.length)} skills`;
  if (lower.startsWith(TARGET_TAG)) {
    const tag = t.slice(TARGET_TAG.length);
    if (tag.toLowerCase().startsWith("elem:")) return `${tag.slice(5)} jutsu`;
    return `anything tagged ${tag}`;
  }
  return t;
}

export function describeTerm(t: StuntBonusTerm): string {
  const sign = t.negative ? "−" : "+";
  const src = t.source?.trim() || "own";
  const amount = t.basis === "flat" ? `${t.k}`
    : t.basis === "ab" ? `${t.k === 1 ? "" : `${+t.k.toFixed(2)}×`}${src} AB`
    : `${fraction(t.k)} ${src} level`;
  const cap = t.cap
    ? `, capped at ${t.cap.k === 1 ? "" : `${+t.cap.k.toFixed(2)}× `}${t.cap.skill?.trim() || src} level${t.cap.applies === "bonus" ? " (bonus)" : ""}`
    : "";
  return `${sign}${amount} to ${t.targets.map(describeTarget).join(", ") || "—"}${cap}`;
}

export function describeBonusGroup(g: StuntBonusGroup): string {
  const body = g.terms.length === 1 ? describeTerm(g.terms[0]) : `${g.pick} of: ${g.terms.map(describeTerm).join("; ")}`;
  return (g.condition?.trim() ? `${body} (when ${g.condition.trim()})` : body);
}

/**
 * Pair stunts a three-way combination needs (Buff Stacking 5.2): every
 * pair of its parts must be covered by a two-part combination stunt.
 * Returns the labels of the pairs no known stunt covers.
 */
export function missingComboPairs(parts: CombinationPart[], all: Stunt[]): string[] {
  if (parts.length !== 3) return [];
  const key = (p: CombinationPart) =>
    p.kind === "jutsu" ? `j:${p.jutsuId}` : p.kind === "element" ? `e:${p.element}` : `o:${p.label.trim().toLowerCase()}`;
  const pairs = all
    .map((s) => s.effect.combines)
    .filter((c): c is CombinationPart[] => !!c && c.length === 2)
    .map((c) => new Set(c.map(key)));
  const missing: string[] = [];
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) {
    const a = key(parts[i]), b = key(parts[j]);
    if (!pairs.some((s) => s.has(a) && s.has(b))) missing.push(`${parts[i].label} + ${parts[j].label}`);
  }
  return missing;
}

/** Combination cost (Buff Stacking 6): 2 buffs 100 XP, 3 buffs 200 XP. */
export const combinationCost = (parts: number) => (parts <= 2 ? 100 : 200);

export const clampLevel = (n: number) => Math.max(0, Math.min(MAX_SKILL_LEVEL, Math.round(n) || 0));

// ---------------------------------------------------------------------------
// Reverse links: which stunts a skill / jutsu matters to (skill & jutsu
// lists and editors).
// ---------------------------------------------------------------------------

export interface StuntLink { stunt: Stunt; why: string; kind: "requires" | "unlocks" | "combines" | "bonus"; }

export function stuntsForSkill(skill: string, stunts: Stunt[],
  info?: { category?: string | null; tags?: string[] }): StuntLink[] {
  const subject: BonusSubject = { name: skill, kind: "skill", rank: 0, category: info?.category, tags: info?.tags };
  const out: StuntLink[] = [];
  for (const s of stunts) {
    for (const r of s.prerequisites.skills) {
      const names = r.anyOf && r.anyOf.length ? r.anyOf : [r.skill];
      if (names.includes(skill)) out.push({ stunt: s, why: describeSkillReq(r), kind: "requires" });
    }
    if (s.effect.unlocksSkills?.includes(skill)) out.push({ stunt: s, why: "unlocks it", kind: "unlocks" });
    for (const g of s.effect.bonuses ?? [])
      if (g.terms.some((t) => t.targets.some((x) => targetMatches(x, subject))))
        out.push({ stunt: s, why: describeBonusGroup(g), kind: "bonus" });
  }
  return out;
}

export function stuntsForJutsu(jutsuId: number, element: string | undefined, stunts: Stunt[],
  info?: { name?: string; tags?: string[] }): StuntLink[] {
  const out: StuntLink[] = [];
  const subject: BonusSubject = { name: info?.name ?? "", kind: "jutsu", rank: 0, tags: info?.tags, element };
  for (const s of stunts) {
    for (const g of s.effect.bonuses ?? [])
      if (g.terms.some((t) => t.targets.some((x) => targetMatches(x, subject))))
        out.push({ stunt: s, why: describeBonusGroup(g), kind: "bonus" });
    for (const r of s.prerequisites.jutsu) {
      if (r.jutsuId === jutsuId) out.push({ stunt: s, why: describeJutsuReq(r), kind: "requires" });
      else if (r.jutsuId == null && (r.element === element || (r.element === "Any" && element && element !== "None")))
        out.push({ stunt: s, why: `counts toward ${describeJutsuReq(r)}`, kind: "requires" });
    }
    const parts = s.effect.combines ?? [];
    if (parts.some((p) => p.jutsuId === jutsuId || (p.kind === "element" && p.element === element)))
      out.push({ stunt: s, why: `combination: ${parts.map((c) => c.label).join(" + ")}`, kind: "combines" });
  }
  return out;
}

/** One-line tooltip for a list badge. */
export function describeLinks(links: StuntLink[]): string {
  return links.map((l) => `${l.stunt.name} — ${l.why}`).join("\n");
}
