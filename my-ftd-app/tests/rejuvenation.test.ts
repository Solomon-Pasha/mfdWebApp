// ---------------------------------------------------------------------------
// rejuvenation.test.ts
// The heal arithmetic the dialog shows (features/combat/lib/rejuvenation.ts),
// with the worked examples from known-jutsu.md "Rapid Rejuvenation". Same
// numbers as mfdWeb.Tests/RejuvenationTests.cs.
// ---------------------------------------------------------------------------

import { expect, test } from "bun:test";
import { rejuvenationSteps, rejuvenationTn } from "../src/features/combat/lib/rejuvenation";

test("the target number is 10 × the stress", () => {
  expect(rejuvenationTn(2)).toBe(20);
  expect(rejuvenationTn(0)).toBe(0);
});

test("2 stress with 4 shifts clears both and leaves 1 unspent", () => {
  expect(rejuvenationSteps(2, 4)).toEqual({ cleared: 2, spent: 3, unspent: 1 });
});

test("3 stress with 2 shifts stays at 3", () => {
  expect(rejuvenationSteps(3, 2)).toEqual({ cleared: 0, spent: 0, unspent: 2 });
});

test("4 stress with 14 shifts clears all", () => {
  expect(rejuvenationSteps(4, 14)).toEqual({ cleared: 4, spent: 10, unspent: 4 });
});
