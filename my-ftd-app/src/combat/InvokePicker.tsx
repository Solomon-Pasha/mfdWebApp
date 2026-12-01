// ---------------------------------------------------------------------------
// combat/InvokePicker.tsx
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
// per roll. This is a preview — the server (CombatController.PlanInvokes)
// re-checks every pick, pays for it and refuses with 409 if it can't.
// ---------------------------------------------------------------------------

import { ab } from "./abilities";
import type { CombatAspect, CombatEntity, CombatZone } from "./types";

/** Mirrors InvokeRef in CombatController.cs — set exactly one field. */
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
}

/** Everything `roller` could invoke on a roll against `opponent`. */
export function invokeOptions(
  roller: CombatEntity,
  opponent: CombatEntity,
  sceneAspects: CombatAspect[],
  zones: (CombatZone | null | undefined)[],
): InvokeOption[] {
  const out: InvokeOption[] = [];
  const seen = new Set<string>();
  const addAspect = (a: { id: string; text: string; tags: Record<string, number> }, source: string) => {
    if (seen.has(a.id)) return;
    seen.add(a.id);
    out.push({ key: a.id, ref: { aspectId: a.id }, text: a.text, source, freeTags: a.tags[roller.id] ?? 0 });
  };

  for (const text of roller.characterAspectTexts) {
    if (roller.usedCharacterAspects.includes(text)) continue;
    out.push({ key: `sheet:${text}`, ref: { sheetAspect: text }, text, source: "Sheet", freeTags: 0 });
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

/** Cost and bonus of a set of picks, mirroring the server's order. */
export function invokeTotals(options: InvokeOption[], picked: Set<string>, rank: number) {
  const chosen = options.filter(o => picked.has(o.key));
  const fp = chosen.filter(o => o.freeTags === 0).length;
  return { chosen, fp, bonus: chosen.length * ab(rank) };
}

interface InvokePickerProps {
  roller: CombatEntity;
  options: InvokeOption[];
  picked: Set<string>;
  /** Unmodified rank of what's being rolled — sets the per-invoke bonus. */
  rank: number;
  onToggle: (key: string) => void;
}

export default function InvokePicker({ roller, options, picked, rank, onToggle }: InvokePickerProps) {
  const { fp, bonus } = invokeTotals(options, picked, rank);
  const short = fp > roller.fatePoints;

  return (
    <div style={st.wrap}>
      <div style={st.head}>
        <span>{roller.name} invokes</span>
        <span style={{ ...st.totals, color: short ? "#D94A4A" : "#8C8A7E" }}>
          {picked.size > 0 ? `+${bonus} · ` : ""}{fp}/{roller.fatePoints} FP
        </span>
      </div>
      {options.length === 0 ? (
        <span style={st.none}>Nothing to invoke.</span>
      ) : (
        <div style={st.chips}>
          {options.map(o => {
            const on = picked.has(o.key);
            return (
              <button
                key={o.key}
                type="button"
                style={{ ...st.chip, ...(on ? st.chipOn : {}) }}
                onClick={() => onToggle(o.key)}
                aria-pressed={on}
                title={`${o.source} · +${ab(rank)} · ${o.freeTags > 0 ? `free tag (${o.freeTags} held)` : "costs 1 Fate Point"}`}
              >
                <span>{o.text}</span>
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
