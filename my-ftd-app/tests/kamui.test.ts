// ---------------------------------------------------------------------------
// kamui.test.ts
// The client mirror of Kamui "Bend Space" (known-stunts.md → Kamui): a wall
// and a merged edge are different answers, merged zones are one zone for
// distance, and routes through a merge are free. Mirrors Combat/CombatModels.cs
// (EdgeState, EdgeCost, Distance, JutsuMoveCost). Server tests: KamuiTests.cs.
// ---------------------------------------------------------------------------

import { describe, expect, test } from "bun:test";
import { mergeGroup, sameZone, zoneDistance } from "../src/features/combat/lib/zones";
import { edgeBorder, edgeCost, jutsuMoveCost } from "../src/features/combat/board/movement";
import type { CombatZone } from "../src/features/combat/lib/types";

function zone(id: string, x: number, y: number, extra: Partial<CombatZone> = {}): CombatZone {
  return {
    id, label: id, position: { x, y },
    borderNorth: 0, borderSouth: 0, borderEast: 0, borderWest: 0,
    entityIds: [], zoneAspects: [], ...extra,
  } as CombatZone;
}

describe("walls and merges are different answers", () => {
  test("a wall gives 'wall' and no cost; a merge gives −1 and cost 0", () => {
    const a = zone("a", 0, 0, { borderEast: -1 });
    const b = zone("b", 1, 0, { borderWest: -1 });
    const c = zone("c", 2, 0, { adjustEast: -1 });
    const d = zone("d", 3, 0, { adjustWest: -1 });
    expect(edgeBorder(a, b)).toBe("wall");
    expect(edgeCost(a, b)).toBeNull();
    expect(edgeBorder(c, d)).toBe(-1);
    expect(edgeCost(c, d)).toBe(0);
  });

  test("the merge reads the same from both sides", () => {
    const c = zone("c", 2, 0, { adjustEast: -1 });
    const d = zone("d", 3, 0, { adjustWest: -1 });
    expect(edgeBorder(d, c)).toBe(-1);
    expect(edgeCost(d, c)).toBe(0);
  });

  test("a stretch raises a raised border; the adjustment is applied after zone effects", () => {
    const a = zone("a", 0, 0, { borderEast: 2, adjustEast: 1 });
    const b = zone("b", 1, 0, { borderWest: 2, adjustWest: 1 });
    expect(edgeBorder(a, b)).toBe(3);
    expect(edgeCost(a, b)).toBe(4);
  });

  test("zone effects raise the base, then the adjustment is clamped at −1", () => {
    const a = zone("a", 0, 0, { borderEast: 2, borderAtLeast: 1, adjustEast: -3 });
    const b = zone("b", 1, 0, { borderWest: 2, borderAtLeast: 1, adjustWest: -3 });
    expect(edgeBorder(a, b)).toBe(-1);
    expect(edgeCost(a, b)).toBe(0);
  });
});

describe("distance honours merges", () => {
  test("with no merges it is the grid distance on a map with holes", () => {
    const zones = [
      zone("a", 0, 0), zone("b", 0, 1), zone("c", 1, 1), zone("d", 2, 1),
      zone("e", 2, 0), zone("f", 3, 3), zone("g", 4, 0),
    ];
    for (const x of zones) for (const y of zones) {
      const grid = Math.abs(x.position.x - y.position.x) + Math.abs(x.position.y - y.position.y);
      expect(zoneDistance(x, y, zones)).toBe(grid);
      expect(zoneDistance(x, y)).toBe(grid);
    }
  });

  test("a merged chain is one zone", () => {
    const a = zone("a", 0, 0, { adjustEast: -1 });
    const b = zone("b", 1, 0, { adjustWest: -1, adjustEast: -1 });
    const c = zone("c", 2, 0, { adjustWest: -1 });
    const far = zone("far", 5, 0);
    const zones = [a, b, c, far];
    expect(zoneDistance(a, c, zones)).toBe(0);
    expect(zoneDistance(c, far, zones)).toBe(3);
    expect(mergeGroup(zones, a).map(z => z.id).sort()).toEqual(["a", "b", "c"]);
  });

  test("distance around a gap follows the merged groups", () => {
    const a = zone("a", 0, 0, { adjustSouth: -1 });
    const b = zone("b", 0, 1, { adjustNorth: -1 });
    const c = zone("c", 1, 1);
    const d = zone("d", 2, 1, { adjustNorth: -1 });
    const e = zone("e", 2, 0, { adjustSouth: -1 });
    const zones = [a, b, c, d, e];
    expect(zoneDistance(a, e, zones)).toBe(2);
    // Merge c into d's group as well
    c.adjustEast = -1; d.adjustWest = -1;
    expect(zoneDistance(a, e, zones)).toBe(1);
    expect(zoneDistance(b, c, zones)).toBe(1); // b and c are different zones, one step apart
  });

  test("a merged group in the middle shortens the distance", () => {
    const a = zone("a", 0, 0);
    const b = zone("b", 1, 0, { adjustEast: -1 });
    const c = zone("c", 2, 0, { adjustWest: -1, adjustEast: -1 });
    const d = zone("d", 3, 0, { adjustWest: -1 });
    const e = zone("e", 4, 0);
    const f = zone("f", 0, 1);
    const zones = [a, b, c, d, e, f];
    expect(zoneDistance(a, e, zones)).toBe(2);
    expect(zoneDistance(e, a, zones)).toBe(2);
    expect(zoneDistance(a, f, zones)).toBe(1);
  });

  test("sameZone counts merged zones as one", () => {
    const a = zone("a", 0, 0, { adjustEast: -1 });
    const b = zone("b", 1, 0, { adjustWest: -1 });
    const c = zone("c", 2, 0);
    const zones = [a, b, c];
    expect(sameZone(zones, a, b)).toBe(true);
    expect(sameZone(zones, a, c)).toBe(false);
    expect(sameZone(zones, a, undefined)).toBe(false);
  });
});

describe("movement through a merge", () => {
  test("crossing a merged edge costs 0 shifts; a jutsu route into it is free", () => {
    const a = zone("a", 0, 0, { adjustEast: -1 });
    const b = zone("b", 1, 0, { adjustWest: -1 });
    const c = zone("c", 2, 0);
    const zones = [a, b, c];
    expect(edgeCost(a, b)).toBe(0);
    expect(jutsuMoveCost(zones, a, b, 1, 0, false)).toBe(0);
    expect(jutsuMoveCost(zones, a, c, 2, 0, false)).toBe(1);
  });

  test("a wall still blocks a jutsu route", () => {
    const a = zone("a", 0, 0, { adjustEast: -1 });
    const b = zone("b", 1, 0, { adjustWest: -1, borderEast: -1 });
    const c = zone("c", 2, 0, { borderWest: -1 });
    expect(jutsuMoveCost([a, b, c], a, c, 2, 0, false)).toBeNull();
  });
});
