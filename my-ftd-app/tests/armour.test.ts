// ---------------------------------------------------------------------------
// armour.test.ts
// Worn armour's mobility cost and item text the client previews (rules:
// Armor). The mirror of CombatEntity.ArmourPenalty in CombatModels.cs; same
// cases as mfdWeb.Tests/ArmourTests.cs.
// ---------------------------------------------------------------------------

import { expect, test } from "bun:test";
import { armourPenalty } from "../src/features/combat/lib/abilities";
import type { ActiveArmor, CombatEntity } from "../src/features/combat/lib/types";
import { armourCostText, describeArmour, describeItem } from "../src/features/items/lib/items";

const unit = (armors: ActiveArmor[]) => ({ armors } as unknown as CombatEntity);

const armour = (sourceName: string, rating: number, itemId: number | null = 1): ActiveArmor => ({
  id: sourceName, sourceName, jutsuId: itemId === null ? 9 : null, rating, ablative: false,
  energy: false, expiresAfterRound: null, itemId, stopsPhysical: true,
});

const skill = (name: string) => ({ kind: "skill" as const, name });

test("worn armour costs −3 per point on the four physical skills", () => {
  const u = unit([armour("Vest", 2)]);
  for (const name of ["Athletics", "Taijutsu", "Melee Weapons", "Ranged Weapons"]) {
    expect(armourPenalty(u, skill(name))?.value).toBe(-6);
  }
});

test("only the highest worn rating counts, never the sum", () => {
  const p = armourPenalty(unit([armour("Vest", 2, 1), armour("Plate", 1, 2)]), skill("Athletics"));
  expect(p?.value).toBe(-6);
  expect(p?.part).toBe("Vest (armour 2) −6");
});

test("jutsu armour (no item) costs no mobility", () => {
  expect(armourPenalty(unit([armour("Jutsu", 4, null)]), skill("Taijutsu"))).toBeNull();
});

test("other skills don't pay it; a stunt action pays by its level skill", () => {
  const u = unit([armour("Vest", 1)]);
  expect(armourPenalty(u, skill("Alertness"))).toBeNull();
  expect(armourPenalty(u, { kind: "jutsu", name: "Stunt action", levelSkill: "Athletics" })?.value).toBe(-3);
  expect(armourPenalty(u, { kind: "jutsu", name: "Ordinary jutsu", levelSkill: null })).toBeNull();
});

test("armour text: what it is, and what it costs when worn", () => {
  expect(describeArmour({ category: "Armor", armorRating: 2, armorStops: "Physical", ablative: true }))
    .toBe("Armor:2 · stops physical · ablative");
  expect(describeArmour({ category: "Gear", armorRating: 2, armorStops: "Physical", ablative: false })).toBe("");
  expect(describeItem({ category: "Armor", melee: false, ranged: false, weaponRating: 0, range: 2, armorRating: 1, armorStops: "Energy", ablative: false }))
    .toBe("Armor:1 · stops energy");
  expect(armourCostText(2)).toBe("−6 to Athletics, Taijutsu, Melee and Ranged Weapons");
});
