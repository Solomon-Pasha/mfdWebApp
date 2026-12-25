// ---------------------------------------------------------------------------
// buffStacking.ts
// Which buffs one roll may use (rules: Buff Stacking, points 1–6 and the
// examples): the strongest set the roller's owned combination stunts allow.
// Mirrors Combat/BuffStacking.cs on the server, so the previews in the
// dialogs equal the roll. Keep the two in step.
// ---------------------------------------------------------------------------

import type { ActiveBuff, ComboPart } from "./types";

export const MAX_BUFFS = 3;

export interface BuffPick {
  buff: ActiveBuff;
  value: number;
}

const sameText = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const isElement = (e: string | null | undefined): e is string =>
  !!e && e.trim() !== "" && !sameText(e, "None");

function hasElement(b: ActiveBuff, element: string | null): boolean {
  return isElement(element) && b.sourceElements.some(e => isElement(e) && sameText(e, element));
}

function sharesElement(a: ActiveBuff, b: ActiveBuff): boolean {
  return a.sourceElements.some(x => isElement(x) && b.sourceElements.some(y => sameText(x, y)));
}

/** Whether a stunt part covers a buff. "element" and element jutsu cover any
 *  jutsu of that element; a non-elemental jutsu only itself; "other" matches
 *  a buff whose source is named the same. */
export function comboPartMatches(part: ComboPart, b: ActiveBuff): boolean {
  switch (part.kind) {
    case "element": return hasElement(b, part.element);
    case "jutsu":
      return part.element !== null
        ? hasElement(b, part.element)
        : part.jutsuId !== null && b.jutsuId === part.jutsuId;
    case "other": return sameText(b.sourceName.trim(), part.label.trim());
    default: return false;
  }
}

function assign(parts: ComboPart[], buffs: ActiveBuff[], used: boolean[], i: number): boolean {
  if (i === parts.length) return true;
  for (let j = 0; j < buffs.length; j++) {
    if (used[j] || !comboPartMatches(parts[i], buffs[j])) continue;
    used[j] = true;
    if (assign(parts, buffs, used, i + 1)) return true;
    used[j] = false;
  }
  return false;
}

/** Whether the parts can each be matched to a different buff. */
export function comboCovers(parts: ComboPart[], buffs: ActiveBuff[]): boolean {
  return parts.length === buffs.length && assign(parts, buffs, new Array(buffs.length).fill(false), 0);
}

function pairOk(a: ActiveBuff, b: ActiveBuff, owned: ComboPart[][]): boolean {
  return !sharesElement(a, b) && owned.some(c => c.length === 2 && comboCovers(c, [a, b]));
}

function tripleOk(a: ActiveBuff, b: ActiveBuff, c: ActiveBuff, owned: ComboPart[][]): boolean {
  return pairOk(a, b, owned) && pairOk(a, c, owned) && pairOk(b, c, owned)
    && owned.some(x => x.length === 3 && comboCovers(x, [a, b, c]));
}

/** The strongest set of positive buffs one roll may use. Highest total wins;
 *  on a tie, fewer buffs. One source (jutsu) counts once. Mirrors
 *  BuffStacking.Choose (C#). */
export function chooseBuffs(candidates: BuffPick[], owned: ComboPart[][]): BuffPick[] {
  // One source counts once: its strongest buff only
  const bySource = new Map<string, BuffPick>();
  for (const x of candidates) {
    if (x.value <= 0) continue;
    const key = JSON.stringify([x.buff.casterId, x.buff.jutsuId, x.buff.sourceName]);
    const have = bySource.get(key);
    if (!have || x.value > have.value) bySource.set(key, x);
  }
  const sources = [...bySource.values()].sort((a, b) => b.value - a.value);

  let best: BuffPick[] = [];
  let bestSum = 0;
  const consider = (set: BuffPick[]) => {
    const sum = set.reduce((t, x) => t + x.value, 0);
    if (sum > bestSum || (sum === bestSum && set.length < best.length)) {
      best = set;
      bestSum = sum;
    }
  };

  for (let i = 0; i < sources.length; i++) {
    consider([sources[i]]);
    for (let j = i + 1; j < sources.length; j++) {
      if (!pairOk(sources[i].buff, sources[j].buff, owned)) continue;
      consider([sources[i], sources[j]]);
      for (let k = j + 1; k < sources.length && MAX_BUFFS >= 3; k++) {
        const a = sources[i].buff, b = sources[j].buff, c = sources[k].buff;
        if (pairOk(a, c, owned) && pairOk(b, c, owned) && tripleOk(a, b, c, owned))
          consider([sources[i], sources[j], sources[k]]);
      }
    }
  }
  return best;
}
