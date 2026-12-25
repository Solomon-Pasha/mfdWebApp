// ---------------------------------------------------------------------------
// objectAttack.test.ts
// The object attack dialog's decisions (features/combat/lib/objectAttack.ts):
// which object to show, whether it stands, whether Attack may be pressed, and
// what an ability switch resets. Cases: live, broken before the roll, broken
// by this roll.
// Run from my-ftd-app:  bun test
// ---------------------------------------------------------------------------

import { describe, expect, test } from "bun:test";
import {
  mayAttackObject, objectAttackState, objectGoneText, objectToShow, resetForAbility,
} from "../src/features/combat/lib/objectAttack";
import type { AbilityProfile } from "../src/features/combat/lib/types";

const crate = { name: "Crate", boxes: [false, true] };

describe("objectToShow", () => {
  test("shows the live object while it stands", () => {
    expect(objectToShow({ name: "Crate", boxes: [true, false] }, crate)).toEqual({ name: "Crate", boxes: [true, false] });
  });
  test("keeps the last seen object once it's gone", () => {
    expect(objectToShow(null, crate)).toBe(crate);
  });
});

describe("objectAttackState", () => {
  test("live: it stands and no roll has started", () => {
    expect(objectAttackState(true, false)).toBe("live");
  });
  test("broken before the roll: gone, no roll started", () => {
    expect(objectAttackState(false, false)).toBe("gone-before-roll");
  });
  test("broken by this roll: gone once the roll has started", () => {
    expect(objectAttackState(false, true)).toBe("gone-by-roll");
  });
  test("a live object stays live even after a roll (a miss)", () => {
    expect(objectAttackState(true, true)).toBe("live");
  });
});

describe("objectGoneText", () => {
  test("says so when it was broken before the roll", () => {
    expect(objectGoneText("gone-before-roll", "Vase")).toContain("broken before the roll");
  });
  test("no text while it stands or when the result speaks", () => {
    expect(objectGoneText("live", "Vase")).toBeNull();
    expect(objectGoneText("gone-by-roll", "Vase")).toBeNull();
  });
});

describe("mayAttackObject", () => {
  test("only against a live object, before any roll, with the other checks passing", () => {
    expect(mayAttackObject("live", false, true)).toBe(true);
  });
  test("refused when the other checks fail", () => {
    expect(mayAttackObject("live", false, false)).toBe(false);
  });
  test("refused once a roll has started", () => {
    expect(mayAttackObject("live", true, true)).toBe(false);
  });
  test("refused when the object is gone, before or by a roll", () => {
    expect(mayAttackObject("gone-before-roll", false, true)).toBe(false);
    expect(mayAttackObject("gone-by-roll", true, true)).toBe(false);
  });
});

describe("resetForAbility", () => {
  const profile = (minEffect: number | null, asks: boolean) => ({
    minEffect,
    adv: asks ? { elementalRequirement: true } : null,
    sourceDiscount: null,
  }) as unknown as AbilityProfile;

  test("the new ability's minimum Effect, not the old one", () => {
    expect(resetForAbility(profile(3, false), false).effect).toBe(3);
    expect(resetForAbility(profile(null, false), false).effect).toBe(1);
  });
  test("keeps the elemental source only when the new ability asks for one", () => {
    expect(resetForAbility(profile(1, true), true).source).toBe(true);
    expect(resetForAbility(profile(1, false), true).source).toBe(false);
  });
  test("always clears the condition and the picked invokes", () => {
    const r = resetForAbility(profile(1, false), false);
    expect(r.condition).toBe(false);
    expect(r.clearInvokes).toBe(true);
  });
});
