// ---------------------------------------------------------------------------
// StuntBonusEditor.tsx
// Edits a stunt's passive bonuses (StuntBonusGroup[] in features/stunts/lib/stunts.ts) —
// the owner's formula (Dec 2026):
//   (Highest | Lowest) of a list of {
//     (+/−) N × (skill level | AB) to (Skill), capped by n × (skill level)
//   }
// One group = one "highest / lowest of" list; each term names its source
// skill, its targets and an optional cap. Groups add up, except groups with
// the same stack name (only the largest counts — Chūnin Combat Training
// replaces Genin's). A condition makes the group display-only.
// Targets can be skill names, a skill category ("category:combat" — every
// combat skill) or a tag ("tag:elem:Fire" — Fire jutsu; "tag:role:Combat"
// — anything with that tag). Jutsu only match tags / elements; "the target
// itself" as a source then means the jutsu's level.
// Combat adds the result to rolls of the target skill (not to its AB):
// StuntBonusCalc in Models/Stunts.cs, applied in CombatController.
// Built from the shared bonus inputs (shared/bonus/BonusEditor.tsx).
// A preview row shows the result for sample ranks.
// ---------------------------------------------------------------------------

import { useState } from "react";
import { f } from "./PrerequisitesEditor";
import { AmountInput, SignSelect, TargetChips, type OptionGroup } from "../../../shared/bonus/BonusEditor";
import { ALL_TAGS } from "../../../shared/tags";
import { SKILL_CATEGORIES } from "../../skills/lib/skillData";
import {
  TARGET_CATEGORY, TARGET_TAG, describeBonusGroup, describeTarget, stuntBonusesFor,
  type BonusSubject, type StuntBonusGroup, type StuntBonusTerm,
} from "../lib/stunts";
import { NATURE_ELEMENTS } from "../../../shared/elements";

const TERM_KINDS = [
  { value: "flat", label: "flat k" },
  { value: "level", label: "k × skill level" },
  { value: "ab", label: "k × skill AB" },
];

/** Tags a bonus can target (elements are listed on their own). */
const TARGET_TAGS = ALL_TAGS.filter((t) => t.appliesTo.some((a) => a === "skill" || a === "jutsu") && !t.id.startsWith("elem:"));
const TARGET_GROUPS: OptionGroup[] = [
  { label: "Every skill in a category", options: SKILL_CATEGORIES.map((c) => ({ value: `${TARGET_CATEGORY}${c.id}`, label: `${c.label} skills` })) },
  {
    label: "Jutsu of an element",
    options: NATURE_ELEMENTS.map((el) => ({ value: `${TARGET_TAG}elem:${el}`, label: `${el} jutsu` })),
  },
  ...[...new Set(TARGET_TAGS.map((t) => t.group))].map((g) => ({
    label: `Tagged: ${g}`,
    options: TARGET_TAGS.filter((t) => t.group === g).map((t) => ({ value: `${TARGET_TAG}${t.id}`, label: `${t.label} (${t.id})` })),
  })),
];

interface Props {
  value: StuntBonusGroup[];
  onChange: (v: StuntBonusGroup[]) => void;
  skillNames: string[];
}

const newTerm = (): StuntBonusTerm => ({
  negative: false, k: 1, basis: "flat", source: null, targets: [], round: "down", cap: null,
});

export default function StuntBonusEditor({ value, onChange, skillNames }: Props) {
  const setGroup = (i: number, patch: Partial<StuntBonusGroup>) =>
    onChange(value.map((g, j) => (j === i ? { ...g, ...patch } : g)));

  return (
    <>
      <datalist id="bonus-skill-names">{skillNames.map((n) => <option key={n} value={n} />)}</datalist>
      {value.map((g, gi) => {
        const setTerm = (ti: number, patch: Partial<StuntBonusTerm>) =>
          setGroup(gi, { terms: g.terms.map((t, j) => (j === ti ? { ...t, ...patch } : t)) });
        return (
          <div key={gi} style={f.sub}>
            <div style={f.row}>
              {g.terms.length > 1 && (
                <label style={{ ...f.field, flex: "0 0 110px" }}>Take the
                  <select style={f.input} value={g.pick}
                    onChange={(e) => setGroup(gi, { pick: e.target.value as StuntBonusGroup["pick"] })}>
                    <option value="highest">Highest</option>
                    <option value="lowest">Lowest</option>
                  </select>
                </label>
              )}
              <label style={f.field}>Only when (shown, not applied automatically)
                <input style={f.input} value={g.condition ?? ""} placeholder="always"
                  onChange={(e) => setGroup(gi, { condition: e.target.value || null })} />
              </label>
              <label style={{ ...f.field, flex: "0 0 150px" }}>Stack name
                <input style={f.input} value={g.stack ?? ""} placeholder="adds to others"
                  title="Groups with the same stack name don't add up: only the largest counts"
                  onChange={(e) => setGroup(gi, { stack: e.target.value || null })} />
              </label>
              <button style={f.remove} onClick={() => onChange(value.filter((_, j) => j !== gi))}>Remove group</button>
            </div>

            {g.terms.map((t, ti) => (
              <div key={ti} style={{ ...f.row, borderTop: "1px solid #2A2A30", paddingTop: "0.4rem" }}>
                <SignSelect negative={t.negative} onChange={(negative) => setTerm(ti, { negative })} />
                <AmountInput label="Amount" kinds={TERM_KINDS} rounds={["down", "up", "nearest"]}
                  value={{ kind: t.basis, k: t.k, round: t.round }}
                  onChange={(v) => setTerm(ti, {
                    basis: v.kind as StuntBonusTerm["basis"], k: v.k, round: v.round as StuntBonusTerm["round"],
                  })} />
                {t.basis !== "flat" && (
                  <label style={f.field}>of skill
                    <input style={f.input} list="bonus-skill-names" value={t.source ?? ""} placeholder="the target itself"
                      onChange={(e) => setTerm(ti, { source: e.target.value || null })} />
                  </label>
                )}
                <div style={{ ...f.field, flex: "1 1 100%" }}>
                  to skill(s)
                  <TargetChips value={t.targets} onChange={(targets) => setTerm(ti, { targets })} describe={describeTarget}
                    groups={TARGET_GROUPS} placeholder="+ category / element / tag"
                    freeText={{ list: "bonus-skill-names", placeholder: "+ skill (Enter)" }} />
                </div>
                <label style={f.check}>
                  <input type="checkbox" checked={!!t.cap}
                    onChange={(e) => setTerm(ti, { cap: e.target.checked ? { k: 1, skill: null, applies: "total" } : null })} />
                  capped
                </label>
                {t.cap && (
                  <>
                    <label style={{ ...f.field, flex: "0 0 60px" }}>at n
                      <input style={f.input} type="number" step="any" value={t.cap.k}
                        onChange={(e) => setTerm(ti, { cap: { ...t.cap!, k: Number(e.target.value) || 0 } })} />
                    </label>
                    <label style={f.field}>× level of
                      <input style={f.input} list="bonus-skill-names" value={t.cap.skill ?? ""} placeholder="the source skill"
                        onChange={(e) => setTerm(ti, { cap: { ...t.cap!, skill: e.target.value || null } })} />
                    </label>
                    <label style={{ ...f.field, flex: "0 0 150px" }}>applies to
                      <select style={f.input} value={t.cap.applies}
                        onChange={(e) => setTerm(ti, { cap: { ...t.cap!, applies: e.target.value as "total" | "bonus" } })}>
                        <option value="total">level + bonus</option>
                        <option value="bonus">the bonus</option>
                      </select>
                    </label>
                  </>
                )}
                {g.terms.length > 1 && (
                  <button style={f.remove} onClick={() => setGroup(gi, { terms: g.terms.filter((_, j) => j !== ti) })}>✕</button>
                )}
              </div>
            ))}
            <button style={f.add} onClick={() => setGroup(gi, { terms: [...g.terms, newTerm()] })}>+ Term</button>
            <p style={{ ...f.hint, color: "#B08D57" }}>{describeBonusGroup(g)}</p>
            <Preview group={g} />
          </div>
        );
      })}
      <button style={f.add} onClick={() => onChange([...value, { pick: "highest", condition: null, stack: null, terms: [newTerm()] }])}>
        + Bonus group
      </button>
    </>
  );
}

/** A sample subject for a target token: a skill by name, a skill of that
 *  category, a jutsu of that element, or something carrying that tag. */
function sampleSubject(token: string, rank: number): BonusSubject {
  const t = token.trim();
  if (t.startsWith(TARGET_CATEGORY)) return { name: describeTarget(t), kind: "skill", rank, category: t.slice(TARGET_CATEGORY.length) };
  if (t.startsWith(TARGET_TAG)) {
    const tag = t.slice(TARGET_TAG.length);
    return tag.startsWith("elem:")
      ? { name: describeTarget(t), kind: "jutsu", rank, element: tag.slice(5), tags: [tag] }
      : { name: describeTarget(t), kind: "skill", rank, tags: [tag] };
  }
  return { name: t, kind: "skill", rank };
}

/** Try the group on sample ranks for every skill / target it mentions. */
function Preview({ group }: { group: StuntBonusGroup }) {
  const skills = [...new Set(group.terms.flatMap((t) => [...t.targets, t.source ?? "", t.cap?.skill ?? ""]).filter(Boolean))];
  const [ranks, setRanks] = useState<Record<string, number>>({});
  if (skills.length === 0) return null;
  const rankOf = (n: string) => ranks[n] ?? 30;
  const effects = [{ name: "this", effect: { bonuses: [{ ...group, condition: null }] } }];
  return (
    <div style={{ ...f.row, alignItems: "center" }}>
      <span style={f.hint}>Try it:</span>
      {skills.map((n) => {
        const b = stuntBonusesFor(sampleSubject(n, rankOf(n)), effects, rankOf).reduce((a, x) => a + x.value, 0);
        return (
          <label key={n} style={{ ...f.check, fontSize: "11px", color: "#8C8A7E" }} title={n}>
            {describeTarget(n)}
            <input style={{ ...f.input, width: "52px", padding: "2px 4px" }} type="number" value={rankOf(n)}
              onChange={(e) => setRanks({ ...ranks, [n]: Number(e.target.value) || 0 })} />
            {group.terms.some((t) => t.targets.includes(n)) && (
              <span style={{ color: b ? "#B08D57" : "#7A786E", fontFamily: "'IBM Plex Mono', monospace" }}>
                → {rankOf(n) + b}
              </span>
            )}
          </label>
        );
      })}
    </div>
  );
}
