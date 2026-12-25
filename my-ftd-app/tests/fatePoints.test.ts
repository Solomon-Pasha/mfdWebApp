// ---------------------------------------------------------------------------
// fatePoints.test.ts
// The Fate Points preview for "Save to character sheets" (rules.md, "Fate
// Points from Conflicts"). Same cases as the server's CommitTests.cs.
// ---------------------------------------------------------------------------

import { expect, test } from "bun:test";
import { fateAward, fateAwardText } from "../src/features/combat/lib/fatePoints";

const taken = (n: number) => Array.from({ length: n }, () => ({ fromSheet: false }));
const fromSheet = (n: number) => Array.from({ length: n }, () => ({ fromSheet: true }));

test("a loser gets one point per consequence taken", () => {
  expect(fateAward(taken(2), false).points).toBe(2);
});

test("a winner with no consequences gets one point", () => {
  expect(fateAward([], true).points).toBe(1);
});

test("a winner who took two consequences gets three", () => {
  expect(fateAward(taken(2), true).points).toBe(3);
});

test("nothing taken and nothing won earns nothing", () => {
  expect(fateAward([], false).points).toBe(0);
});

test("consequences carried in from the sheet don't count", () => {
  expect(fateAward([...fromSheet(2), ...taken(1)], false).points).toBe(1);
  expect(fateAward(fromSheet(2), false).points).toBe(0);
});

test("the wording matches the fight log", () => {
  expect(fateAwardText(fateAward(taken(2), true))).toBe("2 Consequences, 1 victory");
  expect(fateAwardText(fateAward(taken(1), false))).toBe("1 Consequence");
  expect(fateAwardText(fateAward([], true))).toBe("1 victory");
  expect(fateAwardText(fateAward([], false))).toBe("");
});

test("Borrowed Energy, added after the fight, doesn't earn a Fate Point", () => {
  const borrowed = [{ fromSheet: false, afterFight: true }];
  expect(fateAward(borrowed, false).points).toBe(0);
  expect(fateAward([...borrowed, ...taken(1)], true).points).toBe(2);
});
