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
// Combat adds the result to rolls of the target skill (not to its AB):
// StuntBonusCalc in Models/Stunts.cs, applied in CombatController.
// A preview row shows the result for sample ranks.
// ---------------------------------------------------------------------------

import { useState } from "react";
import { f } from "./PrerequisitesEditor";
import {
  describeBonusGroup, stuntBonusesFor,
  type StuntBonusGroup, type StuntBonusTerm,
} from "../lib/stunts";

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
                <label style={{ ...f.field, flex: "0 0 60px" }}>Sign
                  <select style={f.input} value={t.negative ? "-" : "+"} onChange={(e) => setTerm(ti, { negative: e.target.value === "-" })}>
                    <option value="+">+</option>
                    <option value="-">−</option>
                  </select>
                </label>
                <label style={{ ...f.field, flex: "0 0 70px" }}>N
                  <input style={f.input} type="number" step="any" value={t.k}
                    onChange={(e) => setTerm(ti, { k: Number(e.target.value) || 0 })} />
                </label>
                <label style={{ ...f.field, flex: "0 0 110px" }}>×
                  <select style={f.input} value={t.basis} onChange={(e) => setTerm(ti, { basis: e.target.value as StuntBonusTerm["basis"] })}>
                    <option value="flat">flat (N)</option>
                    <option value="level">skill level</option>
                    <option value="ab">skill AB</option>
                  </select>
                </label>
                {t.basis !== "flat" && (
                  <label style={f.field}>of skill
                    <input style={f.input} list="bonus-skill-names" value={t.source ?? ""} placeholder="the target itself"
                      onChange={(e) => setTerm(ti, { source: e.target.value || null })} />
                  </label>
                )}
                <label style={{ ...f.field, flex: "0 0 90px" }}>Round
                  <select style={f.input} value={t.round} onChange={(e) => setTerm(ti, { round: e.target.value as StuntBonusTerm["round"] })}>
                    <option value="down">down</option>
                    <option value="up">up</option>
                    <option value="nearest">nearest</option>
                  </select>
                </label>
                <TargetsInput value={t.targets} onChange={(targets) => setTerm(ti, { targets })} />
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

/** Target skill chips with a datalist input (Enter or pick to add). */
function TargetsInput({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const add = (v: string) => { if (v && !value.includes(v)) onChange([...value, v]); };
  return (
    <div style={{ ...f.field, flex: 3 }}>
      to skill(s)
      <div style={f.chips}>
        {value.map((n) => (
          <span key={n} style={f.chip}>{n}
            <button style={f.chipX} onClick={() => onChange(value.filter((x) => x !== n))}>✕</button>
          </span>
        ))}
        <input style={{ ...f.input, width: "150px" }} list="bonus-skill-names" placeholder="+ skill (Enter)"
          onKeyDown={(e) => {
            const el = e.target as HTMLInputElement;
            if (e.key === "Enter" && el.value.trim()) { add(el.value.trim()); el.value = ""; }
          }} />
      </div>
    </div>
  );
}

/** Try the group on sample ranks for every skill it mentions. */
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
        const b = stuntBonusesFor(n, effects, rankOf).reduce((a, x) => a + x.value, 0);
        return (
          <label key={n} style={{ ...f.check, fontSize: "11px", color: "#8C8A7E" }}>
            {n}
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
