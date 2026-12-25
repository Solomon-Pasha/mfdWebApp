// ---------------------------------------------------------------------------
// handseals.test.ts
// The handseal block the client previews (rules: Weapons and Ninja Hands). The
// mirror of CombatController.Turns.cs CheckHandseals; the same cases are in
// mfdWeb.Tests/HandsealTests.cs.
// ---------------------------------------------------------------------------

import { expect, test } from "bun:test";
import { activeJutsuOf, defenceOptions, handsealBlock, moveReach } from "../src/features/combat/lib/abilities";

const holding = { held: { name: "Kunai" } };
const empty = { held: null };

test("a unit holding a weapon is blocked from a handseal jutsu", () => {
  expect(handsealBlock(holding, { needsHandseals: true })).toBe("holding Kunai: drop it to use this");
});

test("a unit with empty hands is not blocked", () => {
  expect(handsealBlock(empty, { needsHandseals: true })).toBeNull();
  expect(handsealBlock({}, { needsHandseals: true })).toBeNull();
});

test("handsealless jutsu and stunt actions are never blocked", () => {
  expect(handsealBlock(holding, { needsHandseals: false })).toBeNull();
  expect(handsealBlock(holding, {})).toBeNull();
});

test("defence options leave out handseal jutsu while the defender holds a weapon", () => {
  const profile = (needsHandseals: boolean) => ({
    needsHandseals, defendsAgainst: ["Melee"], attackKinds: [], counters: false, rank: 5,
  });
  const target = {
    entityId: "t", characterId: "c", skills: [],
    jutsu: [
      { jutsuId: 1, name: "Seal", profile: profile(true) },
      { jutsuId: 2, name: "Sealless", profile: profile(false) },
    ],
  } as unknown as Parameters<typeof defenceOptions>[0];
  const attack = { attackKinds: ["Melee"] } as unknown as Parameters<typeof defenceOptions>[1];
  expect(defenceOptions(target, attack, true, holding).map(o => o.item.kind === "jutsu" ? o.item.jutsu.name : "")).toEqual(["Sealless"]);
  expect(defenceOptions(target, attack, true, empty).length).toBe(2);
});

test("a Border check is rolled, not paid for, so the zone beyond the Border is offered; a wall isn't", () => {
  const z = (id: string, x: number, west: number, east: number) => ({
    id, label: id, position: { x, y: 0 }, borderNorth: 0, borderSouth: 0, borderEast: east, borderWest: west,
    entityIds: [], zoneAspects: [],
  });
  const mv = { who: "self", zones: { kind: "flat", k: 1, round: "up" }, ignoreBorder: null, straight: false };
  type Args = Parameters<typeof moveReach>;
  const reach = (border: number, borderCheck: boolean) => {
    const zones = [z("a", 0, 0, border), z("b", 1, border, 0), z("c", 2, 0, 0)] as unknown as Args[0];
    return moveReach(zones, zones[0], { rank: 1 } as Args[2], { ...mv, borderCheck } as unknown as Args[3], 1).map(x => x.id);
  };
  expect(reach(3, true)).toEqual(["b"]);
  expect(reach(3, false)).toEqual([]);
  expect(reach(-1, true)).toEqual([]);
});

test("a persistent jutsu that is up is marked, a barrier isn't", () => {
  const session = {
    zones: [], entities: {},
    constructs: [
      { casterId: "u", jutsuId: 1, name: "Whip", kind: "persistent" },
      { casterId: "u", jutsuId: 2, name: "Wall", kind: "barrier" },
    ],
  } as unknown as Parameters<typeof activeJutsuOf>[0];
  expect(activeJutsuOf(session, "u").map(j => !!j.up)).toEqual([true, false]);
});
