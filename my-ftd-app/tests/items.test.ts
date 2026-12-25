// ---------------------------------------------------------------------------
// items.test.ts
// Weapon rules the client previews (rules: Weapons and Ninja Hands), the
// mirror of ChooseWeapon in CombatController.Attacks.cs; same cases as
// mfdWeb.Tests/ItemTests.cs.
// ---------------------------------------------------------------------------

import { expect, test } from "bun:test";
import { defaultWeapon, withWeapon } from "../src/features/combat/lib/abilities";
import type { AbilityProfile } from "../src/features/combat/lib/types";
import { describeWeapon, unarmedSkills } from "../src/features/items/lib/items";

const heavy = { itemId: 1, name: "Heavy", rating: 5, range: 1 };
const bow = { itemId: 2, name: "Bow", rating: 1, range: 3 };
const skill = { weapon: 5, range: 3, weapons: [heavy, bow] } as AbilityProfile;

test("the best weapon that reaches is the default", () => {
  expect(defaultWeapon(skill, 0)).toBe(heavy);
  expect(defaultWeapon(skill, 3)).toBe(bow);
  expect(defaultWeapon(skill, 9)).toBe(heavy); // none reaches: refused for range
  expect(defaultWeapon({} as AbilityProfile, 0)).toBeNull();
});

test("the chosen weapon sets rating and range", () => {
  expect(withWeapon(skill, bow)).toMatchObject({ weapon: 1, range: 3 });
  expect(withWeapon(skill, null)).toBe(skill);
});

test("weapon skills with nothing to use them with", () => {
  const ranks = { "Melee Weapons": 10, "Ranged Weapons": 10, Taijutsu: 50 };
  expect(unarmedSkills(ranks, [])).toEqual(["Melee Weapons", "Ranged Weapons"]);
  expect(unarmedSkills(ranks, [{ melee: true, ranged: false }])).toEqual(["Ranged Weapons"]);
  expect(unarmedSkills({ Taijutsu: 50, "Melee Weapons": 0 }, [])).toEqual([]);
});

test("describing a weapon", () => {
  expect(describeWeapon({ category: "Weapon", melee: true, ranged: true, weaponRating: 1, range: 2 })).toBe("Weapon:1 · melee, ranged ≤2 zones");
  expect(describeWeapon({ category: "Gear", melee: false, ranged: false, weaponRating: 0, range: 0 })).toBe("");
});
