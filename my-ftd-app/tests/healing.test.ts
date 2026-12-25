// ---------------------------------------------------------------------------
// healing.test.ts
// The heal-time text on the sheet's Consequences (rules: Consequences and
// Injury — Time to Heal table; Healing). Mirrors Consequences.HealShifts in
// Models/Character.cs. Display only: nothing here heals anything.
// ---------------------------------------------------------------------------

import { expect, test } from "bun:test";
import { healTimeText, takenOnText } from "../src/features/characters/lib/healing";

test("each severity shows its time to heal and shift count", () => {
  expect(healTimeText("Mild")).toBe("about a day (400 shifts)");
  expect(healTimeText("Moderate")).toBe("about a week (2,800 shifts)");
  expect(healTimeText("Severe")).toBe("months (44,800 shifts)");
});

test("an unknown severity shows nothing and does not throw", () => {
  expect(healTimeText("Fatal")).toBeNull();
  expect(healTimeText("")).toBeNull();
  expect(healTimeText("constructor")).toBeNull(); // not an inherited object key
});

test("the date taken is shown only when it is a real date", () => {
  expect(takenOnText("2026-03-12T12:00:00Z")).toContain("2026");
  expect(takenOnText("2026-03-12T12:00:00Z")).toStartWith("taken ");
  expect(takenOnText(undefined)).toBeNull();
  expect(takenOnText(null)).toBeNull();
  expect(takenOnText("")).toBeNull();
  expect(takenOnText("not a date")).toBeNull();
});
