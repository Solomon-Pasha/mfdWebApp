// ---------------------------------------------------------------------------
// rules.test.ts
// Edge cases for the calculations the client does itself: jutsu strain / CP
// totals, stunt bonuses (mirror of StuntBonusCalc; same cases as
// mfdWeb.Tests/StuntBonusTests.cs) and sheet XP.
// Run from my-ftd-app:  bun test
// Lives outside src/ so `tsc -b` doesn't need Bun's types.
// ---------------------------------------------------------------------------

import { describe, expect, test } from "bun:test";
import { calculateTotals, effectLevelsFor, parseStrainList, standardStrainList, type JutsuFeatures } from "../src/features/jutsu/lib/jutsuCalc";
import { stuntBonusesFor, type StuntBonusGroup } from "../src/features/stunts/lib/stunts";
import { describeBonus } from "../src/features/combat/lib/abilities";
import { signed } from "../src/shared/bonus/format";
import { sheetXp } from "../src/features/characters/lib/xpCost";

describe("writing out a bonus", () => {
  const f = (kind: string, k: number) => ({ kind, k, round: "up" }) as never;
  test("signs", () => expect([3, 0, -2].map(signed)).toEqual(["+3", "+0", "−2"]));
  test("skills, elements, zones and alternates", () => {
    expect(describeBonus({ skills: ["group:melee", "Stealth"], formula: f("effect", 2) })).toBe("+2×Effect to melee skills, Stealth");
    expect(describeBonus({ skills: [], element: "Shadow", formula: f("ab", 1), negative: true, who: "zone", alt: f("flat", 3), altLabel: "while moving" }))
      .toBe("−AB to Shadow rolls for everyone in the zone · −3 while moving");
  });
});

describe("jutsu strain and CP", () => {
  const features = (rows: object[], strainPerLevel: number[] = []) =>
    ({ rows, effectSpec: { strainPerLevel } }) as unknown as JutsuFeatures;

  test("a thousand rows add up", () => {
    expect(calculateTotals(features(Array(1000).fill({ strain: 10 })))).toEqual({ strain: [10000], cp: [2000] });
  });
  test("never below 5 strain, however many disadvantages", () => {
    expect(calculateTotals(features(Array(1000).fill({ strain: -10 })))).toEqual({ strain: [5], cp: [1] });
    expect(calculateTotals(features([]))).toEqual({ strain: [5], cp: [1] });
  });
  test("CP rounds up and short rows repeat their last level", () => {
    expect(calculateTotals(features([{ strainPerLevel: [1, 2] }], [5, 5, 5]))).toEqual({ strain: [6, 7, 7], cp: [2, 2, 2] });
  });
  test("level 120 effect lists", () => {
    const s = standardStrainList(120);
    expect(s).toHaveLength(120);
    expect(s.every(Number.isFinite)).toBe(true);
    expect(effectLevelsFor({ rangeType: "ab_times", min: 0 } as never, 13)).toEqual(Array.from({ length: 13 }, (_, i) => i));
  });
  test("strain list parsing", () => {
    expect(parseStrainList("")).toEqual([]);
    expect(parseStrainList("1, x")).toBeNull();
    expect(parseStrainList(" 5, ,10 ")).toEqual([5, 10]);
  });
});

describe("stunt bonuses on one stat", () => {
  const flat = (k: number, extra: Partial<StuntBonusGroup> = {}, target = "Taijutsu", negative = false): StuntBonusGroup =>
    ({ pick: "highest", terms: [{ negative, k, basis: "flat", targets: [target], round: "down" }], ...extra });
  const total = (...groups: StuntBonusGroup[]) =>
    stuntBonusesFor({ name: "Taijutsu", kind: "skill", rank: 40, category: "combat", tags: ["role:Combat"] },
      groups.map((g, i) => ({ name: `S${i}`, effect: { bonuses: [g] } })), () => 0).reduce((a, p) => a + p.value, 0);

  test("add up, positive and negative", () => {
    expect(total(...Array(1000).fill(flat(1)))).toBe(1000);
    expect(total(flat(5), flat(2, {}, "Taijutsu", true))).toBe(3);
  });
  test("same stack name keeps the largest", () => {
    expect(total(flat(2, { stack: "a" }), flat(5, { stack: "A" }), flat(3, { stack: "a" }))).toBe(5);
  });
  test("name, category and tag targets all count", () => {
    expect(total(flat(1), flat(2, {}, "category:combat"), flat(3, {}, "tag:role:Combat"))).toBe(6);
  });
  test("enormous amounts stop at the server's limit", () => {
    expect(total(flat(1e300))).toBe(1_000_000);
  });
  test("conditions and other stats are left out", () => {
    expect(total(flat(9, { condition: "in water" }), flat(9, {}, "Stealth"))).toBe(0);
  });
});

describe("sheet XP", () => {
  test("level 120, a double-cost skill, half-price jutsu and repeated stunts", () => {
    const xp = sheetXp({
      skillRanks: { Taijutsu: 120, Sealing: 10 }, jutsuLevels: { 1: 10, 2: 10 }, isCivilian: false,
      stunts: Array(3).fill({ stuntId: 1, name: "R", xpCost: 100 }),
    }, [{ name: "Taijutsu", costMultiplier: 1 }, { name: "Sealing", costMultiplier: 2 }], () => "Fire");
    expect(xp.skillTotal).toBe(7260 + 110);
    expect(xp.jutsuTotal).toBe(55 + 28); // the second Fire jutsu is half price, 27.5 rounded
    expect(xp.stuntTotal).toBe(300);
  });
  test("non-elemental jutsu are never halved, and don't affect elemental ones", () => {
    const xp = sheetXp({ skillRanks: {}, jutsuLevels: { 1: 50, 2: 25, 3: 10, 4: 10 }, isCivilian: false, stunts: [] },
      [], (id) => (id <= 2 ? "None" : "Wind"));
    expect(xp.jutsu).toEqual({ 1: 1275, 2: 325, 3: 55, 4: 28 });
  });
});
