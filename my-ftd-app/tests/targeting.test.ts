// ---------------------------------------------------------------------------
// targeting.test.ts
// What the board lets you pick (rules: Range; Jutsu Design → AOE): reach,
// which dialog a pick opens, and what an area would catch.
// ---------------------------------------------------------------------------

import { expect, test } from "bun:test";
import type { AbilityItem } from "../src/features/combat/lib/abilities";
import {
  areaSplash, beginTargeting, pickArea, pickUnit, pickZone, reachableZones, type Targeting,
} from "../src/features/combat/lib/targeting";
import type { AbilityProfile, CombatSession } from "../src/features/combat/lib/types";
import { centreZone, zoneDistance } from "../src/features/combat/lib/zones";

// A row of four zones: me + ally in A, foe in B, two in C, D empty
const zone = (id: string, x: number, entityIds: string[]) => ({
  id, label: id, position: { x, y: 0 }, entityIds,
  borderNorth: 0, borderSouth: 0, borderEast: 0, borderWest: 0,
});
const unit = (id: string, isTakenOut = false) => ({ id, name: id, isTakenOut });
const session = {
  zones: [zone("A", 0, ["me", "ally"]), zone("B", 1, ["foe"]), zone("C", 2, ["c1", "c2", "out"]), zone("D", 3, [])],
  entities: Object.fromEntries([unit("me"), unit("ally"), unit("foe"), unit("c1"), unit("c2"), unit("out", true)].map(u => [u.id, u])),
  meleePairs: [{ entityIdA: "me", entityIdB: "ally" }, { entityIdA: "c1", entityIdB: "c2" }],
} as unknown as CombatSession;

const item = (profile: Partial<AbilityProfile>): AbilityItem =>
  ({ kind: "jutsu", jutsu: { jutsuId: 1, name: "Test" }, profile: { range: 1, minEffect: 1, maxEffect: 1, ...profile } }) as unknown as AbilityItem;
const aim = (profile: Partial<AbilityProfile>, more: Partial<Targeting> = {}): Targeting =>
  ({ entityId: "me", item: item(profile), maneuver: false, ...more });

const ids = (zones: { id: string }[]) => zones.map(z => z.id);

test("reach counts zones; a buff always reaches its caster", () => {
  expect(ids(reachableZones(session, aim({ range: 1 })))).toEqual(["A", "B"]);
  expect(ids(reachableZones(session, aim({ range: 2 })))).toEqual(["A", "B", "C"]);
  expect(ids(reachableZones(session, aim({ range: -2 }, { buff: true })))).toEqual(["A"]);
  expect(zoneDistance(session.zones[0], session.zones[3])).toBe(3);
  expect(centreZone(session.zones)?.id).toBe("B");
});

test("picking a unit opens the attack or cast dialog, or says why not", () => {
  const attack = aim({ range: 1 }, { maneuver: true });
  expect(pickUnit(session, attack, "foe")).toEqual({ dialog: { kind: "attack", userId: "me", item: attack.item, maneuver: true, targetId: "foe" } });
  expect(pickUnit(session, attack, "c1")).toEqual({ warn: expect.stringContaining("2 zones away") });
  expect(pickUnit(session, attack, "me")).toEqual({ warn: expect.stringContaining("can't target its user") });
  expect(pickUnit(session, aim({ range: 9 }), "out")).toEqual({ warn: "out has already been taken out." });
  expect(pickUnit(session, attack, "nobody")).toBeNull();
  expect(pickUnit(session, aim({ range: 1 }, { buff: true }), "me")).toMatchObject({ dialog: { kind: "cast", targetId: "me" } });
});

test("abilities that need no pick open their dialog at once", () => {
  const start = (p: Partial<AbilityProfile>, buff = false) => beginTargeting(session, "me", item(p), false, buff);
  expect(start({ range: -2 }, true)).toMatchObject({ dialog: { kind: "cast", targetId: "me" } });
  expect(start({ range: -2, area: { mode: "zone" } } as never)).toMatchObject({ dialog: { kind: "area", zoneId: "A", primaryId: null } });
  expect(start({ range: -2, effects: { castTarget: "zone" } } as never, true)).toMatchObject({ dialog: { kind: "cast", zoneId: "A" } });
  // Range that grows with Effect still has to be aimed
  expect(start({ range: -2, rangeByEffect: [-2, 1] }, true)).toMatchObject({ targeting: { buff: true } });
  expect(start({ range: 1, area: { mode: "zone" } } as never)).toMatchObject({ targeting: { area: true } });
  expect(start({ range: 1, effects: { castTarget: "move" } } as never, true)).toMatchObject({ targeting: { castZone: "move" } });
});

test("area picks: a zone, or a main target and who fights them", () => {
  const area = (mode: string, range = 2) => aim({ range, area: { mode } } as never, { area: true });
  expect(pickArea(session, area("zone"), "C", null)).toMatchObject({ dialog: { kind: "area", zoneId: "C", primaryId: null } });
  expect(pickArea(session, area("zone", 9), "D", null)).toEqual({ warn: "No one in D to hit." });
  expect(pickArea(session, area("zone", 1), "C", null)).toEqual({ warn: expect.stringContaining("2 zones away") });
  expect(pickArea(session, area("melee"), "B", null)).toMatchObject({ dialog: { primaryId: "foe" } });
  expect(pickArea(session, area("melee"), "C", null)).toEqual({ warn: expect.stringContaining("Right-click the unit's cube") });
  expect(pickArea(session, area("melee"), "C", "c2")).toMatchObject({ dialog: { primaryId: "c2" } });
});

test("the splash shows who an area would catch", () => {
  const [a, , c, d] = session.zones;
  const area = (mode: string, more = {}) => aim({ range: 2, area: { mode, ...more } } as never, { area: true });
  expect(areaSplash(session, area("zone"), c, null)).toMatchObject({ ok: true, ids: ["c1", "c2"], text: "C · hits c1, c2" });
  expect(areaSplash(session, area("zone"), d, null)).toMatchObject({ ok: false, text: "D is out of reach (3 zones)" });
  expect(areaSplash(session, area("zone"), a, null)).toMatchObject({ ids: ["ally"] }); // never the user
  expect(areaSplash(session, area("zone", { excludeMelee: true }), a, null)).toMatchObject({ ids: [], ok: false });
  expect(areaSplash(session, area("melee"), c, "c1")).toMatchObject({ ids: ["c1", "c2"], ok: true });
  expect(areaSplash(session, area("targets"), c, "c2")).toMatchObject({ zone: null, ids: ["c2"], ok: true });
  expect(areaSplash(session, area("zone"), undefined, null)).toBeNull();
});

test("zone casts need a zone in range", () => {
  const cast = aim({ range: 1 }, { buff: true, castZone: "zone" });
  expect(pickZone(session, cast, "B")).toMatchObject({ dialog: { kind: "cast", targetId: "me", zoneId: "B" } });
  expect(pickZone(session, cast, "D")).toEqual({ warn: "D is out of range for Test." });
  expect(pickZone(session, aim({ range: 1 }), "B")).toBeNull();
});
