// ---------------------------------------------------------------------------
// stressBoxes.test.ts
// Stress track box counts from the key skill's rank (rules: Stress Tracks
// table). Mirror of StressTracks.BoxCountForRank; same ranks as
// mfdWeb.Tests/CharacterCrudTests.cs (Physique_sets_the_stress_boxes).
// Run from my-ftd-app:  bun test
// ---------------------------------------------------------------------------

import { describe, expect, test } from "bun:test";
import { stressBoxCountForRank } from "../src/features/skills/lib/skillData";

describe("stressBoxCountForRank", () => {
  test.each([
    [0, 2], [1, 2], [19, 2], [20, 3], [39, 3], [40, 4], [59, 4],
    [60, 4], [79, 4], [80, 5], [99, 5], [100, 6], [120, 7],
  ])("rank %i gives %i boxes", (rank, boxes) => {
    expect(stressBoxCountForRank(rank)).toBe(boxes);
  });
});
