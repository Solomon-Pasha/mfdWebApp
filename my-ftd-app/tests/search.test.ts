// ---------------------------------------------------------------------------
// search.test.ts
// The registry search box (shared/registry/search.ts): every typed word must
// appear somewhere in a row's fields, ignoring case; tags match by id or label;
// a blank query keeps every row; no match gives an empty list.
// ---------------------------------------------------------------------------

import { expect, test } from "bun:test";
import { filterBySearch, matchesSearch, searchWords, tagFields } from "../src/shared/registry/search";

interface Row { name: string; description: string | null; tags: string[] }

const rows: Row[] = [
  { name: "Kamui", description: "Phase through matter", tags: ["skill:Stealth", "elem:Wind"] },
  { name: "Vampiric Dew", description: null, tags: ["stunt:Bloodline"] },
  { name: "Wind Dragon Rush", description: "A rushing gust", tags: ["skill:Taijutsu", "elem:Wind"] },
];
const fieldsOf = (r: Row) => [r.name, r.description, ...tagFields(r.tags)];
const names = (xs: Row[]) => xs.map((r) => r.name);

test("searchWords trims, lower-cases and splits on whitespace", () => {
  expect(searchWords("  Wind   DRAGON ")).toEqual(["wind", "dragon"]);
  expect(searchWords("   ")).toEqual([]);
});

test("several words must all be found, in any order", () => {
  expect(names(filterBySearch(rows, "rush wind", fieldsOf))).toEqual(["Wind Dragon Rush"]);
  expect(names(filterBySearch(rows, "wind phase", fieldsOf))).toEqual(["Kamui"]);
  expect(names(filterBySearch(rows, "wind rushing", fieldsOf))).toEqual(["Wind Dragon Rush"]);
});

test("a word must sit inside one field, not span two", () => {
  expect(matchesSearch("kamuiphase", ["Kamui", "Phase through matter"])).toBe(false);
});

test("matching ignores case", () => {
  expect(names(filterBySearch(rows, "KAMUI", fieldsOf))).toEqual(["Kamui"]);
  expect(names(filterBySearch(rows, "gUsT", fieldsOf))).toEqual(["Wind Dragon Rush"]);
});

test("tags match by their label and by their stored id", () => {
  expect(names(filterBySearch(rows, "Taijutsu", fieldsOf))).toEqual(["Wind Dragon Rush"]);
  expect(names(filterBySearch(rows, "skill:taijutsu", fieldsOf))).toEqual(["Wind Dragon Rush"]);
  expect(names(filterBySearch(rows, "stunt:Bloodline", fieldsOf))).toEqual(["Vampiric Dew"]);
});

test("a blank or whitespace query returns every row in order", () => {
  expect(names(filterBySearch(rows, "", fieldsOf))).toEqual(names(rows));
  expect(names(filterBySearch(rows, "   ", fieldsOf))).toEqual(names(rows));
});

test("a query that matches nothing returns an empty list", () => {
  expect(filterBySearch(rows, "zanpakuto", fieldsOf)).toEqual([]);
  expect(filterBySearch(rows, "kamui zanpakuto", fieldsOf)).toEqual([]);
});

test("null and missing fields are skipped", () => {
  expect(matchesSearch("dew", [null, undefined, "Vampiric Dew"])).toBe(true);
  expect(matchesSearch("anything", [null, undefined])).toBe(false);
});

test("tagFields gives the id and the label, and the id alone for an unknown tag", () => {
  expect(tagFields(["skill:Taijutsu"])).toEqual(["skill:Taijutsu", "Taijutsu"]);
  expect(tagFields(["custom:Thing"])).toEqual(["custom:Thing", "custom:Thing"]);
});
