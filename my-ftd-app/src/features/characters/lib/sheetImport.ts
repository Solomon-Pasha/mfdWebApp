// ---------------------------------------------------------------------------
// sheetImport.ts
// Turns a character's Google Sheets tab (as CSV) into values for the
// character creator. Two steps, both pure so they can be unit tested:
//   readSheet   finds the sections by their headings. The players' sheets put
//               several tables side by side, so every heading is located by
//               its text, never by a fixed row or column:
//                 Aspects                     list below; the name is the
//                                             first cell of the heading's row
//                 Skills         … Level …    "Level" is the bought rank;
//                                             "Eff. Level" (wounds, buffs) is
//                                             ignored
//                 Techniques (…) … Level …    one table per element
//                 Stunts / Combination Stunts list below
//               A table ends at its first empty name.
//   matchSheet  matches the names to the app's skills, jutsu and stunts.
//               Only unambiguous matches count; the rest are reported.
// The CSV comes from POST /api/import/google-sheet (SheetImportController).
// ---------------------------------------------------------------------------

import { MAX_SKILL_LEVEL } from "../../jutsu/lib/jutsuCalc";
import { JUTSU_ELEMENTS } from "../../stunts/lib/stunts";

export interface SheetEntry { name: string; level: number }
/** `element` comes from the table's heading: "Techniques (Wind)" → Wind. A
 *  heading that isn't one of the app's elements is "None". */
export interface SheetJutsu extends SheetEntry { element: string }

const elementOfHeading = (heading: string): string => {
  const inside = /\((.*)\)/.exec(heading)?.[1].trim().toLowerCase();
  return JUTSU_ELEMENTS.find((e) => e.toLowerCase() === inside) ?? "None";
};

export interface ParsedSheet {
  name: string | null;
  fatePoints: number | null;
  aspects: string[];
  skills: SheetEntry[];
  jutsu: SheetJutsu[];
  stunts: string[];
}

/** RFC 4180 CSV: quoted cells may contain commas, quotes ("") and newlines. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (src[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell !== "" || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}

/** Headings that end the table above them even without an empty row. */
const HEADING = /^(skills|skills pyramid|techniques( \(.*\))?|max level by element|stunts|combination stunts|equipment|aspects)$/;

export function readSheet(rows: string[][]): ParsedSheet {
  const at = (r: number, c: number) => (rows[r]?.[c] ?? "").replace(/[​﻿]/g, "").trim();
  const low = (r: number, c: number) => at(r, c).toLowerCase();
  const out: ParsedSheet = { name: null, fatePoints: null, aspects: [], skills: [], jutsu: [], stunts: [] };
  let aspectsFound = false;

  /** Reads name + level pairs below a heading; null if it has no "Level" column. */
  const table = (r: number, c: number): SheetEntry[] | null => {
    let levelCol = -1;
    for (let k = c + 1; k <= c + 4 && levelCol < 0; k++) if (low(r, k) === "level") levelCol = k;
    if (levelCol < 0) return null;
    const entries: SheetEntry[] = [];
    for (let i = r + 1; i < rows.length && at(i, c) && !HEADING.test(low(i, c)); i++) {
      const level = Math.floor(Number(at(i, levelCol))); // "" → 0; "-" → NaN → 0
      entries.push({ name: at(i, c), level: Number.isFinite(level) ? Math.max(0, level) : 0 });
    }
    return entries;
  };

  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < rows[r].length; c++) {
      const cell = low(r, c);
      if (cell === "skills") out.skills.push(...(table(r, c) ?? []));
      else if (/^techniques( \(.*\))?$/.test(cell)) out.jutsu.push(...(table(r, c) ?? []).map((e) => ({ ...e, element: elementOfHeading(cell) })));
      else if (cell === "stunts" || cell === "combination stunts") {
        for (let i = r + 1; i < rows.length && at(i, c) && !HEADING.test(low(i, c)); i++) out.stunts.push(at(i, c));
      } else if (cell === "aspects" && !aspectsFound) {
        aspectsFound = true;
        for (let i = r + 1; i < rows.length && at(i, c) && !HEADING.test(low(i, c)); i++) out.aspects.push(at(i, c));
        out.name = rows[r].slice(0, c).map((_, k) => at(r, k)).find((x) => x) ?? null;
      } else if (cell === "fate points" && out.fatePoints === null && /^\d{1,6}$/.test(at(r, c + 1))) {
        out.fatePoints = Number(at(r, c + 1)); // the ledger's "Fate Points | Notes" heading has no number
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

/** Lower case, no accents, apostrophes dropped, other punctuation → space. */
export function normaliseName(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/['’‘]/g, "").replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** "Alertness (+40% if …)" → "Alertness". */
const withoutNote = (s: string) => s.replace(/\s*\(.*$/s, "").trim();
const afterColon = (s: string) => (s.includes(":") ? s.slice(s.lastIndexOf(":") + 1).trim() : s);

interface Named { name: string }

/** The one item sharing a spelling with `name`; exact names win, ties → none. */
function findMatch<T extends Named>(name: string, items: T[], spellings: (n: string) => string[]): T | null {
  const key = normaliseName(name);
  const exact = items.find((i) => i.name === name) ?? items.find((i) => normaliseName(i.name) === key);
  if (exact) return exact;
  const keys = (n: string) => spellings(n).map(normaliseName).filter((k) => k);
  const wanted = new Set(keys(name));
  const hits = items.filter((i) => keys(i.name).some((k) => wanted.has(k)));
  return hits.length === 1 ? hits[0] : null;
}

/** "Pangolin Clan Technique: Pantokrator's Hammer" = "Pantokrator's Hammer Technique";
 *  "Giant's Causeway / Earth Pillar Jump" = "Earth Pillar Jump". */
function jutsuSpellings(name: string): string[] {
  const parts = [name, afterColon(name), ...name.split("/")].flatMap((n) => [n, withoutNote(n)]);
  return parts.flatMap((n) => [n, n.trim().replace(/\s+(technique|jutsu)$/i, "")]);
}

function stuntSpellings(name: string): string[] {
  const plain = withoutNote(name);
  // "Earth Element Apprentice" is the app's "Elemental Apprentice".
  const rank = /^\S+ element (apprentice|journeyman|master|grandmaster)$/i.exec(plain);
  // "Bloodline: Frozen Skein" is the app's "Mori (Frozen Skein)".
  const bloodline = /^bloodline:\s*(.+)$/i.exec(plain) ?? /^\S+ \(([^()]+)\)$/.exec(name);
  return [
    name, plain,
    ...(bloodline ? [`bloodline ${bloodline[1]}`] : []),
    ...(rank ? [`Elemental ${rank[1]}`] : []),
    // "Martial Arts Style: Roki" = "Roki"
    ...(/^martial arts?( style)?:/i.test(plain) ? [afterColon(plain)] : []),
    // "Yamanaka Technique" = "Yamanaka Technique: Polished Mind of …"
    ...(plain.includes(":") && !/^(bloodline|martial arts?( style)?|combination stunt|elemental affinity):?/i.test(plain)
      ? [plain.slice(0, plain.indexOf(":"))] : []),
    plain.replace(/\s+\d+$/, ""), // "Wheeler-Dealer 1"
  ];
}

export interface MatchSkill extends Named { category: string; costMultiplier: number; requiresSpecialization?: boolean }
export interface MatchJutsu extends Named { id: number }
export interface MatchStunt extends Named { id: number; repeatable: boolean }

/** A skill on the sheet the app doesn't have; can be created as a custom skill. */
export interface MissingSkill extends SheetEntry { category: string; costMultiplier: number }

export interface SheetMatch {
  skills: Record<string, number>;
  jutsu: Record<number, number>;
  stunts: { stuntId: number; name: string; note: string | null }[];
  /** Matched under a different name: worth a glance before saving. */
  renamed: { from: string; to: string }[];
  missingSkills: MissingSkill[];
  /** Not in the app; can be created as blank jutsu (name and element only). */
  missingJutsu: SheetJutsu[];
  missingStunts: string[];
  /** Levels above the app's limit, lowered to it. */
  capped: string[];
}

export function matchSheet(sheet: ParsedSheet, app: { skills: MatchSkill[]; jutsu: MatchJutsu[]; stunts: MatchStunt[] }): SheetMatch {
  const out: SheetMatch = {
    skills: {}, jutsu: {}, stunts: [], renamed: [], missingSkills: [], missingJutsu: [], missingStunts: [], capped: [],
  };
  const rename = (from: string, to: string) => {
    if (normaliseName(from) !== normaliseName(to) && !out.renamed.some((r) => r.from === from)) out.renamed.push({ from, to });
  };
  const capLevel = (e: SheetEntry) => {
    if (e.level > MAX_SKILL_LEVEL) out.capped.push(e.name);
    return Math.min(MAX_SKILL_LEVEL, e.level);
  };

  for (const e of sheet.skills) {
    if (e.level <= 0) continue;
    const level = capLevel(e);
    const exact = findMatch(e.name, app.skills, (n) => [n]);
    const base = findMatch(withoutNote(e.name), app.skills, (n) => [n]);
    // Craftsmanship (Calligraphy) and (Carpentry) are separate skills
    // (rules: Craftsmanship), so a specialization never matches the plain one.
    const hit = exact ?? (base?.requiresSpecialization ? null : base);
    if (hit) {
      out.skills[hit.name] = Math.max(out.skills[hit.name] ?? 0, level);
      rename(e.name, hit.name);
    } else if (!out.missingSkills.some((m) => normaliseName(m.name) === normaliseName(e.name))) {
      out.missingSkills.push({ name: e.name, level, category: base?.category ?? "knowledge", costMultiplier: base?.costMultiplier ?? 1 });
    }
  }
  for (const e of sheet.jutsu) {
    if (e.level <= 0) continue;
    const level = capLevel(e);
    const hit = findMatch(e.name, app.jutsu, jutsuSpellings);
    if (hit) {
      out.jutsu[hit.id] = Math.max(out.jutsu[hit.id] ?? 0, level);
      rename(e.name, hit.name);
    } else if (!out.missingJutsu.some((m) => normaliseName(m.name) === normaliseName(e.name))) {
      out.missingJutsu.push({ name: e.name, level, element: e.element });
    }
  }
  for (const name of sheet.stunts) {
    const hit = findMatch(name, app.stunts, stuntSpellings);
    if (!hit) { if (!out.missingStunts.includes(name)) out.missingStunts.push(name); continue; }
    rename(name, hit.name);
    if (!hit.repeatable && out.stunts.some((s) => s.stuntId === hit.id)) continue;
    out.stunts.push({ stuntId: hit.id, name: hit.name, note: normaliseName(name) === normaliseName(hit.name) ? null : name });
  }
  return out;
}
