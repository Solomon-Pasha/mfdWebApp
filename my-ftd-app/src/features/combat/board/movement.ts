// ---------------------------------------------------------------------------
// features/combat/board/movement.ts
// Movement costs between zones. Mirrors CombatSession.EdgeCost /
// CheapestMoveCost in CombatModels.cs so the board can preview exactly what
// the server will charge.
//
// Rules (Movement): crossing into an adjacent zone costs (1 + Border)
// shifts; moving within a zone is free. Zones are a grid and you step
// north / east / south / west only. A border of -1 is impassable.
//
// Each zone stores its own side of a shared edge. The server mirrors edits
// onto both sides, but if they ever disagree the higher value wins.
// ---------------------------------------------------------------------------

import type { CardinalDir, CombatEntity, CombatSession, CombatZone } from "../lib/types";
import { signedDelta } from "../../../shared/bonus/format";

export const DIRS: ReadonlyArray<{ dir: CardinalDir; dx: number; dy: number }> = [
  { dir: "N", dx: 0,  dy: -1 },
  { dir: "E", dx: 1,  dy: 0  },
  { dir: "S", dx: 0,  dy: 1  },
  { dir: "W", dx: -1, dy: 0  },
];

export const OPPOSITE: Record<CardinalDir, CardinalDir> = { N: "S", S: "N", E: "W", W: "E" };

export function borderOf(z: CombatZone, dir: CardinalDir): number {
  switch (dir) {
    case "N": return z.borderNorth;
    case "E": return z.borderEast;
    case "S": return z.borderSouth;
    case "W": return z.borderWest;
  }
}

function dirBetween(from: CombatZone, to: CombatZone): CardinalDir | null {
  const dx = to.position.x - from.position.x;
  const dy = to.position.y - from.position.y;
  return DIRS.find(d => d.dx === dx && d.dy === dy)?.dir ?? null;
}

/** Effective border value of the edge between two adjacent zones
 *  (-1 = impassable), or null if they aren't adjacent. */
export function sharedBorder(a: CombatZone, b: CombatZone): number | null {
  const dir = dirBetween(a, b);
  if (!dir) return null;
  const x = borderOf(a, dir);
  const y = borderOf(b, OPPOSITE[dir]);
  if (x < 0 || y < 0) return -1;
  // Zone effects raise borders into / out of their zones (mirrors EdgeCost)
  return Math.max(x, y, a.borderAtLeast ?? 0, b.borderAtLeast ?? 0)
    + Math.max(a.borderAdd ?? 0, b.borderAdd ?? 0);
}

/**
 * Cost of a movement jutsu's route — mirrors CombatSession.JutsuMoveCost.
 * Ruling: 1 + Border per zone like a Sprint, with `ignore` border points
 * waived in total; walls stop it; `straight` keeps to one row / column.
 * Null if there's no way; compare with the jutsu's zones.
 */
export function jutsuMoveCost(zones: CombatZone[], from: CombatZone, to: CombatZone,
  maxSteps: number, ignore: number, straight: boolean): number | null {
  if (from.id === to.id) return 0;
  const byPos = new Map(zones.map(z => [`${z.position.x},${z.position.y}`, z]));
  if (straight) {
    const dx = Math.sign(to.position.x - from.position.x), dy = Math.sign(to.position.y - from.position.y);
    if (dx !== 0 && dy !== 0) return null;
    let steps = 0, borders = 0, cur = from;
    while (cur.id !== to.id) {
      const next = byPos.get(`${cur.position.x + dx},${cur.position.y + dy}`);
      if (!next) return null;
      const c = edgeCost(cur, next);
      if (c === null) return null;
      steps++; borders += c - 1; cur = next;
    }
    return steps + Math.max(0, borders - ignore);
  }
  let best = new Map<string, number>([[from.id, 0]]);
  const byId = new Map(zones.map(z => [z.id, z]));
  let answer: number | null = null;
  for (let k = 1; k <= Math.max(1, maxSteps); k++) {
    const next = new Map<string, number>();
    for (const [zid, b] of best) {
      const z = byId.get(zid)!;
      for (const d of DIRS) {
        const n = byPos.get(`${z.position.x + d.dx},${z.position.y + d.dy}`);
        if (!n) continue;
        const c = edgeCost(z, n);
        if (c === null) continue;
        const nb = b + c - 1;
        if (!next.has(n.id) || nb < next.get(n.id)!) next.set(n.id, nb);
      }
    }
    best = next;
    const bb = best.get(to.id);
    if (bb !== undefined) {
      const cost = k + Math.max(0, bb - ignore);
      if (answer === null || cost < answer) answer = cost;
    }
  }
  return answer;
}

/** Shifts to step from one zone into an adjacent one, or null if impassable. */
export function edgeCost(from: CombatZone, to: CombatZone): number | null {
  const b = sharedBorder(from, to);
  return b === null || b < 0 ? null : 1 + b;
}

function neighbourLookup(zones: CombatZone[]) {
  const byPos = new Map(zones.map(z => [`${z.position.x},${z.position.y}`, z]));
  return (z: CombatZone) =>
    DIRS
      .map(d => byPos.get(`${z.position.x + d.dx},${z.position.y + d.dy}`))
      .filter((n): n is CombatZone => !!n);
}

/** Cost to reach every zone from `fromId` (Dijkstra). Unreachable zones are absent. */
export function costsFrom(zones: CombatZone[], fromId: string): Map<string, number> {
  const neighbours = neighbourLookup(zones);
  const start = zones.find(z => z.id === fromId);
  const dist  = new Map<string, number>();
  if (!start) return dist;
  dist.set(start.id, 0);
  const done = new Set<string>();

  // Maps are small (tens of zones), so a linear scan beats a heap here
  for (;;) {
    let best: CombatZone | null = null;
    let bestD = Infinity;
    for (const z of zones) {
      const d = dist.get(z.id);
      if (d !== undefined && !done.has(z.id) && d < bestD) { best = z; bestD = d; }
    }
    if (!best) break;
    done.add(best.id);
    for (const n of neighbours(best)) {
      const c = edgeCost(best, n);
      if (c === null || done.has(n.id)) continue;
      const nd = bestD + c;
      if (nd < (dist.get(n.id) ?? Infinity)) dist.set(n.id, nd);
    }
  }
  return dist;
}

/** Cheapest movement cost between two zones, or null if there's no route. */
export function cheapestCost(zones: CombatZone[], fromId: string, toId: string): number | null {
  return costsFrom(zones, fromId).get(toId) ?? null;
}

function countTurns(path: CombatZone[]): number {
  let turns = 0;
  for (let i = 1; i < path.length - 1; i++) {
    const ax = path[i].position.x - path[i - 1].position.x;
    const ay = path[i].position.y - path[i - 1].position.y;
    const bx = path[i + 1].position.x - path[i].position.x;
    const by = path[i + 1].position.y - path[i].position.y;
    if (ax !== bx || ay !== by) turns++;
  }
  return turns;
}

export interface Routes {
  /** Total shifts for the cheapest route, or null if unreachable. */
  cost: number | null;
  /** Every cheapest route (capped at `limit`), fewest steps then straightest first. */
  paths: CombatZone[][];
}

/**
 * Every cheapest route between two zones. Costs are computed outwards from
 * the destination, then the walk from the start only follows edges that
 * keep it on a cheapest route.
 */
export function findCheapestPaths(
  zones: CombatZone[], fromId: string, toId: string, limit: number
): Routes {
  const from = zones.find(z => z.id === fromId);
  const to   = zones.find(z => z.id === toId);
  if (!from || !to) return { cost: null, paths: [] };

  // Edges are symmetric, so cost-to-destination = cost-from-destination
  const toDest = costsFrom(zones, toId);
  const cost = toDest.get(fromId);
  if (cost === undefined) return { cost: null, paths: [] };

  const neighbours = neighbourLookup(zones);
  const paths: CombatZone[][] = [];
  const walk = (z: CombatZone, acc: CombatZone[]) => {
    if (paths.length >= limit) return;
    if (z.id === to.id) { paths.push(acc); return; }
    const d = toDest.get(z.id)!;
    for (const n of neighbours(z)) {
      const c = edgeCost(z, n);
      const nd = toDest.get(n.id);
      if (c !== null && nd !== undefined && nd + c === d) walk(n, [...acc, n]);
    }
  };
  walk(from, [from]);

  paths.sort((a, b) => a.length - b.length || countTurns(a) - countTurns(b));
  return { cost, paths };
}

// ── Budget ──────────────────────────────────────────────────────────────────

/** Whether moves for this session are limited by a movement budget. */
export function budgetApplies(session: CombatSession | null): boolean {
  return session?.phase === "Active";
}

/** Short human summary of where an entity's movement shifts came from. */
export function movementSources(e: CombatEntity): string {
  const parts: string[] = [];
  if (e.quickSteps) parts.push(`quick step${e.quickSteps > 1 ? ` ×${e.quickSteps}` : ""} +${e.quickSteps}`);
  e.sprints.forEach((sp, i) => {
    const net = Math.max(0, sp.shifts - e.quickSteps);
    parts.push(`sprint${e.sprints.length > 1 ? ` ${i + 1}` : ""} +${net}`);
  });
  if (e.movementAdjustment) parts.push(`GM ${signedDelta(e.movementAdjustment)}`);
  return parts.length ? parts.join(" · ") : "no movement action yet";
}
