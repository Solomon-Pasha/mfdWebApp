// ---------------------------------------------------------------------------
// zones.ts
// Where units stand, how far apart zones are, and whose turn it is (rules:
// Movement; Range; Initiative).
// Mirrors CombatSession.ZoneOf (CombatModels.cs) and
// CombatProfiles.ZoneDistance: distance counts zones along the grid, never
// diagonally. Zones merged by Kamui count as one (CombatSession.Distance).
// ---------------------------------------------------------------------------

import type { CardinalDir, CombatSession, CombatZone } from "./types";
import { DIRS, isMerged } from "../board/movement";

/** The zone a unit is in. */
export function zoneOf(zones: CombatZone[] | undefined, entityId: string): CombatZone | undefined {
  return zones?.find((z) => z.entityIds.includes(entityId));
}

/** The zone next to `zone` in a direction, or undefined at the map edge. */
export function neighbourZone(zones: CombatZone[], zone: CombatZone, dir: CardinalDir): CombatZone | undefined {
  const d = DIRS.find(x => x.dir === dir);
  if (!d) return undefined;
  return zones.find(z => z.position.x === zone.position.x + d.dx && z.position.y === zone.position.y + d.dy);
}

/** The zones merged with `zone` into one (Kamui border −1), itself included. */
export function mergeGroup(zones: CombatZone[], zone: CombatZone): CombatZone[] {
  const byPos = new Map(zones.map(z => [`${z.position.x},${z.position.y}`, z]));
  const group: CombatZone[] = [zone];
  const seen = new Set<string>([zone.id]);
  for (let i = 0; i < group.length; i++) {
    const z = group[i];
    for (const d of DIRS) {
      const n = byPos.get(`${z.position.x + d.dx},${z.position.y + d.dy}`);
      if (n && !seen.has(n.id) && isMerged(z, n)) { seen.add(n.id); group.push(n); }
    }
  }
  return group;
}

/**
 * Zones between two zones: 0 = the same one, 1 = next to it. Mirrors
 * CombatSession.Distance: with `zones` given and some zones merged (Kamui),
 * a merged group is one zone, so it shortens every line that passes through
 * it as well as those that start or end in it. Without `zones` (or no
 * merges) it is the grid (Manhattan) distance, as before. Contiguity checks use grid adjacency and
 * don't pass `zones`.
 */
export function zoneDistance(a: CombatZone, b: CombatZone, zones?: CombatZone[]): number {
  const grid = Math.abs(a.position.x - b.position.x) + Math.abs(a.position.y - b.position.y);
  if (!zones || !zones.some(z => mergeGroup(zones, z).length > 1)) return grid;
  if (a.id === b.id) return 0;
  const ga = mergeGroup(zones, a);
  if (ga.some(z => z.id === b.id)) return 0;
  // The groups on the way: the start's, the target's, and every merged one
  const groups = [ga, mergeGroup(zones, b)];
  for (const z of zones) {
    if (groups.some(g => g.some(x => x.id === z.id))) continue;
    const merged = mergeGroup(zones, z);
    if (merged.length > 1) groups.push(merged);
  }
  // Dijkstra from the first group to the second
  const dist = groups.map((_, i) => (i === 0 ? 0 : Infinity));
  const open = new Set(groups.keys());
  for (;;) {
    const cur = [...open].reduce((x, y) => (dist[y] < dist[x] ? y : x));
    if (cur === 1) return dist[1];
    open.delete(cur);
    for (const i of open)
      for (const x of groups[cur]) for (const y of groups[i])
        dist[i] = Math.min(dist[i], dist[cur] + Math.abs(x.position.x - y.position.x) + Math.abs(x.position.y - y.position.y));
  }
}

/** Same zone, counting merged zones as one (distance 0). */
export function sameZone(zones: CombatZone[] | undefined, a: CombatZone | undefined, b: CombatZone | undefined): boolean {
  return !!a && !!b && zoneDistance(a, b, zones) === 0;
}

/** The middle of the map, where new characters go by default. */
export function centreZone(zones: CombatZone[]): CombatZone | undefined {
  const cx = Math.floor(Math.max(...zones.map((z) => z.position.x)) / 2);
  const cy = Math.floor(Math.max(...zones.map((z) => z.position.y)) / 2);
  return zones.find((z) => z.position.x === cx && z.position.y === cy);
}

/** Unit whose turn it is, or null outside an active combat. */
export function activeEntityOf(s: CombatSession | null): string | null {
  if (!s || s.phase !== "Active") return null;
  return s.initiativeOrder[s.currentInitiativeIndex]?.entityId ?? null;
}
