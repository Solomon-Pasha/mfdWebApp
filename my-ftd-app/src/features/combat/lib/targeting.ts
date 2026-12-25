// ---------------------------------------------------------------------------
// targeting.ts
// Choosing who or where an ability is used on (rules: Range; Attack; Jutsu
// Design → AOE). Plain functions, no React or Pixi: what an ability can
// reach, what an area would catch, and what each pick leads to — a dialog,
// a warning (stay in targeting mode), or nothing. A preview only: the
// server checks every range again.
//
//   beginTargeting   a skills panel button → a dialog at once (self-only
//                    abilities) or targeting mode
//   pickUnit         right-click a unit      → attack / cast dialog
//   pickArea         right-click a zone/unit → area attack dialog
//   pickZone         zone effects and movement jutsu → cast dialog
// ---------------------------------------------------------------------------

import { inRange, itemName, moveReach, rangeAt, rangeText, type AbilityItem } from "./abilities";
import type { AbilityProfile, CombatSession, CombatZone } from "./types";
import { zoneDistance, zoneOf } from "./zones";

/** Choosing a target for an attack / maneuver, or a Buff jutsu (`buff`). */
export interface Targeting {
  entityId: string;
  item: AbilityItem;
  maneuver: boolean;
  buff?: boolean;
  /** AOE jutsu: right-click picks a zone (or a unit and its zone). */
  area?: boolean;
  /** Cast that picks a zone: a zone effect ("zone") or where to move ("move"). */
  castZone?: "zone" | "move";
}

/** The roll / cast dialog that is open. */
export type AbilityDialog =
  | { kind: "attack"; userId: string; item: AbilityItem; maneuver: boolean; targetId: string }
  | { kind: "area"; userId: string; item: AbilityItem; maneuver: boolean; zoneId: string; primaryId: string | null }
  /** Rapid Rejuvenation: a heal on an ally in melee range (RejuvenateDialog). */
  | { kind: "rejuvenate"; userId: string; item: AbilityItem; targetId: string }
  | {
      kind: "cast"; userId: string; item: AbilityItem; targetId: string;
      /** Zone-effect casts: the zone picked on the board. */
      zoneId?: string;
      /** Movement casts: where the user goes. */
      destinationId?: string;
    };

export type Pick = { dialog: AbilityDialog } | { warn: string } | null;

/** Personal range at every Effect: nothing to pick, it's used on its user. */
const selfOnly = (p: AbilityProfile) => p.range <= -2 && !p.rangeByEffect?.length;

const maxRange = (item: AbilityItem) => rangeAt(item.profile, item.profile.maxEffect);

const zonesAway = (d: number) => `${d} zone${d === 1 ? "" : "s"}`;

export function beginTargeting(
  session: CombatSession, userId: string, item: AbilityItem, maneuver: boolean, buff: boolean,
): { dialog: AbilityDialog } | { targeting: Targeting } {
  const own = zoneOf(session.zones, userId);
  const self = selfOnly(item.profile);

  if (!buff && item.profile.area) {
    // An area centred on the user hits their own zone
    if (self && own && item.profile.area.mode === "zone")
      return { dialog: { kind: "area", userId, item, maneuver, zoneId: own.id, primaryId: null } };
    return { targeting: { entityId: userId, item, maneuver, area: true } };
  }

  // Zone effects and movement jutsu pick a zone instead of a unit
  const castTarget = buff ? item.profile.effects?.castTarget : undefined;
  if (castTarget === "zone" || castTarget === "move") {
    if (castTarget === "zone" && self && own)
      return { dialog: { kind: "cast", userId, item, targetId: userId, zoneId: own.id } };
    return { targeting: { entityId: userId, item, maneuver, buff, castZone: castTarget } };
  }

  if (self) return { dialog: unitDialog(userId, userId, item, maneuver, buff) };
  return { targeting: { entityId: userId, item, maneuver, buff } };
}

function unitDialog(userId: string, targetId: string, item: AbilityItem, maneuver: boolean, buff?: boolean): AbilityDialog {
  if (buff && item.profile.effects?.rejuvenate) return { kind: "rejuvenate", userId, item, targetId };
  return buff
    ? { kind: "cast", userId, item, targetId }
    : { kind: "attack", userId, item, maneuver, targetId };
}

/** Zones the ability can reach (at its highest Effect). */
export function reachableZones(session: CombatSession, t: Targeting): CombatZone[] {
  const from = zoneOf(session.zones, t.entityId);
  if (!from) return [];
  const mv = t.item.profile.effects?.movement;
  if (t.castZone === "move" && mv)
    return moveReach(session.zones, from, t.item.profile, mv, t.item.profile.maxEffect);
  const range = maxRange(t.item);
  // Buffs can always target their caster, so the caster's zone counts
  return session.zones.filter(z =>
    inRange(range, zoneDistance(z, from, session.zones), false) || ((range <= -2 || t.buff) && z.id === from.id));
}

export function pickUnit(session: CombatSession, t: Targeting, targetId: string): Pick {
  const target = session.entities[targetId];
  if (!target) return null;
  if (target.isTakenOut) return { warn: `${target.name} has already been taken out.` };
  const from = zoneOf(session.zones, t.entityId);
  const to = zoneOf(session.zones, targetId);
  if (!from || !to) return null;
  const dist = zoneDistance(from, to, session.zones);
  const range = maxRange(t.item);
  const isSelf = targetId === t.entityId;
  if (isSelf && t.item.profile.effects?.rejuvenate)
    return { warn: `${itemName(t.item)} heals an ally, not its user.` };
  // Buffs may always target their caster (Cast on the server agrees)
  if (!(t.buff && isSelf) && !inRange(range, dist, isSelf))
    return {
      warn: isSelf
        ? `${itemName(t.item)} can't target its user.`
        : `${target.name} is ${zonesAway(dist)} away — ${itemName(t.item)} reaches: ${rangeText(range).toLowerCase()}.`,
    };
  return { dialog: unitDialog(t.entityId, targetId, t.item, t.maneuver, t.buff) };
}

/** Area targeting: a zone, and the unit clicked if any. */
export function pickArea(session: CombatSession, t: Targeting, zoneId: string, unitId: string | null): Pick {
  const from = zoneOf(session.zones, t.entityId);
  const to = session.zones.find(z => z.id === zoneId);
  if (!from || !to) return null;
  const mode = t.item.profile.area?.mode ?? "zone";
  const others = to.entityIds.filter(eid => eid !== t.entityId && !session.entities[eid]?.isTakenOut);
  let primaryId = unitId && unitId !== t.entityId ? unitId : null;
  if (!primaryId && mode === "melee") {
    if (others.length !== 1)
      return { warn: others.length ? "Right-click the unit's cube — the jutsu hits it and everyone in melee with it." : "No one there to target." };
    primaryId = others[0];
  }
  const range = maxRange(t.item);
  const d = zoneDistance(from, to, session.zones);
  if (mode !== "targets" && !inRange(range, d, false))
    return { warn: `${to.label} is ${zonesAway(d)} away — ${itemName(t.item)} reaches: ${rangeText(range).toLowerCase()}.` };
  if (mode === "zone" && others.length === 0) return { warn: `No one in ${to.label} to hit.` };
  return { dialog: { kind: "area", userId: t.entityId, item: t.item, maneuver: t.maneuver, zoneId, primaryId } };
}

/** Zone-effect / movement casts: a zone in range (or reach). */
export function pickZone(session: CombatSession, t: Targeting, zoneId: string): Pick {
  const to = session.zones.find(z => z.id === zoneId);
  if (!t.castZone || !to) return null;
  if (!reachableZones(session, t).some(z => z.id === zoneId))
    return {
      warn: t.castZone === "move"
        ? `${itemName(t.item)} can't reach ${to.label} (at its highest Effect).`
        : `${to.label} is out of range for ${itemName(t.item)}.`,
    };
  const cast = { kind: "cast", userId: t.entityId, item: t.item, targetId: t.entityId } as const;
  return { dialog: t.castZone === "move" ? { ...cast, destinationId: zoneId } : { ...cast, zoneId } };
}

/** What an area ability would catch if the hovered spot were picked. */
export interface Splash {
  /** Zone to fill (null in "targets" mode — it picks units, not a zone). */
  zone: CombatZone | null;
  /** Units that would be caught. */
  ids: string[];
  /** False when the spot can't be picked (out of range, nobody to hit). */
  ok: boolean;
  /** Chip line, e.g. "Zone B3 · hits Kiri, Rai" or "out of reach". */
  text: string;
}

/**
 * Splash preview for area targeting. Mirrors pickArea (range and mode
 * checks) and AreaAttackDialog's candidate list, so what lights up is what
 * the dialog will offer: zone mode = everyone in the zone but the caster;
 * melee mode = the unit plus everyone in melee with it; targets mode = the
 * hovered unit (the dialog adds more).
 */
export function areaSplash(
  sess: CombatSession, t: Targeting, zone: CombatZone | undefined, unitId: string | null,
): Splash | null {
  if (!zone) return null;
  const from = zoneOf(sess.zones, t.entityId);
  if (!from) return null;
  const mode = t.item.profile.area?.mode ?? "zone";
  // "Excludes user + melee": the caster's melee partners are never caught
  const partner = (eid: string) => !!t.item.profile.area?.excludeMelee && (sess.meleePairs ?? []).some(m =>
    (m.entityIdA === t.entityId && m.entityIdB === eid) || (m.entityIdB === t.entityId && m.entityIdA === eid));
  const alive = (eid: string) => eid !== t.entityId && !!sess.entities[eid] && !sess.entities[eid].isTakenOut && !partner(eid);
  const names = (ids: string[]) => ids.map(i => sess.entities[i]?.name ?? "?").join(", ");
  const range = maxRange(t.item);
  const d = zoneDistance(from, zone, sess.zones);
  const reachable = inRange(range, d, false) || (range <= -2 && zone.id === from.id);
  const out = `${zone.label} is out of reach (${zonesAway(d)})`;

  // Zones (Bleeding River): this zone is the first; the dialog adds the rest
  if (mode === "zones") {
    const ids = zone.entityIds.filter(alive);
    if (!reachable) return { zone, ids, ok: false, text: out };
    return { zone, ids, ok: true,
      text: ids.length ? `${zone.label} · hits ${names(ids)} · more zones in the dialog` : `${zone.label} · no one there, still marked` };
  }

  if (mode === "zone") {
    const ids = zone.entityIds.filter(alive);
    if (!reachable) return { zone, ids, ok: false, text: out };
    return { zone, ids, ok: ids.length > 0,
      text: ids.length ? `${zone.label} · hits ${names(ids)}` : `${zone.label} · no one to hit` };
  }

  const others = zone.entityIds.filter(alive);
  const primary = unitId && alive(unitId) ? unitId : mode === "melee" && others.length === 1 ? others[0] : null;
  if (mode === "melee") {
    if (!primary) return { zone, ids: [], ok: false, text: "hover the main target's cube" };
    const partners = (sess.meleePairs ?? [])
      .filter(m => m.entityIdA === primary || m.entityIdB === primary)
      .map(m => (m.entityIdA === primary ? m.entityIdB : m.entityIdA));
    const ids = [primary, ...partners].filter((x, i, a) => a.indexOf(x) === i && alive(x));
    if (!reachable) return { zone, ids, ok: false, text: out };
    return { zone, ids, ok: true, text: `hits ${names(ids)}` };
  }

  // targets: the hovered unit; the rest are ticked in the dialog
  if (!primary) return null;
  return reachable
    ? { zone: null, ids: [primary], ok: true, text: `${names([primary])} · pick more in the dialog` }
    : { zone: null, ids: [primary], ok: false, text: out };
}
