// ---------------------------------------------------------------------------
// invokes.test.ts
// The invoke picker's preview (rules: Fate Points; Using Aspects in Combat):
// free tags cost no FP and give none. Same cases as mfdWeb.Tests/InvokeTests.cs.
// ---------------------------------------------------------------------------

import { expect, test } from "bun:test";
import { describeInvokes, invokeTotals, type InvokeOption } from "../src/features/combat/panels/InvokePicker";

const storm = (freeTags: number) => ({ key: "a", freeTags, maxPerRoll: 4, stressAtMax: true }) as InvokeOption;
const totals = (held: number, used: number) => invokeTotals([storm(held)], new Map([["a", used]]), 30); // AB 4

test("free tags cost no Fate Points", () => {
  expect([1, 2, 3, 4].map((n) => totals(8, n).fp)).toEqual([0, 0, 0, 0]);
  expect(totals(1, 3).fp).toBe(2);
});

test("the bonus can't be read as Fate Points", () => {
  expect(describeInvokes(totals(8, 0), 3)).toBe("3 FP available");
  expect(describeInvokes(totals(8, 2), 3)).toBe("+8 to the roll · 2 free tags · no FP spent");
  expect(describeInvokes(totals(8, 4), 3)).toBe("+16 to the roll · 4 free tags · no FP spent · 1 stress");
  expect(describeInvokes(totals(1, 3), 3)).toBe("+12 to the roll · 1 free tag · spends 2 of 3 FP");
});
