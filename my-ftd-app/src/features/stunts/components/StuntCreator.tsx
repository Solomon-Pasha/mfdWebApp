// ---------------------------------------------------------------------------
// StuntCreator.tsx
// Create / edit a stunt (rules: Stunts; Buff Stacking → combination
// stunts). Bloodlines are stunts with the stunt:Bloodline tag.
//
// Sections:
//   Identity     — name, category, XP cost, summary, tags (shared/tags.ts).
//   Requirements — minimum skill ranks (one skill, or "any one of" several;
//                  free text allowed so bloodline skills like Vampiric Dew
//                  can be named before they exist), jutsu (a specific
//                  jutsu at a minimum level, or N jutsu of an element —
//                  "Any" = one element of your choice), other stunts and
//                  bloodlines (picker), and free text the app can't check.
//   Effect       — rules text, plus what the app can read: a combination
//                  (2–3 abilities; XP is fixed at 100 / 200 and three-way
//                  combinations warn about missing pair stunts), skills
//                  the stunt unlocks (Sealsmith → Sealing), and passive
//                  bonuses (StuntBonusEditor: highest / lowest of
//                  ±N × level | AB to skills, capped), added to rolls in
//                  combat. Stunt actions (Kamui's Space Stretch…) are
//                  jutsu that require the stunt — listed under "Actions".
// Requirements use the shared PrerequisitesEditor (also on skills, jutsu).
// The server re-checks everything (Controllers/StuntsController.cs); its
// 409 refusals show amber, other errors red.
// ---------------------------------------------------------------------------

import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import TagSelector from "../../../shared/TagSelector";
import PrerequisitesEditor, { cleanPrerequisites } from "./PrerequisitesEditor";
import StuntBonusEditor from "./StuntBonusEditor";
import { STUNT_TAGS } from "../../../shared/tags";
import { useSkills } from "../../skills/lib/useSkills";
import type { BuffDef } from "../../combat/lib/types";
import {
  EMPTY_PREREQUISITES, JUTSU_ELEMENTS, STUNT_CATEGORIES, STUNT_TAG, combinationCost,
  missingComboPairs, normaliseStunt, parsePrerequisites, useStunts,
  type CombinationPart, type Stunt, type StuntBonusGroup, type StuntPrerequisites,
} from "../lib/stunts";

interface StuntCreatorProps {
  apiBaseUrl?: string;
  stuntId?: number;
  onSaved?: () => void;
}

interface JutsuOption { id: number; name: string; element: string; tagsJson?: string; prerequisitesJson?: string | null; }

export default function StuntCreator({ apiBaseUrl = "/api", stuntId, onSaved }: StuntCreatorProps) {
  const isEdit = stuntId !== undefined;
  const { skills } = useSkills(apiBaseUrl);
  const { stunts: registry } = useStunts(apiBaseUrl);
  const [jutsu, setJutsu] = useState<JutsuOption[]>([]);

  const [name, setName] = useState("");
  const [category, setCategory] = useState<string>("General");
  const [xpCost, setXpCost] = useState(0);
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [isCanonical, setIsCanonical] = useState(false);
  const [prereqs, setPrereqs] = useState<StuntPrerequisites>(EMPTY_PREREQUISITES);
  const [effectText, setEffectText] = useState("");
  const [notes, setNotes] = useState("");
  const [combines, setCombines] = useState<CombinationPart[] | null>(null);
  const [unlocks, setUnlocks] = useState<string[]>([]);
  const [bonuses, setBonuses] = useState<StuntBonusGroup[]>([]);
  /** Legacy BuffDef bonuses: kept as saved, no longer edited. */
  const [buffs, setBuffs] = useState<BuffDef[]>([]);

  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: "warn" | "error" | "ok" } | null>(null);

  const skillNames = useMemo(() => skills.map((s) => s.name), [skills]);

  useEffect(() => {
    fetch(`${apiBaseUrl}/jutsu`).then((r) => (r.ok ? r.json() : [])).then(setJutsu).catch(() => {});
  }, [apiBaseUrl]);

  useEffect(() => {
    if (!isEdit) return;
    let cancelled = false;
    fetch(`${apiBaseUrl}/stunts/${stuntId}`)
      .then(async (r) => {
        if (!r.ok) throw new Error((await r.json().catch(() => null))?.message ?? `Server responded with ${r.status}`);
        return normaliseStunt(await r.json());
      })
      .then((s: Stunt) => {
        if (cancelled) return;
        setName(s.name);
        setCategory(s.category);
        setXpCost(s.xpCost);
        setDescription(s.description ?? "");
        setTags(s.tags);
        setIsCanonical(s.isCanonical);
        setPrereqs(s.prerequisites);
        setEffectText(s.effectText ?? "");
        setNotes(s.notes ?? "");
        setCombines(s.effect.combines && s.effect.combines.length ? s.effect.combines : null);
        setUnlocks(s.effect.unlocksSkills ?? []);
        setBuffs(s.effect.buffs ?? []);
        setBonuses(s.effect.bonuses ?? []);
      })
      .catch((e) => !cancelled && setNotice({ text: e instanceof Error ? e.message : "Failed to load stunt.", tone: "error" }))
      .finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; };
  }, [apiBaseUrl, stuntId, isEdit]);

  // Combination stunts have a fixed cost (Buff Stacking 6).
  const comboCost = combines ? combinationCost(combines.length) : null;
  useEffect(() => { if (comboCost !== null) setXpCost(comboCost); }, [comboCost]);
  const missingPairs = combines ? missingComboPairs(combines, registry) : [];

  // Reverse links: who requires this stunt.
  const requiredBy = isEdit ? registry.filter((s) => s.prerequisites.stunts.some((r) => r.stuntId === stuntId)) : [];
  // Stunt actions: jutsu that require this stunt (Kamui → Space Stretch…)
  const actions = isEdit
    ? jutsu.filter((j) => parsePrerequisites(j.prerequisitesJson).stunts.some((r) => r.stuntId === stuntId))
    : [];

  async function save() {
    setNotice(null);
    if (!name.trim()) { setNotice({ text: "Give the stunt a name.", tone: "error" }); return; }
    setSaving(true);
    const finalTags = combines && !tags.includes(STUNT_TAG.combination) ? [...tags, STUNT_TAG.combination] : tags;
    const body = {
      name: name.trim(),
      category,
      xpCost,
      description,
      tags: finalTags,
      prerequisites: cleanPrerequisites(prereqs),
      effect: {
        buffs: buffs.length ? buffs : null,
        combines: combines ?? null,
        unlocksSkills: unlocks,
        bonuses: bonuses
          .map((g) => ({ ...g, terms: g.terms.filter((t) => t.targets.length > 0) }))
          .filter((g) => g.terms.length > 0),
      },
      effectText,
      notes,
    };
    try {
      const r = await fetch(isEdit ? `${apiBaseUrl}/stunts/${stuntId}` : `${apiBaseUrl}/stunts`, {
        method: isEdit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) {
        const b = await r.json().catch(() => null);
        setNotice({ text: b?.message ?? `Server responded with ${r.status}`, tone: r.status === 409 ? "warn" : "error" });
        return;
      }
      onSaved?.();
      setNotice({ text: "Saved.", tone: "ok" });
    } catch (e) {
      setNotice({ text: e instanceof Error ? e.message : "Failed to save.", tone: "error" });
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p style={s.muted}>Loading stunt…</p>;


  return (
    <div style={s.page}>
      <header style={s.header}>
        <div>
          <Link to="/characters?tab=stunts" style={s.back}>← Stunts</Link>
          <p style={s.eyebrow}>{isEdit ? "Edit stunt" : "New stunt"}</p>
          <h2 style={s.title}>{name || "Untitled stunt"}</h2>
        </div>
        {isCanonical && <span style={s.canonical}>canonical — can be edited, not renamed or deleted</span>}
      </header>

      <section style={s.card}>
        <h3 style={s.cardTitle}>Identity</h3>
        <div style={s.row}>
          <label style={{ ...s.field, flex: 3 }}>Name
            <input style={s.input} value={name} disabled={isCanonical} onChange={(e) => setName(e.target.value)} />
          </label>
          <label style={s.field}>Category
            <select style={s.input} value={category} onChange={(e) => setCategory(e.target.value)}>
              {STUNT_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label style={{ ...s.field, flex: "0 0 110px" }}>XP cost
            <input style={s.input} type="number" min={0} value={xpCost} disabled={comboCost !== null}
              onChange={(e) => setXpCost(Math.max(0, parseInt(e.target.value) || 0))} />
          </label>
        </div>
        {comboCost !== null && <p style={s.hint}>Combination stunts cost {comboCost} XP (Buff Stacking 6).</p>}
        {tags.includes(STUNT_TAG.bloodline) && xpCost > 0 && (
          <p style={s.warnText}>Bloodlines are innate; the known ones cost 0 XP.</p>
        )}
        <label style={s.field}>Summary
          <input style={s.input} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <TagSelector available={STUNT_TAGS} selected={tags} onChange={setTags} label="Kind" />
      </section>

      <section style={s.card}>
        <h3 style={s.cardTitle}>Requirements</h3>

        <PrerequisitesEditor apiBaseUrl={apiBaseUrl} value={prereqs} onChange={setPrereqs} excludeStuntId={stuntId} />
      </section>

      <section style={s.card}>
        <h3 style={s.cardTitle}>Effect</h3>
        <label style={s.field}>Rules text
          <textarea style={{ ...s.input, minHeight: "90px" }} value={effectText} onChange={(e) => setEffectText(e.target.value)} />
        </label>

        <p style={s.label}>Combination (Buff Stacking)</p>
        {combines === null ? (
          <button style={s.add} onClick={() => setCombines([{ kind: "other", label: "" }, { kind: "other", label: "" }])}>
            + Make this a combination stunt
          </button>
        ) : (
          <>
            {combines.map((p, i) => {
              const set = (patch: Partial<CombinationPart>) => setCombines(combines.map((x, j) => (j === i ? { ...x, ...patch } : x)));
              return (
                <div key={i} style={s.row}>
                  <label style={s.field}>Ability {i + 1}
                    <select style={s.input} value={p.kind} onChange={(e) => {
                      const kind = e.target.value as CombinationPart["kind"];
                      if (kind === "jutsu") { const j = jutsu[0]; set({ kind, jutsuId: j?.id ?? null, element: j?.element ?? null, label: j?.name ?? "" }); }
                      else if (kind === "element") set({ kind, jutsuId: null, element: "Fire", label: "Fire-element ninjutsu" });
                      else set({ kind, jutsuId: null, element: null });
                    }}>
                      <option value="jutsu">A specific jutsu</option>
                      <option value="element">Any jutsu of an element</option>
                      <option value="other">Other (seal, style, bloodline…)</option>
                    </select>
                  </label>
                  {p.kind === "jutsu" && (
                    <label style={{ ...s.field, flex: 2 }}>Jutsu
                      <select style={s.input} value={p.jutsuId ?? ""} onChange={(e) => {
                        const j = jutsu.find((x) => x.id === Number(e.target.value));
                        set({ jutsuId: j?.id ?? null, element: j?.element ?? null, label: j?.name ?? "" });
                      }}>
                        {jutsu.map((j) => <option key={j.id} value={j.id}>{j.name} ({j.element})</option>)}
                      </select>
                    </label>
                  )}
                  {p.kind === "element" && (
                    <label style={{ ...s.field, flex: 2 }}>Element
                      <select style={s.input} value={p.element ?? "Fire"}
                        onChange={(e) => set({ element: e.target.value, label: `${e.target.value}-element ninjutsu` })}>
                        {JUTSU_ELEMENTS.filter((el) => el !== "None").map((el) => <option key={el} value={el}>{el}</option>)}
                      </select>
                    </label>
                  )}
                  {p.kind === "other" && (
                    <label style={{ ...s.field, flex: 2 }}>Name
                      <input style={s.input} value={p.label} onChange={(e) => set({ label: e.target.value })} placeholder="e.g. Rocket Boots" />
                    </label>
                  )}
                  {combines.length > 2 && (
                    <button style={s.remove} onClick={() => setCombines(combines.filter((_, j) => j !== i))}>Remove</button>
                  )}
                </div>
              );
            })}
            <div style={s.row}>
              {combines.length < 3 && (
                <button style={s.add} onClick={() => setCombines([...combines, { kind: "other", label: "" }])}>+ Third ability</button>
              )}
              <button style={s.remove} onClick={() => setCombines(null)}>Not a combination</button>
            </div>
            <p style={s.hint}>
              The buffs must combine narratively. All jutsu of one element are interchangeable; non-elemental techniques
              are not. A roll can't use two jutsu of the same element.
            </p>
            {missingPairs.length > 0 && (
              <p style={s.warnText}>
                A three-way combination needs a two-way stunt for every pair. No stunt covers: {missingPairs.join("; ")}.
                Add those as stunt requirements.
              </p>
            )}
          </>
        )}

        <p style={s.label}>Unlocks skills</p>
        <datalist id="stunt-skill-names">{skillNames.map((n) => <option key={n} value={n} />)}</datalist>
        <div style={s.chips}>
          {unlocks.map((n) => (
            <span key={n} style={s.chip}>{n}
              <button style={s.chipX} onClick={() => setUnlocks(unlocks.filter((x) => x !== n))}>✕</button>
            </span>
          ))}
          <input style={{ ...s.input, width: "190px" }} list="stunt-skill-names" placeholder="+ skill (Enter)"
            onKeyDown={(e) => {
              const v = (e.target as HTMLInputElement).value.trim();
              if (e.key === "Enter" && v && !unlocks.includes(v)) { setUnlocks([...unlocks, v]); (e.target as HTMLInputElement).value = ""; }
            }} />
        </div>

        <p style={s.label}>Passive bonuses (added to rolls of the target skill in combat; AB unchanged)</p>
        <StuntBonusEditor value={bonuses} onChange={setBonuses} skillNames={skillNames} />
        {buffs.length > 0 && (
          <p style={s.hint}>
            Also has {buffs.length} older jutsu-style bonus{buffs.length > 1 ? "es" : ""} (kept as saved, not applied) —
            re-enter {buffs.length > 1 ? "them" : "it"} above, then{" "}
            <button style={s.remove} onClick={() => setBuffs([])}>drop the old</button>
          </p>
        )}

        <label style={s.field}>Notes
          <textarea style={{ ...s.input, minHeight: "48px" }} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
      </section>

      {actions.length > 0 && (
        <section style={s.card}>
          <h3 style={s.cardTitle}>Actions (jutsu requiring this stunt)</h3>
          <div style={s.chips}>
            {actions.map((j) => <Link key={j.id} to={`/jutsu/${j.id}`} style={s.linkChip}>{j.name}</Link>)}
          </div>
          <p style={s.hint}>Stunt actions are jutsu: add them to a sheet from the Jutsu list. They cost no XP.</p>
        </section>
      )}

      {requiredBy.length > 0 && (
        <section style={s.card}>
          <h3 style={s.cardTitle}>Required by</h3>
          <div style={s.chips}>
            {requiredBy.map((x) => <Link key={x.id} to={`/stunts/${x.id}`} style={s.linkChip}>{x.name}</Link>)}
          </div>
        </section>
      )}

      <div style={s.row}>
        <button style={{ ...s.save, opacity: saving ? 0.6 : 1 }} disabled={saving} onClick={save}>
          {saving ? "Saving…" : isEdit ? "Save stunt" : "Create stunt"}
        </button>
        {notice && (
          <span style={notice.tone === "warn" ? s.warnText : notice.tone === "error" ? s.errText : s.okText}>{notice.text}</span>
        )}
      </div>
    </div>
  );
}

const cond = "'Barlow Condensed', sans-serif";
const mono = "'IBM Plex Mono', monospace";

const s: Record<string, React.CSSProperties> = {
  page: { maxWidth: "860px", margin: "0 auto", display: "flex", flexDirection: "column", gap: "1rem" },
  header: {
    display: "flex", justifyContent: "space-between", alignItems: "flex-end",
    borderBottom: "2px solid #B08D57", paddingBottom: "0.75rem",
  },
  back: { color: "#8C8A7E", fontSize: "12px", textDecoration: "none", fontFamily: cond },
  eyebrow: { fontFamily: cond, fontSize: "13px", letterSpacing: "0.08em", textTransform: "uppercase", color: "#B08D57", margin: "0.4rem 0 0.2rem" },
  title: { fontFamily: cond, fontSize: "28px", margin: 0, color: "#E8E3D3" },
  canonical: { fontFamily: mono, fontSize: "11px", color: "#B08D57", border: "1px solid #5A4A2A", borderRadius: "3px", padding: "2px 6px" },
  card: {
    display: "flex", flexDirection: "column", gap: "0.6rem", padding: "1rem",
    background: "#1C1C22", border: "1px solid #2A2A30", borderRadius: "4px",
  },
  cardTitle: { fontFamily: cond, fontSize: "17px", color: "#B08D57", margin: 0, letterSpacing: "0.03em" },
  sub: {
    display: "flex", flexDirection: "column", gap: "0.45rem", padding: "0.6rem",
    background: "#15151A", border: "1px solid #2A2A30", borderRadius: "4px",
  },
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
  linkChip: {
    background: "#15151A", border: "1px solid #3A3A40", borderRadius: "10px", fontSize: "12px",
    color: "#E8E3D3", padding: "2px 8px", textDecoration: "none",
  },
  add: {
    alignSelf: "flex-start", background: "transparent", border: "1px solid #B08D57", borderRadius: "3px", color: "#B08D57",
    fontFamily: cond, fontSize: "13px", padding: "3px 10px", cursor: "pointer",
  },
  remove: {
    background: "transparent", border: "1px solid #3A3A40", borderRadius: "3px",
    color: "#8C8A7E", cursor: "pointer", fontSize: "11px", padding: "4px 8px",
  },
  save: {
    background: "#B08D57", color: "#15151A", border: "none", borderRadius: "4px",
    padding: "0.6rem 1.25rem", fontFamily: cond, fontSize: "15px", cursor: "pointer",
  },
  hint: { fontSize: "11px", color: "#7A786E", margin: 0 },
  muted: { color: "#8C8A7E", fontSize: "14px" },
  warnText: { color: "#D9A441", fontSize: "12px", margin: 0 },
  errText: { color: "#D4564E", fontSize: "12px" },
  okText: { color: "#5CA88A", fontSize: "12px" },
};
