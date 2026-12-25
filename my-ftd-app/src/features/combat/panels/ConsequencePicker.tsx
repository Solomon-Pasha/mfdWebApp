// ---------------------------------------------------------------------------
// features/combat/panels/ConsequencePicker.tsx
// Lets the GM tick which of a roller's consequences hurt this roll (rules:
// Consequences and Injury — penalties apply to the skills the author rules
// relevant). Each ticked consequence is −½ (Mild), −1 (Moderate) or −2
// (Severe) × the AB of the rank rolled, cumulative, rounded up in size.
// Mirrors ConsequencePenalty in CombatController.Rolls.cs; the server recomputes
// it and the combat log shows it as e.g. "− 5 (1.5AB; Consequences)".
// ---------------------------------------------------------------------------

import { ab } from "../lib/abilities";
import type { CombatEntity, Severity } from "../lib/types";

const MULT: Record<Severity, number> = { Mild: 0.5, Moderate: 1, Severe: 2 };

/** The penalty (≤ 0) and its AB multiple for the ticked consequences. */
export function consequencePenalty(roller: CombatEntity, picked: string[], rank: number) {
  const k = roller.consequences.filter(c => picked.includes(c.id)).reduce((sum, c) => sum + MULT[c.severity], 0);
  return { value: -Math.ceil(k * ab(rank) - 1e-9), k };
}

interface Props {
  roller: CombatEntity;
  rank: number;
  picked: string[];
  onChange: (ids: string[]) => void;
}

export default function ConsequencePicker({ roller, rank, picked, onChange }: Props) {
  if (roller.consequences.length === 0) return null;
  const { value, k } = consequencePenalty(roller, picked, rank);
  return (
    <div style={s.box}>
      <span style={s.title}>
        {roller.name}'s consequences on this roll
        {picked.length > 0 && <b style={s.total}> {value} ({k}AB)</b>}
      </span>
      {roller.consequences.map(c => (
        <label key={c.id} style={s.row}>
          <input
            type="checkbox"
            checked={picked.includes(c.id)}
            onChange={e => onChange(e.target.checked ? [...picked, c.id] : picked.filter(x => x !== c.id))}
          />
          “{c.text}” <span style={s.muted}>{c.severity} −{MULT[c.severity]}AB</span>
        </label>
      ))}
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  box: {
    display: "flex",
    flexDirection: "column",
    gap: 2,
    padding: "6px 8px",
    border: "1px solid #3A3A44",
    borderRadius: 4,
    background: "#15151A",
    fontSize: 12,
  },
  title: { fontFamily: "'Barlow Condensed', sans-serif", letterSpacing: "0.05em", color: "#B08D57", textTransform: "uppercase" },
  total: { fontFamily: "'IBM Plex Mono', monospace", color: "#D9A441", textTransform: "none" },
  row: { display: "flex", alignItems: "center", gap: 6 },
  muted: { color: "#9A958A", fontFamily: "'IBM Plex Mono', monospace", fontSize: 11 },
};
