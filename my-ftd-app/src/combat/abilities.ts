// ---------------------------------------------------------------------------
// combat/abilities.ts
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
//   Buff      role:Buff, or a jutsu with a Skill Bonus advantage
//   Defence   can be rolled against a combat attack, or role:Defensive
// ---------------------------------------------------------------------------

import type {
  AbilityJutsu, AbilityProfile, AbilitySkill, AttackKind, EntityAbilities,
} from "./types";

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
  if (tags.includes("role:Movement") || jutsu?.type === "Sprint") out.add("sprint");
  if (tags.includes("role:Buff") || jutsu?.hasSkillBonus) out.add("buff");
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

export function rangeAt(p: AbilityProfile, effect: number): number {
  const r = p.rangeByEffect;
  return r && r.length ? r[Math.min(Math.max(effect, 1), r.length) - 1] : p.range;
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

export function cpAt(p: AbilityProfile, effect: number): number {
  const c = p.cpPerEffect;
  return c.length ? c[Math.min(Math.max(effect, 1), c.length) - 1] : 0;
}

/** Aspect Bonus: +1 per 10 levels, starting at 1. */
export function ab(rank: number): number {
  return 1 + Math.floor(Math.max(0, rank) / 10);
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

/** The target's abilities that may be rolled against this attack, best first. */
export function defenceOptions(
  target: EntityAbilities, attack: AbilityProfile, sameZone: boolean,
): DefenceOption[] {
  const all: AbilityItem[] = [
    ...target.skills.map(s => ({ kind: "skill" as const, skill: s, profile: s.profile })),
    ...target.jutsu.map(j => ({ kind: "jutsu" as const, jutsu: j, profile: j.profile })),
  ];
  return all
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
