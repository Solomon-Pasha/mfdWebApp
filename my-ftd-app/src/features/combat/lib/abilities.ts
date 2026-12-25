// ---------------------------------------------------------------------------
// features/combat/lib/abilities.ts
// Sorts a unit's combat skills and jutsu into the groups shown in the
// skills panel, and works out which of a target's abilities may be rolled
// against an attack.
//
// Only combat abilities are listed: the server's profile (CombatProfiles.cs)
// marks an ability as combat when it has a physical or mental attack or
// defence kind (atk:* / def:* tags), is a Movement skill, or is a non-Utility
// jutsu. Social, knowledge and crafting skills drop off the list.
//
// Groups (an ability can be in several):
//   Attack    can attack (atk:Melee/Ranged/Area/Mental), or role:Combat
//   Maneuver  can only maneuver (genjutsu, ambush, Maneuver jutsu), or role:Maneuver
//   Sprint    role:Movement, or a Sprint jutsu
//   Buff      role:Buff, a Buff jutsu, a jutsu with cast effects (buffs,
//             power-up aspect, armor, initiative) or a Skill Bonus advantage
//   Defence   can be rolled against a combat attack, or role:Defensive
// ---------------------------------------------------------------------------

import { signed } from "../../../shared/bonus/format";
import type {
  AbilityJutsu, AbilityProfile, AbilitySkill, ActiveArmor, ActiveBuff, AttackKind, CombatEffectsSpec, CombatEntity, CombatSession, CombatZone, EffectFormula, EntityAbilities,
  MovementDef, RollMod, WeaponOption,
} from "./types";
import { jutsuMoveCost } from "../board/movement";
import { chooseBuffs } from "./buffStacking";
import { clampAmount, clampDurability } from "../../../shared/amounts";
import { aspectBonusForRank } from "../../skills/lib/skillData";

export type AbilityGroup = "attack" | "maneuver" | "sprint" | "buff" | "defence";

export const GROUP_ORDER: AbilityGroup[] = ["attack", "maneuver", "sprint", "buff", "defence"];

export const GROUP_LABEL: Record<AbilityGroup, string> = {
  attack:   "Attack",
  maneuver: "Maneuver",
  sprint:   "Sprint",
  buff:     "Buff",
  defence:  "Defence",
};

/** Attack kinds that belong on the combat board (mirrors CombatProfiles.CombatKinds). */
export const COMBAT_KINDS: AttackKind[] = ["Melee", "Ranged", "Area", "Mental", "Genjutsu", "Ambush"];

const isCombatKind = (k: AttackKind) => COMBAT_KINDS.includes(k);

export type AbilityItem =
  | { kind: "skill"; skill: AbilitySkill; profile: AbilityProfile }
  | { kind: "jutsu"; jutsu: AbilityJutsu; profile: AbilityProfile };

function groupsFor(tags: string[], profile: AbilityProfile, jutsu?: AbilityJutsu): AbilityGroup[] {
  const out = new Set<AbilityGroup>();
  if (profile.canAttack || tags.includes("role:Combat")) out.add("attack");
  if ((profile.canManeuver && !profile.canAttack) || tags.includes("role:Maneuver")) out.add("maneuver");
  const fx = jutsu?.profile.effects;
  const moves = fx?.castTarget === "move";
  if (tags.includes("role:Movement") || jutsu?.type === "Sprint" || moves) out.add("sprint");
  // Cast effects (not push-on-hit / persistent attacks); a pure movement
  // jutsu sits under Movement only
  if (tags.includes("role:Buff") || jutsu?.hasSkillBonus || jutsu?.type === "Buff" || (!!fx?.cast && !moves) || fx?.rejuvenate) out.add("buff");
  if (profile.defendsAgainst.some(isCombatKind) || tags.includes("role:Defensive")) out.add("defence");
  return [...out];
}

export interface GroupedAbilities {
  groups: Record<AbilityGroup, AbilityItem[]>;
  /** Abilities left off the board (social, knowledge, utility…). */
  hidden: number;
}

/** Every combat ability bucketed by group, skills before jutsu. */
export function groupAbilities(a: EntityAbilities): GroupedAbilities {
  const groups: Record<AbilityGroup, AbilityItem[]> = {
    attack: [], maneuver: [], sprint: [], buff: [], defence: [],
  };
  let hidden = 0;
  for (const s of a.skills) {
    if (!s.profile.combat) { hidden++; continue; }
    const gs = groupsFor(s.tags, s.profile);
    if (!gs.length) { hidden++; continue; }
    for (const g of gs) groups[g].push({ kind: "skill", skill: s, profile: s.profile });
  }
  for (const j of a.jutsu) {
    if (!j.profile.combat) { hidden++; continue; }
    const gs = groupsFor(j.tags, j.profile, j);
    // A combat jutsu with no group (e.g. untagged Block) still shows under Defence
    for (const g of gs.length ? gs : (["defence"] as AbilityGroup[]))
      groups[g].push({ kind: "jutsu", jutsu: j, profile: j.profile });
  }
  return { groups, hidden };
}

/** Rank of a named skill (0 if the character doesn't have it). */
export function rankOf(skills: AbilitySkill[], name: string): number {
  return skills.find(s => s.name === name)?.rank ?? 0;
}

// ── Range ───────────────────────────────────────────────────────────────────

export const ANY_RANGE = 99;

function effectIndex(p: AbilityProfile, effect: number, length: number): number {
  return Math.min(Math.max(effect - (p.minEffect ?? 1), 0), length - 1);
}

/** Mirrors AbilityProfile.ClampEffect. */
export function clampEffect(p: AbilityProfile, effect: number): number {
  const min = p.minEffect ?? 1;
  // Static Effect: always the highest (mirrors AbilityProfile.ClampEffect)
  if (p.adv?.staticEffect) return Math.max(min, p.maxEffect);
  return Math.min(Math.max(effect, min), Math.max(min, p.maxEffect));
}

/** Castable Effects, lowest first. */
export function effectLevels(p: AbilityProfile): number[] {
  const min = p.minEffect ?? 1;
  return Array.from({ length: Math.max(1, p.maxEffect - min + 1) }, (_, i) => min + i);
}

export function rangeAt(p: AbilityProfile, effect: number): number {
  const r = p.rangeByEffect;
  return r && r.length ? r[effectIndex(p, effect, r.length)] : p.range;
}

/** Durability of the object the jutsu makes at an Effect — mirrors
 *  AbilityProfile.DurabilityAt (formula on the caster's level, else the
 *  per-Effect table, else fixed boxes; 1 to MAX_DURABILITY). */
export function durabilityAt(p: AbilityProfile, effect: number): number {
  const d = p.durabilityFormula ? evalFormula(p.durabilityFormula, effect, p.rank)
    : p.durabilityByEffect?.length ? p.durabilityByEffect[effectIndex(p, effect, p.durabilityByEffect.length)]
    : p.durability ?? 0;
  return clampDurability(d);
}

export function weaponAt(p: AbilityProfile, effect: number): number {
  const w = p.weaponByEffect;
  return w && w.length ? w[effectIndex(p, effect, w.length)] : p.weapon;
}

/** The weapon used unless another is picked: the best that reaches the
 *  target. Mirrors CombatController.ChooseWeapon. */
export function defaultWeapon(p: AbilityProfile, distance: number): WeaponOption | null {
  const all = p.weapons ?? [];
  return all.find(w => inRange(w.range, distance, false)) ?? all[0] ?? null;
}

/** A weapon skill used with one carried weapon. Mirrors AbilityProfile.With. */
export function withWeapon(p: AbilityProfile, w: WeaponOption | null): AbilityProfile {
  return w ? { ...p, weapon: w.rating, range: w.range } : p;
}

/** Short label: "self", "melee", "zone", "≤2", "any". */
export function rangeBadge(range: number): string {
  if (range <= -2) return "self";
  if (range === -1) return "melee";
  if (range === 0) return "zone";
  if (range >= ANY_RANGE) return "any";
  return `≤${range}`;
}

export function rangeText(range: number): string {
  if (range <= -2) return "Self only";
  if (range === -1) return "Melee — same zone";
  if (range === 0) return "Same zone";
  if (range >= ANY_RANGE) return "Any distance";
  return `Up to ${range} zone${range === 1 ? "" : "s"} away`;
}

/** Mirrors CombatProfiles.InRange. */
export function inRange(range: number, distance: number, isSelf: boolean): boolean {
  if (isSelf) return range <= -2;
  if (range <= -2) return false;
  return distance <= Math.max(0, range);
}

export function cpAt(p: AbilityProfile, effect: number, source = false): number {
  const c = p.cpPerEffect;
  const cp = c.length ? c[effectIndex(p, effect, c.length)] : 0;
  // Available Elemental Source: −10 strain (mirrors AbilityProfile.CpAt)
  if (!source || !p.sourceDiscount || cp === 0) return cp;
  const st = p.strainPerEffect;
  if (st && st.length) return Math.ceil(Math.max(5, st[effectIndex(p, effect, st.length)] - 10) / 5);
  return Math.max(1, cp - 2);
}

/** Roll ± from adv rows (Attack Bonus, Block Bonus …), mirroring
 *  CombatController.AdvRollMods. Conditional ones only when `condition`. */
export function advRollMods(mods: RollMod[] | undefined, effect: number, level: number, condition: boolean):
  { total: number; parts: string[] } {
  let total = 0;
  const parts: string[] = [];
  for (const m of mods ?? []) {
    if (m.conditional && !condition) continue;
    const v = Math.abs(evalFormula(m.formula, effect, level)) * (m.negative ? -1 : 1);
    total += v;
    parts.push(`${m.label} ${signed(v)}`);
  }
  return { total, parts };
}

/** Aspect Bonus: +1 per 10 levels, starting at 1 (one formula: skillData.ts). */
export const ab = aspectBonusForRank;

// ── Buffs (rules: Ninjutsu → Skill Bonus / Penalty; Buff Stacking) ─────────

const PHYSICAL: AttackKind[] = ["Melee", "Ranged", "Area"];

/** Skill lists with group tokens — mirrors SkillMatch.Matches (JutsuEffects.cs). */
export function matchesSkill(skills: string[] | null | undefined, p: AbilityProfile): boolean {
  if (!skills || skills.length === 0) return true;
  const kinds = [...p.attackKinds, ...p.defendsAgainst];
  return skills.some(t => {
    switch (t) {
      case "group:any": return true;
      case "group:melee": return kinds.includes("Melee");
      case "group:physical-combat": return kinds.some(k => PHYSICAL.includes(k));
      case "group:physical": return kinds.some(k => PHYSICAL.includes(k)) || p.name === "Athletics" || p.name === "Physique";
      default: return t.toLowerCase() === p.name.toLowerCase();
    }
  });
}

export const SKILL_GROUPS: { token: string; label: string }[] = [
  { token: "group:melee", label: "melee skills" },
  { token: "group:physical-combat", label: "physical combat skills" },
  { token: "group:physical", label: "physical skills" },
  { token: "group:any", label: "any roll" },
];

/** Mirrors SkillMatch.Describe. */
export function describeSkills(skills: string[] | null | undefined): string {
  if (!skills || skills.length === 0) return "any roll";
  return skills.map(t => SKILL_GROUPS.find(g => g.token === t)?.label ?? t).join(", ");
}

/** Mirrors ActiveBuff.Applies (CombatModels.cs). */
export function buffApplies(b: ActiveBuff, p: AbilityProfile): boolean {
  if (b.element) return p.elements.some(e => e.toLowerCase() === b.element!.toLowerCase());
  return matchesSkill(b.skills, p);
}

/** Mirrors ActiveBuff.Current: alt value, or the linked armor's rating. */
export function buffValue(b: ActiveBuff, holder: CombatEntity): number {
  if (b.linkedArmorId) {
    const a = (holder.armors ?? []).find(x => x.id === b.linkedArmorId);
    const v = a ? Math.ceil(a.rating * (b.armorK || 1) - 1e-9) : 0;
    return b.bonus < 0 ? -v : v;
  }
  return b.useAlt && b.altBonus !== null ? b.altBonus : b.bonus;
}

export function describeBuff(b: ActiveBuff, holder: CombatEntity): string {
  const v = buffValue(b, holder);
  return `${b.sourceName} ${signed(v)}${b.useAlt && b.altLabel ? ` (${b.altLabel})` : ""}`;
}

export function buffTargetText(b: { skills: string[]; element: string | null }): string {
  return b.element ? `${b.element} rolls` : describeSkills(b.skills);
}

/** "+2×Effect to melee skills for everyone in the zone · +AB while moving". */
export function describeBonus(b: {
  skills: string[]; element?: string | null; formula: EffectFormula; negative?: boolean;
  alt?: EffectFormula | null; altLabel?: string | null; who?: string;
}): string {
  const sign = b.negative ? "−" : "+";
  return `${sign}${describeFormula(b.formula)} to ${buffTargetText({ skills: b.skills, element: b.element ?? null })}`
    + (b.who === "zone" ? " for everyone in the zone" : "")
    + (b.alt ? ` · ${sign}${describeFormula(b.alt)} ${b.altLabel ?? ""}` : "");
}

/** Net buff on a roll of `p`: the buffs the roller's combination stunts allow
 *  (chooseBuffs) plus every debuff. Mirrors CombatEntity.BuffTerms. */
export function buffTotal(entity: CombatEntity, p: AbilityProfile): { total: number; parts: string[] } {
  const applying = entity.buffs.filter(b => buffApplies(b, p)).map(b => ({ buff: b, value: buffValue(b, entity) }));
  const parts: string[] = [];
  let total = 0;
  for (const x of chooseBuffs(applying, entity.ownedCombinations ?? [])) {
    total += x.value;
    parts.push(describeBuff(x.buff, entity));
  }
  for (const x of applying.filter(x => x.value < 0)) { total += x.value; parts.push(describeBuff(x.buff, entity)); }
  return { total, parts };
}

/** The gross physical skills that worn armour slows (rules: Armor). Mirrors ItemRules.MobilitySkills. */
export const MOBILITY_SKILLS = ["Athletics", "Taijutsu", "Melee Weapons", "Ranged Weapons"];
/** Mirrors ItemRules.MobilityPenaltyPerPoint. */
export const MOBILITY_PER_POINT = 3;

/** Mirrors CombatEntity.ArmourPenalty: −3 per point of the highest worn rating,
 *  on the four physical skills only. Kept apart from buffTotal (Buff Stacking). */
export function armourPenalty(
  entity: CombatEntity, p: Pick<AbilityProfile, "kind" | "name"> & { levelSkill?: string | null },
): { value: number; part: string } | null {
  const skill = p.kind === "skill" ? p.name : p.levelSkill ?? null;
  if (!skill || !MOBILITY_SKILLS.includes(skill)) return null;
  const worn = (entity.armors ?? []).filter(a => a.itemId != null && a.rating > 0)
    .reduce<ActiveArmor | null>((best, a) => (best === null || a.rating > best.rating ? a : best), null);
  if (!worn) return null;
  const value = -MOBILITY_PER_POINT * worn.rating;
  return { value, part: `${worn.sourceName} (armour ${worn.rating}) ${signed(value)}` };
}

/** Mirrors EffectFormula.Eval ("armor" is filled in from the armor at cast). */
export function evalFormula(f: EffectFormula, effect: number, level: number): number {
  let v: number;
  switch (f.kind) {
    case "level": v = f.k === 0 ? 0 : level / f.k; break;
    case "ab":    v = f.k * ab(level); break;
    case "flat":  v = f.k; break;
    case "armor": v = 0; break;
    default:      v = f.k * effect;
  }
  return clampAmount(f.round === "down" ? Math.floor(v) : Math.ceil(v - 1e-9));
}

export function describeFormula(f: EffectFormula): string {
  const k = +f.k.toFixed(2);
  switch (f.kind) {
    case "level": return `level/${k}`;
    case "ab":    return k === 1 ? "AB" : `${k}×AB`;
    case "flat":  return `${k}`;
    case "armor": return k === 1 ? "current armor" : `${k}×armor`;
    default:      return k === 1 ? "Effect" : `${k}×Effect`;
  }
}

/** One-line summary of what a cast does, for the skills panel. */
export function effectsSummary(fx: CombatEffectsSpec): string {
  const bits: string[] = [];
  for (const b of fx.buffs)
    bits.push(`${b.negative ? "−" : "+"}${describeFormula(b.formula)} ${buffTargetText(b)}${b.who === "zone" ? " (zone)" : ""}`);
  if (fx.powerUp) bits.push(`“${fx.powerUp.aspect || "aspect"}” ${describeFormula(fx.powerUp.tags)} tags`);
  if (fx.armor) bits.push(`Armor ${describeFormula(fx.armor.rating)}${fx.armor.ablative ? " (ablative)" : ""}`);
  if (fx.initiative) bits.push(`+${describeFormula(fx.initiative)} initiative`);
  if (fx.movement) bits.push(`${fx.movement.who === "self" ? "move" : "push target"} ${describeFormula(fx.movement.zones)} zones` +
    `${fx.movement.straight ? " (straight)" : ""}${fx.movement.ignoreBorder ? `, ignore ${describeFormula(fx.movement.ignoreBorder)} border` : ""}`);
  if (fx.zone) {
    const z = fx.zone;
    const parts: string[] = [];
    if (z.aspect) parts.push(`“${z.aspect}”`);
    if (z.border) parts.push(`border ${z.borderMode === "add" ? "+" : "≥"}${describeFormula(z.border)}`);
    for (const b of z.buffs) parts.push(`${b.negative ? "−" : "+"}${describeFormula(b.formula)} ${buffTargetText(b)}`);
    if (z.hazardStress) parts.push(`${describeFormula(z.hazardStress)} stress/round`);
    if (z.hazardAttack) parts.push(`attack/round`);
    bits.push(`zone: ${parts.join(", ") || "effect"}`);
  }
  if (fx.construct) bits.push(fx.construct.kind === "persistent" ? "stays up (free reuse)"
    : `barrier${fx.construct.trapsTarget ? ", traps" : ""}`);
  if (fx.rejuvenate) bits.push("clears an ally's physical stress");
  if (fx.bendSpace) bits.push(`${fx.bendSpace.uses} border changes`);
  return bits.join(" · ");
}

/** Zones a movement jutsu reaches from `from` at an Effect (H1) — mirrors
 *  CombatController.CheckJutsuMove (without the full-zone / trap checks). */
export function moveReach(zones: CombatZone[], from: CombatZone, p: AbilityProfile, mv: MovementDef, effect: number): CombatZone[] {
  const n = Math.max(0, evalFormula(mv.zones, effect, p.rank));
  // A Border check (Substitution) is rolled on the server instead of paid for here
  const ignore = mv.borderCheck ? 1000 : mv.ignoreBorder ? Math.max(0, evalFormula(mv.ignoreBorder, effect, p.rank)) : 0;
  return zones.filter(z => {
    if (z.id === from.id) return false;
    const c = jutsuMoveCost(zones, from, z, n, ignore, mv.straight);
    return c !== null && c <= n;
  });
}

/** How long a cast lasts, mirroring Cast on the server: 1 round per turn
 *  of Duration, rounded up; past 10 minutes (200 turns), the whole fight. */
export function buffRounds(durationTurns: number | null): number | null {
  if (durationTurns === null || durationTurns > 200) return null;
  return Math.max(1, Math.ceil(durationTurns));
}

// ── Defence check ───────────────────────────────────────────────────────────

/** What a defender can usually roll against each kind (for display). */
export const TYPICAL_DEFENCE: Record<AttackKind, string> = {
  Melee:      "Athletics, Taijutsu, Melee Weapons",
  Ranged:     "Athletics or a barrier (melee skills in the same zone)",
  Area:       "Athletics",
  Mental:     "Resolve",
  Genjutsu:   "Alertness",
  Ambush:     "Alertness",
  Deceive:    "Deceit, Empathy",
  Assess:     "Deceit, Rapport",
  Threaten:   "Resolve",
  TakeCharge: "Presence, Resolve",
  ChitChat:   "Empathy, Presence",
};

export interface DefenceOption {
  item: AbilityItem;
  /** The exchange resolves as melee — a winning counter-skill hurts the attacker. */
  meleeExchange: boolean;
}

/** Mirrors CombatProfiles.CanDefend. */
export function canDefend(defence: AbilityProfile, attack: AbilityProfile, sameZone: boolean) {
  for (const k of attack.attackKinds)
    if (defence.defendsAgainst.includes(k))
      return { ok: true, meleeExchange: k === "Melee" && defence.counters };
  if (sameZone && attack.attackKinds.includes("Ranged") && defence.defendsAgainst.includes("Melee"))
    return { ok: true, meleeExchange: defence.counters };
  return { ok: false, meleeExchange: false };
}

/** Mirrors the handseal check (CombatController.Turns.cs CheckHandseals): a unit
 *  holding a melee weapon can't use a jutsu that needs handseals. Null when it can. */
export function handsealBlock(
  user: { held?: { name: string } | null }, p: Pick<AbilityProfile, "needsHandseals">,
): string | null {
  if (!p.needsHandseals || !user.held) return null;
  return `holding ${user.held.name}: drop it to use this`;
}

/** The target's abilities that may be rolled against this attack, best first. */
export function defenceOptions(
  target: EntityAbilities, attack: AbilityProfile, sameZone: boolean, defender?: { held?: { name: string } | null },
): DefenceOption[] {
  const all: AbilityItem[] = [
    ...target.skills.map(s => ({ kind: "skill" as const, skill: s, profile: s.profile })),
    ...target.jutsu.map(j => ({ kind: "jutsu" as const, jutsu: j, profile: j.profile })),
  ];
  // A defence jutsu needing handseals isn't offered while the defender holds a weapon
  const offered = defender ? all.filter(i => !handsealBlock(defender, i.profile)) : all;
  return offered
    .map(item => ({ item, check: canDefend(item.profile, attack, sameZone) }))
    .filter(x => x.check.ok)
    .map(x => ({ item: x.item, meleeExchange: x.check.meleeExchange }))
    .sort((a, b) => b.item.profile.rank - a.item.profile.rank);
}

export function refOf(item: AbilityItem) {
  return item.kind === "skill"
    ? { kind: "skill" as const, name: item.skill.name }
    : { kind: "jutsu" as const, jutsuId: item.jutsu.jutsuId };
}

export function itemKey(item: AbilityItem): string {
  return item.kind === "skill" ? `s:${item.skill.name}` : `j:${item.jutsu.jutsuId}`;
}

export function itemName(item: AbilityItem): string {
  return item.kind === "skill" ? item.skill.name : item.jutsu.name;
}

// ── Dispel (ruling: a caster may end its own jutsu at any time) ────────────

/** One of a caster's jutsu that is still up somewhere, and what it left. */
export interface ActiveJutsu {
  jutsuId: number;
  name: string;
  parts: string[];
  /** A persistent jutsu that is up: attacking with it again casts nothing. */
  up?: boolean;
}

/**
 * Everything a unit's jutsu still have on the board, grouped by jutsu —
 * mirrors what POST .../entities/{id}/dispel/{jutsuId} removes: buffs and
 * armor on any unit, power-up and zone aspects, initiative bonuses, zone
 * effects and constructs made by this caster.
 */
export function activeJutsuOf(session: CombatSession, casterId: string): ActiveJutsu[] {
  const byId = new Map<number, ActiveJutsu>();
  const named = new Set<number>(); // has a real jutsu name, not just aspect text
  const add = (jutsuId: number | null | undefined, name: string, part: string, isAspect = false) => {
    if (jutsuId == null) return;
    const j = byId.get(jutsuId) ?? { jutsuId, name, parts: [] };
    if (!isAspect && !named.has(jutsuId)) { j.name = name; named.add(jutsuId); }
    if (!j.parts.includes(part)) j.parts.push(part);
    byId.set(jutsuId, j);
  };
  const nameOf = (id: string) => (id === casterId ? "self" : session.entities[id]?.name ?? "?");
  for (const fx of session.zoneEffects ?? [])
    if (fx.casterId === casterId) add(fx.jutsuId, fx.name, `zone: ${fx.zoneLabel}`);
  for (const c of session.constructs ?? [])
    if (c.casterId === casterId) {
      add(c.jutsuId, c.name, c.kind === "persistent" ? "up" : "barrier");
      const j = c.jutsuId != null ? byId.get(c.jutsuId) : undefined;
      if (j && c.kind === "persistent") j.up = true;
    }
  for (const z of session.zones)
    for (const a of z.zoneAspects)
      if (a.sourceCasterId === casterId) add(a.sourceJutsuId, a.text, `“${a.text}” on ${z.label}`, true);
  for (const u of Object.values(session.entities)) {
    for (const b of u.buffs)
      if (b.casterId === casterId && !b.zoneEffectId) add(b.jutsuId, b.sourceName, `buff on ${nameOf(u.id)}`);
    for (const a of u.armors ?? [])
      if (a.casterId === casterId) add(a.jutsuId, a.sourceName, `armor on ${nameOf(u.id)}`);
    for (const a of u.temporaryAspects)
      if (a.sourceCasterId === casterId) add(a.sourceJutsuId, a.text, `“${a.text}” on ${nameOf(u.id)}`, true);
    for (const b of u.initiativeBonuses ?? [])
      if (b.casterId === casterId) add(b.jutsuId, b.sourceName, `initiative on ${nameOf(u.id)}`);
  }
  return [...byId.values()];
}
