// ---------------------------------------------------------------------------
// sheetImport.test.ts
// Reading a character's Google Sheets tab and matching its names. The CSV is
// a cut-down version of the players' layout: tables side by side, an
// "Eff. Level" column, and unrelated tables (pyramid, XP log) to be ignored.
// ---------------------------------------------------------------------------

import { describe, expect, test } from "bun:test";
import { matchSheet, parseCsv, readSheet } from "../src/features/characters/lib/sheetImport";
import { parseMultiplier } from "../src/features/skills/lib/createSkill";

const CSV = [
  `,,,,,,,,,,,99`,
  `,Test Ninja,Female,,Aspects,,,,,Fate Points,Notes,XP`,
  `,    Fate Points,8,,"High Concept: Loud, Proud",,,,,6,"a ""quoted""\nnote",1`,
  `,    Chakra,330,,Team Uplift,,,,,,,`,
  `,,,,,,,,,,,`,
  `,Skills,Eff. Level,Level,AB,,,Techniques (Non-Elemental),Level,AB,,`,
  `,Alertness (+40% if seal active),83,59,6,,,Dispel,1,1,,`,
  `,Craftsmanship (Calligraphy),55,49,5,,,Pantokrator's Hammer Technique,10,2,,`,
  `,Craftsmanship (Basket Weaving (Underwater)),9,3,1,,,,,,,`,
  `,Sealing,12,,,,,Techniques (Wind),Eff.,Level,AB,`,
  `,Taijutsu,500,500,,,,Fūton: Echolocation,30,20,3,`,
  `,Cooking,1,1,1,,,Cave / Earth Pillar Jump,40,30,4,`,
  `,,,,,,,Max Level By Element,,Level,,`,
  `,Skills Pyramid,,,Stunts,,XP Cost,Wind,,40,,`,
  `,1-9,29,,Bloodline: Frozen Skein,,30,,,,,`,
  `,10-19,8,,Martial Arts Style: Roki,,100,,,,,`,
  `,,,,Wheeler-Dealer 1,,75,,,,,`,
  `,,,,Earth Element Apprentice,,25,,,,,`,
  `,,,,Akimichi,,20,,,,,`,
  `,,,,Akimichi,,30,,,,,`,
  `,,,,Combination Stunts,,,,,,,`,
  `,,,,Smash & Blast,,100,,,,,`,
  `,,,,Elemental Affinity: Wind (native),,0,,,,,`,
].join("\r\n");

const APP = {
  skills: [
    { name: "Alertness", category: "combat", costMultiplier: 1 },
    { name: "Taijutsu", category: "combat", costMultiplier: 1 },
    { name: "Sealing", category: "ninjutsu", costMultiplier: 2 },
    { name: "Craftsmanship", category: "physical", costMultiplier: 1, requiresSpecialization: true },
  ],
  jutsu: [
    { id: 1, name: "Pangolin Clan Technique: Pantokrator's Hammer" },
    { id: 2, name: "Echolocation" },
    { id: 3, name: "Earth Pillar Jump" },
  ],
  stunts: [
    "Mori (Frozen Skein)", "Roki", "Wheeler-Dealer", "Elemental Apprentice", "Akimichi", "Smash & Blast", "Elemental Chakra Affinity", "Roki, Version 2",
  ].map((name, id) => ({ id, name, repeatable: name === "Wheeler-Dealer" })),
};

describe("reading the sheet", () => {
  const sheet = readSheet(parseCsv(CSV));
  test("name, aspects and fate points", () => {
    expect(sheet.name).toBe("Test Ninja");
    expect(sheet.aspects).toEqual(["High Concept: Loud, Proud", "Team Uplift"]);
    expect(sheet.fatePoints).toBe(8);
  });
  test("skills use Level, not Eff. Level, and stop at the empty row", () => {
    expect(sheet.skills.map((s) => s.level)).toEqual([59, 49, 3, 0, 500, 1]);
  });
  test("every Techniques table, without the per-element summary", () => {
    expect(sheet.jutsu.map((j) => [j.name, j.level])).toEqual([
      ["Dispel", 1], ["Pantokrator's Hammer Technique", 10], ["Fūton: Echolocation", 20], ["Cave / Earth Pillar Jump", 30],
    ]);
  });
  test("combination stunts are included once, without their heading", () => {
    expect(sheet.stunts).toHaveLength(8);
    expect(sheet.stunts.filter((s) => s === "Smash & Blast")).toHaveLength(1);
    expect(sheet.stunts).not.toContain("Combination Stunts");
  });
  test("a tab with another layout gives nothing", () => {
    expect(readSheet(parseCsv("a,b\nSkills,Rank\nTaijutsu,5")).skills).toEqual([]);
    expect(readSheet(parseCsv(""))).toMatchObject({ name: null, skills: [], jutsu: [], stunts: [] });
  });
});

describe("matching names", () => {
  const m = matchSheet(readSheet(parseCsv(CSV)), APP);
  test("skills: notes ignored, over-limit levels capped, rank 0 left out", () => {
    expect(m.skills).toEqual({ Alertness: 59, Taijutsu: 120 });
    expect(m.capped).toEqual(["Taijutsu"]);
  });
  test("each craft stays its own skill", () => {
    expect(m.missingSkills).toEqual([
      { name: "Craftsmanship (Calligraphy)", level: 49, category: "physical", costMultiplier: 1 },
      { name: "Craftsmanship (Basket Weaving (Underwater))", level: 3, category: "physical", costMultiplier: 1 },
      { name: "Cooking", level: 1, category: "knowledge", costMultiplier: 1 },
    ]);
    const withCraft = { ...APP, skills: [...APP.skills, { name: "Craftsmanship (Calligraphy)", category: "physical", costMultiplier: 1 }] };
    expect(matchSheet(readSheet(parseCsv(CSV)), withCraft).skills["Craftsmanship (Calligraphy)"]).toBe(49);
  });
  test("jutsu", () => {
    expect(m.jutsu).toEqual({ 1: 10, 2: 20, 3: 30 });
    expect(m.missingJutsu).toEqual([{ name: "Dispel", level: 1, element: "None" }]);
  });
  test("a missing jutsu takes its table's element; unknown elements are None; repeats count once", () => {
    const csv = "Techniques (Wind),Level\nGale,2\nGale,2\n,\nTechniques (Shadow),Level\nStep,3\n,\nTechniques (Ice),Level\nMirror,4";
    expect(matchSheet(readSheet(parseCsv(csv)), APP).missingJutsu).toEqual([
      { name: "Gale", level: 2, element: "Wind" }, { name: "Step", level: 3, element: "Shadow" },
      { name: "Mirror", level: 4, element: "None" },
    ]);
  });
  test("stunts: renamed ones keep the sheet's name as a note, repeats count once", () => {
    expect(m.stunts.map((s) => s.name)).toEqual(["Mori (Frozen Skein)", "Roki", "Wheeler-Dealer", "Elemental Apprentice", "Akimichi", "Smash & Blast"]);
    expect(m.stunts[0].note).toBe("Bloodline: Frozen Skein");
    expect(m.stunts[4].note).toBeNull();
    expect(m.missingStunts).toEqual(["Elemental Affinity: Wind (native)"]);
  });
});

test("XP multipliers: decimals with a point or comma, nothing else", () => {
  expect(["1.5", "1,5", " 0.5 ", "", "0", "-1", "abc", "1e999"].map(parseMultiplier)).toEqual([1.5, 1.5, 0.5, null, null, null, null, null]);
});
