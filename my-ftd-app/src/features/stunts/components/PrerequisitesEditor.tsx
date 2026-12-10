// ---------------------------------------------------------------------------
// PrerequisitesEditor.tsx
// Edits a requirements block (StuntPrerequisites in features/stunts/lib/stunts.ts) — used by
// the stunt, skill and jutsu creators, since all three carry the same shape
// (rules: Stunts; owner's call, Dec 2026: custom skills and jutsu can
// require stunts, e.g. Vampiric Dew needs the Wakahisa bloodline, Kamui's
// actions need Kamui).
//
//   Skills — minimum ranks (one skill, or "any one of" several; free text
//            allowed so a skill can be named before it exists)
//   Jutsu  — a specific jutsu at a minimum level, or N jutsu of an element
//            ("Any" = one element of your choice)
//   Stunts and bloodlines — picker
//   Other  — free text the app can't check
//
// Controlled: the parent keeps the value and sends it as `prerequisites`.
// The server normalises it (Data/PrerequisiteValidator.cs). On sheets,
// unmet requirements warn; they never block.
// ---------------------------------------------------------------------------

import { useEffect, useMemo, useState } from "react";
import { useSkills } from "../../skills/lib/useSkills";
import { MAX_SKILL_LEVEL } from "../../jutsu/lib/jutsuCalc";
import {
  JUTSU_ELEMENTS, clampLevel, isBloodline, useStunts,
  type JutsuRequirement, type SkillRequirement, type StuntPrerequisites,
} from "../lib/stunts";

interface Props {
  apiBaseUrl?: string;
  value: StuntPrerequisites;
  onChange: (v: StuntPrerequisites) => void;
  /** Leave this stunt out of the picker (a stunt can't require itself). */
  excludeStuntId?: number;
  /** Leave this jutsu out of the picker (a jutsu requiring itself). */
  excludeJutsuId?: number;
}

interface JutsuOption { id: number; name: string; element: string; }

const namesOf = (r: SkillRequirement) =>
  r.anyOf && r.anyOf.length > 1 ? r.anyOf : r.skill.trim() ? [r.skill] : [];

const fromNames = (names: string[], minRank: number): SkillRequirement =>
  names.length > 1
    ? { skill: `one of ${names.join(", ")}`, minRank, anyOf: names }
    : { skill: names[0] ?? "", minRank, anyOf: null };

/** Drops rows the server would refuse (no skill, no jutsu / element). */
export function cleanPrerequisites(p: StuntPrerequisites): StuntPrerequisites {
  return {
    skills: p.skills.filter((r) => namesOf(r).length > 0),
    jutsu: p.jutsu.filter((r) => r.jutsuId != null || r.element),
    stunts: p.stunts,
    other: p.other?.trim() || null,
  };
}

export default function PrerequisitesEditor({ apiBaseUrl = "/api", value, onChange, excludeStuntId, excludeJutsuId }: Props) {
  const { skills } = useSkills(apiBaseUrl);
  const { stunts: registry } = useStunts(apiBaseUrl);
  const [jutsuAll, setJutsu] = useState<JutsuOption[]>([]);
  useEffect(() => {
    fetch(`${apiBaseUrl}/jutsu`).then((r) => (r.ok ? r.json() : [])).then(setJutsu).catch(() => {});
  }, [apiBaseUrl]);
  const jutsu = jutsuAll.filter((j) => j.id !== excludeJutsuId);

  const skillNames = useMemo(() => skills.map((x) => x.name), [skills]);
  const stuntName = (id: number) => registry.find((x) => x.id === id)?.name;
  const set = (patch: Partial<StuntPrerequisites>) => onChange({ ...value, ...patch });
  const setSkill = (i: number, r: SkillRequirement) => set({ skills: value.skills.map((x, j) => (j === i ? r : x)) });
  const setJutsuReq = (i: number, patch: Partial<JutsuRequirement>) =>
    set({ jutsu: value.jutsu.map((x, j) => (j === i ? { ...x, ...patch } : x)) });

  const pickable = registry.filter((x) => x.id !== excludeStuntId);
  const bloodlines = pickable.filter(isBloodline);
  const others = pickable.filter((x) => !isBloodline(x));
  const listId = "prereq-skill-names";

  return (
    <>
      <p style={f.label}>Skills</p>
      <datalist id={listId}>{skillNames.map((n) => <option key={n} value={n} />)}</datalist>
      {value.skills.map((r, i) => {
        const names = namesOf(r);
        const addName = (v: string) => { if (v && !names.includes(v)) setSkill(i, fromNames([...names, v], r.minRank)); };
        return (
          <div key={i} style={f.row}>
            <div style={{ ...f.field, flex: 3 }}>
              <div style={f.chips}>
                {names.map((n) => (
                  <span key={n} style={f.chip}>
                    {n}{!skillNames.includes(n) && <span style={f.chipWarn} title="Not in the skill registry">?</span>}
                    <button style={f.chipX} onClick={() => setSkill(i, fromNames(names.filter((m) => m !== n), r.minRank))}>✕</button>
                  </span>
                ))}
                <input style={{ ...f.input, width: "170px" }} list={listId}
                  placeholder={names.length ? "+ or another skill" : "skill"}
                  onKeyDown={(e) => {
                    const el = e.target as HTMLInputElement;
                    if (e.key === "Enter" && el.value.trim()) { addName(el.value.trim()); el.value = ""; }
                  }}
                  onChange={(e) => { if (skillNames.includes(e.target.value)) { addName(e.target.value); e.target.value = ""; } }} />
              </div>
              {names.length > 1 && <span style={f.hint}>Met by any one of these.</span>}
            </div>
            <label style={{ ...f.field, flex: "0 0 90px" }}>Min rank
              <input style={f.input} type="number" min={0} max={MAX_SKILL_LEVEL} value={r.minRank}
                onChange={(e) => setSkill(i, { ...r, minRank: clampLevel(Number(e.target.value)) })} />
            </label>
            <button style={f.remove} onClick={() => set({ skills: value.skills.filter((_, j) => j !== i) })}>Remove</button>
          </div>
        );
      })}
      <button style={f.add} onClick={() => set({ skills: [...value.skills, { skill: "", minRank: 20, anyOf: null }] })}>
        + Skill requirement
      </button>

      <p style={f.label}>Jutsu</p>
      {value.jutsu.map((r, i) => {
        const mode = r.jutsuId != null ? "jutsu" : "element";
        return (
          <div key={i} style={f.row}>
            <label style={f.field}>Kind
              <select style={f.input} value={mode} onChange={(e) => e.target.value === "jutsu"
                ? setJutsuReq(i, { jutsuId: jutsu[0]?.id ?? null, name: jutsu[0]?.name ?? null, element: null, count: null })
                : setJutsuReq(i, { jutsuId: null, name: null, element: "Any", count: 1 })}>
                <option value="jutsu">A specific jutsu</option>
                <option value="element">Jutsu of an element</option>
              </select>
            </label>
            {mode === "jutsu" ? (
              <label style={{ ...f.field, flex: 3 }}>Jutsu
                <select style={f.input} value={r.jutsuId ?? ""}
                  onChange={(e) => {
                    const j = jutsu.find((x) => x.id === Number(e.target.value));
                    setJutsuReq(i, { jutsuId: j?.id ?? null, name: j?.name ?? null, element: j?.element ?? null });
                  }}>
                  {r.jutsuId != null && !jutsu.some((j) => j.id === r.jutsuId) && (
                    <option value={r.jutsuId}>{r.name ?? `Jutsu #${r.jutsuId}`} (missing)</option>
                  )}
                  {jutsu.map((j) => <option key={j.id} value={j.id}>{j.name} ({j.element})</option>)}
                </select>
              </label>
            ) : (
              <>
                <label style={{ ...f.field, flex: "0 0 80px" }}>How many
                  <input style={f.input} type="number" min={1} value={r.count ?? 1}
                    onChange={(e) => setJutsuReq(i, { count: Math.max(1, parseInt(e.target.value) || 1) })} />
                </label>
                <label style={f.field}>Element
                  <select style={f.input} value={r.element ?? "Any"} onChange={(e) => setJutsuReq(i, { element: e.target.value })}>
                    <option value="Any">Any one element (your choice)</option>
                    {JUTSU_ELEMENTS.map((el) => <option key={el} value={el}>{el === "None" ? "Non-elemental" : el}</option>)}
                  </select>
                </label>
              </>
            )}
            <label style={{ ...f.field, flex: "0 0 90px" }}>Min level
              <input style={f.input} type="number" min={0} max={MAX_SKILL_LEVEL} value={r.minLevel ?? 0}
                onChange={(e) => setJutsuReq(i, { minLevel: clampLevel(Number(e.target.value)) || null })} />
            </label>
            <button style={f.remove} onClick={() => set({ jutsu: value.jutsu.filter((_, j) => j !== i) })}>Remove</button>
          </div>
        );
      })}
      <button style={f.add}
        onClick={() => set({ jutsu: [...value.jutsu, { jutsuId: jutsu[0]?.id ?? null, name: jutsu[0]?.name ?? null, minLevel: null }] })}>
        + Jutsu requirement
      </button>

      <p style={f.label}>Stunts and bloodlines</p>
      <div style={f.chips}>
        {value.stunts.map((r) => (
          <span key={r.stuntId} style={f.chip}>
            {stuntName(r.stuntId) ?? r.name ?? `Stunt #${r.stuntId}`}
            <button style={f.chipX} onClick={() => set({ stunts: value.stunts.filter((x) => x.stuntId !== r.stuntId) })}>✕</button>
          </span>
        ))}
        <select style={{ ...f.input, width: "auto" }} value=""
          onChange={(e) => {
            const id = Number(e.target.value);
            if (id && !value.stunts.some((x) => x.stuntId === id))
              set({ stunts: [...value.stunts, { stuntId: id, name: stuntName(id) ?? null }] });
          }}>
          <option value="">+ add stunt / bloodline</option>
          <optgroup label="Bloodlines">
            {bloodlines.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </optgroup>
          <optgroup label="Stunts">
            {others.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </optgroup>
        </select>
      </div>

      <label style={f.field}>Other (not checked by the app)
        <textarea style={{ ...f.input, minHeight: "48px" }} value={value.other ?? ""}
          onChange={(e) => set({ other: e.target.value })}
          placeholder="e.g. Someone to teach you; 3–6 months of study" />
      </label>
    </>
  );
}

const cond = "'Barlow Condensed', sans-serif";
const mono = "'IBM Plex Mono', monospace";

/** Form styles shared by the requirements and stunt bonus editors. */
export const f: Record<string, React.CSSProperties> = {
  row: { display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "flex-end" },
  field: { display: "flex", flexDirection: "column", gap: "3px", fontSize: "11px", color: "#8C8A7E", flex: 1, minWidth: "120px" },
  label: { fontSize: "11px", color: "#8C8A7E", margin: "0.4rem 0 0", textTransform: "uppercase", letterSpacing: "0.06em" },
  input: {
    background: "#15151A", border: "1px solid #3A3A40", borderRadius: "3px", color: "#E8E3D3",
    fontSize: "13px", padding: "5px 7px", fontFamily: "'IBM Plex Sans', sans-serif",
  },
  check: { display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "12px", color: "#E8E3D3" },
  chips: { display: "flex", flexWrap: "wrap", gap: "4px", alignItems: "center" },
  chip: {
    display: "inline-flex", alignItems: "center", gap: "4px", background: "#2A2418", border: "1px solid #B08D57",
    borderRadius: "10px", fontSize: "12px", color: "#E8E3D3", padding: "2px 8px",
  },
  chipWarn: { color: "#D9A441", fontFamily: mono, fontSize: "11px" },
  chipX: { background: "transparent", border: "none", color: "#8C8A7E", cursor: "pointer", fontSize: "10px", padding: 0 },
  add: {
    alignSelf: "flex-start", background: "transparent", border: "1px solid #B08D57", borderRadius: "3px", color: "#B08D57",
    fontFamily: cond, fontSize: "13px", padding: "3px 10px", cursor: "pointer",
  },
  remove: {
    background: "transparent", border: "1px solid #3A3A40", borderRadius: "3px",
    color: "#8C8A7E", cursor: "pointer", fontSize: "11px", padding: "4px 8px",
  },
  sub: {
    display: "flex", flexDirection: "column", gap: "0.45rem", padding: "0.6rem",
    background: "#15151A", border: "1px solid #2A2A30", borderRadius: "4px",
  },
  hint: { fontSize: "11px", color: "#7A786E", margin: 0 },
};
