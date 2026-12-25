// ---------------------------------------------------------------------------
// stressSlots.test.ts
// Which Mild consequence rows the stress dialog offers on a track (rules:
// Stress Tracks table: 1 Mild slot, or 2 at key skill 60+ …). Mirror of the
// server's MildSlotsOn check in CombatController.Attacks.cs (Absorb).
// Run from my-ftd-app:  bun test
// ---------------------------------------------------------------------------

import { describe, expect, test } from "bun:test";
import { mildRowStates } from "../src/features/combat/lib/stressSlots";

describe("mildRowStates", () => {
  test("one slot, unused: a single free row, as before", () => {
    expect(mildRowStates(1, 0)).toEqual([true]);
  });

  test("one slot, used: a single row shown as taken", () => {
    expect(mildRowStates(1, 1)).toEqual([false]);
  });

  test("two slots, none used: two free rows", () => {
    expect(mildRowStates(2, 0)).toEqual([true, true]);
  });

  test("two slots, one used: first row taken, second free", () => {
    expect(mildRowStates(2, 1)).toEqual([false, true]);
  });

  test("three slots, two used: one free", () => {
    expect(mildRowStates(3, 2)).toEqual([false, false, true]);
  });

  test("all used: every row taken", () => {
    expect(mildRowStates(2, 2)).toEqual([false, false]);
  });

  test("more used than slots (sheet data): no free rows, still one row shown", () => {
    expect(mildRowStates(1, 2)).toEqual([false]);
  });

  test("zero or missing slots still give one row", () => {
    expect(mildRowStates(0, 0)).toEqual([true]);
  });
});
