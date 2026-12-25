// ---------------------------------------------------------------------------
// buffStacking.test.ts
// Buff Stacking on the client (rules: Buff Stacking; mirrors
// Combat/BuffStacking.cs): which buffs a preview counts, and that buffTotal
// uses the same choice.
// ---------------------------------------------------------------------------

import { expect, test } from "bun:test";
import { buffTotal } from "../src/features/combat/lib/abilities";
import { chooseBuffs, comboCovers, type BuffPick } from "../src/features/combat/lib/buffStacking";
import type { ActiveBuff, ComboPart, CombatEntity, AbilityProfile } from "../src/features/combat/lib/types";

function buff(name: string, jutsuId: number | null = null, elements: string[] = [], bonus = 1): ActiveBuff {
  return {
    id: name, sourceName: name, jutsuId, sourceElements: elements, casterId: "e",
    skills: ["Taijutsu"], element: null, bonus, altBonus: null, altLabel: null, useAlt: false,
    linkedArmorId: null, armorK: 1, effect: 1, castOnRound: 1, expiresAfterRound: null,
  };
}

const other = (label: string): ComboPart => ({ kind: "other", jutsuId: null, element: null, label });
const element = (e: string): ComboPart => ({ kind: "element", jutsuId: null, element: e, label: e });
const jutsu = (id: number, e: string | null = null): ComboPart => ({ kind: "jutsu", jutsuId: id, element: e, label: `J${id}` });

const pick = (b: ActiveBuff, value: number): BuffPick => ({ buff: b, value });
const names = (set: BuffPick[]) => set.map(x => x.buff.sourceName).sort();

test("without stunts only the strongest buff counts", () => {
  const a = buff("A", 1), b = buff("B", 2);
  expect(names(chooseBuffs([pick(a, 5), pick(b, 4)], []))).toEqual(["A"]);
});

test("two weaker buffs with the pair stunt beat one stronger buff", () => {
  const a = buff("A", 1), b = buff("B", 2), c = buff("C", 3);
  const owned = [[other("A"), other("B")]];
  expect(names(chooseBuffs([pick(a, 3), pick(b, 3), pick(c, 5)], owned))).toEqual(["A", "B"]);
});

test("a pair without its stunt does not stack", () => {
  const a = buff("A", 1), b = buff("B", 2), c = buff("C", 3);
  expect(names(chooseBuffs([pick(a, 3), pick(b, 3), pick(c, 5)], [[other("A"), other("X")]]))).toEqual(["C"]);
});

test("three buffs stack with every pair and the triple", () => {
  const a = buff("A", 1), b = buff("B", 2), c = buff("C", 3);
  const owned = [
    [other("A"), other("B")], [other("A"), other("C")], [other("B"), other("C")],
    [other("A"), other("B"), other("C")],
  ];
  const set = chooseBuffs([pick(a, 4), pick(b, 4), pick(c, 4)], owned);
  expect(set.length).toBe(3);
});

test("three buffs without the triple fall back to the best pair", () => {
  const a = buff("A", 1), b = buff("B", 2), c = buff("C", 3);
  const owned = [[other("A"), other("B")], [other("A"), other("C")], [other("B"), other("C")]];
  const set = chooseBuffs([pick(a, 4), pick(b, 4), pick(c, 4)], owned);
  expect(set.length).toBe(2);
  expect(set.reduce((t, x) => t + x.value, 0)).toBe(8);
});

test("two buffs of one element never stack, even with a stunt", () => {
  const a = buff("Fire A", 1, ["Fire"]), b = buff("Fire B", 2, ["Fire"]);
  expect(chooseBuffs([pick(a, 5), pick(b, 5)], [[other("Fire A"), other("Fire B")]]).length).toBe(1);
});

test("an element part covers any jutsu of that element", () => {
  const water = buff("Water Whip", 1, ["Water"]), boots = buff("Rocket Boots", 2);
  expect(chooseBuffs([pick(water, 6), pick(boots, 4)], [[element("Water"), other("Rocket Boots")]]).length).toBe(2);
});

test("a non-elemental jutsu part covers only itself", () => {
  const eight = buff("Jutsu Eight", 8), shield = buff("Shield");
  const owned = [[jutsu(7), other("Shield")]];
  expect(names(chooseBuffs([pick(eight, 5), pick(shield, 3)], owned))).toEqual(["Jutsu Eight"]);
  const seven = buff("Jutsu Seven", 7);
  expect(chooseBuffs([pick(seven, 3), pick(shield, 3)], owned).length).toBe(2);
});

test("buffs from one jutsu count once", () => {
  const first = buff("Jutsu One", 1), second = buff("Jutsu One", 1), zed = buff("Zed", 2);
  const set = chooseBuffs([pick(first, 5), pick(second, 4), pick(zed, 3)], [[jutsu(1), other("Zed")]]);
  expect(set.length).toBe(2);
  expect(set.reduce((t, x) => t + x.value, 0)).toBe(8);
});

test("ties prefer fewer buffs", () => {
  const a = buff("A", 1), b = buff("B", 2), c = buff("C", 3);
  expect(names(chooseBuffs([pick(a, 4), pick(b, 2), pick(c, 6)], [[other("A"), other("B")]]))).toEqual(["C"]);
});

test("comboCovers needs a distinct buff for every part", () => {
  expect(comboCovers([other("A"), other("A")], [buff("A")])).toBe(false);
});

test("buffTotal previews the stacked total, and debuffs still apply", () => {
  const entity = {
    buffs: [buff("A", 1, [], 3), buff("B", 2, [], 3), { ...buff("Weak", 3, [], -2), sourceName: "Weak" }],
    armors: [],
    ownedCombinations: [[other("A"), other("B")]],
  } as unknown as CombatEntity;
  const p = { elements: [], attackKinds: [], defendsAgainst: [], name: "Taijutsu", kind: "skill" } as unknown as AbilityProfile;
  const { total, parts } = buffTotal(entity, p);
  expect(total).toBe(3 + 3 - 2);
  expect(parts.length).toBe(3);
});
