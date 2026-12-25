// ---------------------------------------------------------------------------
// search.ts
// Pure filter behind the search box on every registry list (skills, jutsu,
// stunts, items, characters). A query is split into words; a row matches when
// every word is found somewhere in the row's searchable fields, ignoring case.
// Tags are searchable by both their stored id ("skill:Taijutsu") and their
// display label ("Taijutsu"), so either spelling finds the row.
// No React here, so it can be tested with bun test.
// ---------------------------------------------------------------------------

import { getTag } from "../tags";

type Field = string | null | undefined;

/** The typed words: trimmed, lower-cased, split on whitespace. */
export function searchWords(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/** True when the query is blank, or every typed word appears in the fields. */
export function matchesSearch(query: string, fields: readonly Field[]): boolean {
  const words = searchWords(query);
  if (words.length === 0) return true;
  // Fields are joined with a newline, which the word split never produces, so
  // one word cannot match across two fields.
  const haystack = fields.filter((f): f is string => !!f).join("\n").toLowerCase();
  return words.every((w) => haystack.includes(w));
}

/** The rows that match the query, in their original order. A blank query returns all rows. */
export function filterBySearch<T>(rows: readonly T[], query: string, fieldsOf: (row: T) => readonly Field[]): T[] {
  if (searchWords(query).length === 0) return [...rows];
  return rows.filter((row) => matchesSearch(query, fieldsOf(row)));
}

/** The id and display label of each tag, both searchable. */
export function tagFields(ids: readonly string[]): string[] {
  return ids.flatMap((id) => [id, getTag(id)?.label ?? id]);
}
