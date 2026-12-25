// ---------------------------------------------------------------------------
// features/combat/panels/InvokePicker.tsx
// Lets one side of a roll invoke aspects (rules: Fate Points — What You Can
// Do With Them; Using Aspects in Combat). Used by AttackDialog for both the
// attacker and the defender.
//
// What can be invoked (aspects "known to you"):
//   • the roller's own sheet aspects — 1 FP each, once per combat
//   • aspects on the roller, the opponent, either unit's zone, the scene
//   • consequences on either unit
// Each pick adds +AB of the unmodified rank being rolled. Board aspects use
// a free tag the roller holds before costing 1 FP. One invoke per aspect
// per roll, or up to its Multi-Taggable count (click cycles 0 … max).
// Power-up aspects from jutsu only show on the rolls they help, and using
// a 4×+ one its maximum times on one roll costs 1 stress. This is a preview — the server (CombatController.PlanInvokes)
// re-checks every pick, pays for it and refuses with 409 if it can't.
// ---------------------------------------------------------------------------

import { ab, describeSkills, matchesSkill } from "../lib/abilities";
import type { AbilityProfile, CombatAspect, CombatEntity, CombatZone } from "../lib/types";

/** Mirrors InvokeRef in CombatDtos.cs — set exactly one field. */
export interface InvokeRef {
  aspectId?: string;
  sheetAspect?: string;
}

export interface InvokeOption {
  key: string;
  ref: InvokeRef;
  text: string;
  /** Where the aspect lives, for the label ("Sheet", "Scene", "On Kiri"…). */
  source: string;
  /** Free tags the roller holds on it (sheet aspects never have any). */
  freeTags: number;
  /** Times it may be invoked on one roll (Multi-Taggable). */
  maxPerRoll: number;
  /** Max uses on one roll cost 1 stress (4× Multi-Taggable). */
  stressAtMax: boolean;
  /** Rolls it helps, for the tooltip. */
  only: string | null;
}

/** How many times each option is picked (key → count). */
export type InvokePicks = Map<string, number>;

/** Everything `roller` could invoke on a roll against `opponent`. */
export function invokeOptions(
  roller: CombatEntity,
  opponent: CombatEntity,
  sceneAspects: CombatAspect[],
  zones: (CombatZone | null | undefined)[],
  rolled: AbilityProfile | null = null,
): InvokeOption[] {
  const out: InvokeOption[] = [];
  const seen = new Set<string>();
  const addAspect = (a: { id: string; text: string; tags: Record<string, number> } & Partial<CombatAspect>, source: string) => {
    if (seen.has(a.id)) return;
    seen.add(a.id);
    // Power-up aspects only help the rolls they name (PlanInvokes agrees)
    if (a.tagSkills?.length && (!rolled || !matchesSkill(a.tagSkills, rolled))) return;
    out.push({
      key: a.id, ref: { aspectId: a.id }, text: a.text, source, freeTags: a.tags[roller.id] ?? 0,
      maxPerRoll: Math.max(1, a.multiTaggable ?? 1), stressAtMax: !!a.stressAtMax,
      only: a.tagSkills?.length ? describeSkills(a.tagSkills) : null,
    });
  };

  for (const text of roller.characterAspectTexts) {
    if (roller.usedCharacterAspects.includes(text)) continue;
    out.push({
      key: `sheet:${text}`, ref: { sheetAspect: text }, text, source: "Sheet", freeTags: 0,
      maxPerRoll: 1, stressAtMax: false, only: null,
    });
  }
  const units = roller.id === opponent.id ? [roller] : [roller, opponent];
  for (const u of units) {
    const who = u.id === roller.id ? "On self" : `On ${u.name}`;
    u.temporaryAspects.forEach(a => addAspect(a, who));
    u.consequences.forEach(c => addAspect(c, `${c.severity} consequence · ${u.id === roller.id ? "self" : u.name}`));
  }
  for (const z of zones) z?.zoneAspects.forEach(a => addAspect(a, `Zone ${z.label}`));
  sceneAspects.forEach(a => addAspect(a, "Scene"));

  // Free tags first — they're the ones that expire.
  return out.sort((a, b) => Number(b.freeTags > 0) - Number(a.freeTags > 0));
}

/** Cost and bonus of a set of picks, mirroring the server's order: free
 *  tags first, then 1 FP per invoke. `chosen` repeats an option per use. */
export function invokeTotals(options: InvokeOption[], picked: InvokePicks, rank: number) {
  const chosen: InvokeOption[] = [];
  let fp = 0;
  let stress = 0;
  for (const o of options) {
    const n = Math.min(picked.get(o.key) ?? 0, o.maxPerRoll);
    for (let i = 0; i < n; i++) chosen.push(o);
    fp += Math.max(0, n - o.freeTags);
    if (o.stressAtMax && o.maxPerRoll >= 4 && n === o.maxPerRoll) stress++;
  }
  return { chosen, fp, stress, bonus: chosen.length * ab(rank) };
}

/** The picker's running total. The bonus goes on the roll, so it is kept
 *  apart from the Fate Points, which are only ever spent, never gained. */
export function describeInvokes({ chosen, fp, stress, bonus }: ReturnType<typeof invokeTotals>, fatePoints: number): string {
  if (chosen.length === 0) return `${fatePoints} FP available`;
  const free = chosen.length - fp;
  return [
    `+${bonus} to the roll`,
    free > 0 ? `${free} free tag${free === 1 ? "" : "s"}` : null,
    fp > 0 ? `spends ${fp} of ${fatePoints} FP` : "no FP spent",
    stress ? `${stress} stress` : null,
  ].filter(Boolean).join(" · ");
}

/** Next count for a click: 0 → 1 → … → max → 0. */
export function cyclePick(picked: InvokePicks, o: InvokeOption): InvokePicks {
  const next = new Map(picked);
  const n = (picked.get(o.key) ?? 0) + 1;
  if (n > o.maxPerRoll) next.delete(o.key); else next.set(o.key, n);
  return next;
}

interface InvokePickerProps {
  roller: CombatEntity;
  options: InvokeOption[];
  picked: InvokePicks;
  /** Unmodified rank of what's being rolled — sets the per-invoke bonus. */
  rank: number;
  onToggle: (option: InvokeOption) => void;
}

export default function InvokePicker({ roller, options, picked, rank, onToggle }: InvokePickerProps) {
  const totals = invokeTotals(options, picked, rank);
  const short = totals.fp > roller.fatePoints;

  return (
    <div style={st.wrap}>
      <div style={st.head}>
        <span>{roller.name} invokes</span>
        <span style={{ ...st.totals, color: short ? "#D94A4A" : "#8C8A7E" }}>
          {describeInvokes(totals, roller.fatePoints)}
        </span>
      </div>
      {options.length === 0 ? (
        <span style={st.none}>Nothing to invoke.</span>
      ) : (
        <div style={st.chips}>
          {options.map(o => {
            const n = picked.get(o.key) ?? 0;
            const on = n > 0;
            return (
              <button
                key={o.key}
                type="button"
                style={{ ...st.chip, ...(on ? st.chipOn : {}) }}
                onClick={() => onToggle(o)}
                aria-pressed={on}
                title={`${o.source} · +${ab(rank)} each · ${o.freeTags > 0 ? `free tag (${o.freeTags} held)` : "costs 1 Fate Point"}` +
                  (o.maxPerRoll > 1 ? ` · up to ${o.maxPerRoll}× per roll (click to add)` : "") +
                  (o.only ? ` · only ${o.only}` : "") +
                  (o.stressAtMax ? ` · ${o.maxPerRoll} on one roll costs 1 stress` : "")}
              >
                <span>{o.text}{o.maxPerRoll > 1 && on ? ` ×${n}` : ""}</span>
                <span style={{ ...st.cost, color: o.freeTags > 0 ? "#5CA88A" : "#B08D57" }}>
                  {o.freeTags > 0 ? "tag" : "FP"}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {short && <span style={st.warn}>Not enough Fate Points.</span>}
    </div>
  );
}

const cond = "'Barlow Condensed', sans-serif";
const mono = "'IBM Plex Mono', monospace";

const st: Record<string, React.CSSProperties> = {
  wrap: { display: "flex", flexDirection: "column", gap: "0.3rem" },
  head: {
    display: "flex", justifyContent: "space-between", alignItems: "baseline",
    fontFamily: cond, fontSize: "13px", color: "#8C8A7E",
  },
  totals: { fontFamily: mono, fontSize: "10px" },
  chips: { display: "flex", flexWrap: "wrap", gap: "4px" },
  chip: {
    display: "inline-flex", alignItems: "center", gap: "0.35rem",
    background: "#15151A", border: "1px solid #3A3A40", borderRadius: "12px",
    color: "#B8B3A3", fontSize: "12px", padding: "3px 9px", cursor: "pointer",
  },
  chipOn: { background: "#2A2418", borderColor: "#B08D57", color: "#E8E3D3" },
  cost: { fontFamily: mono, fontSize: "9px", textTransform: "uppercase" },
  none: { fontFamily: mono, fontSize: "10px", color: "#5C5A50" },
  warn: { fontSize: "12px", color: "#D94A4A" },
};
