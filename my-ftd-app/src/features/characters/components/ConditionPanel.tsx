// ---------------------------------------------------------------------------
// ConditionPanel.tsx
// The character sheet's current condition: physical and mental stress
// tracks and current chakra (CP). Used by CharacterCreator.
//
// Rules: Shifts and Stress — box count comes from the key skill (Physique
// for physical, Resolve for mental): 2 boxes, +1 per 20 ranks. Chakra — max
// CP is 10 x Chakra Reserves; current CP may go negative (exhaustion) but
// not above max. Civilians have no chakra, so the CP row is hidden.
// Box counts and max CP are previews; the server recomputes both on save.
// ---------------------------------------------------------------------------

import { maxChakraForRank, stressBoxCountForRank } from "../../skills/lib/skillData";

interface ConditionPanelProps {
  physiqueRank: number;
  resolveRank: number;
  chakraReservesRank: number;
  isCivilian: boolean;
  physicalBoxes: boolean[];
  mentalBoxes: boolean[];
  /** null = untouched; shows as full (max) CP. */
  currentChakra: number | null;
  onPhysicalBoxesChange: (boxes: boolean[]) => void;
  onMentalBoxesChange: (boxes: boolean[]) => void;
  onCurrentChakraChange: (cp: number) => void;
}

/** Pads or trims marks to the track's current box count. */
export function fitBoxes(marks: boolean[], count: number): boolean[] {
  return Array.from({ length: count }, (_, i) => marks[i] ?? false);
}

export default function ConditionPanel(props: ConditionPanelProps) {
  const maxCp = maxChakraForRank(props.chakraReservesRank);
  const cp = Math.min(props.currentChakra ?? maxCp, maxCp);

  return (
    <section style={styles.panel}>
      <p style={styles.title}>Condition</p>

      <StressTrackRow
        label="Physical stress"
        keySkill="Physique"
        marks={fitBoxes(props.physicalBoxes, stressBoxCountForRank(props.physiqueRank))}
        onChange={props.onPhysicalBoxesChange}
      />
      <StressTrackRow
        label="Mental stress"
        keySkill="Resolve"
        marks={fitBoxes(props.mentalBoxes, stressBoxCountForRank(props.resolveRank))}
        onChange={props.onMentalBoxesChange}
      />

      {!props.isCivilian && (
        <div style={styles.row}>
          <span style={styles.label}>
            Chakra
            <span style={styles.sub}>10 × Chakra Reserves</span>
          </span>
          <div style={styles.cpControls}>
            <button style={styles.stepper} onClick={() => props.onCurrentChakraChange(cp - 1)} aria-label="Spend 1 CP">
              −
            </button>
            <input
              type="number"
              value={cp}
              max={maxCp}
              onChange={(e) => props.onCurrentChakraChange(Math.min(Number(e.target.value) || 0, maxCp))}
              style={{ ...styles.cpInput, color: cp < 0 ? "#D4564E" : "#E8E3D3" }}
              aria-label="Current chakra"
            />
            <span style={styles.cpMax}>/ {maxCp} CP</span>
            <button
              style={styles.stepper}
              onClick={() => props.onCurrentChakraChange(Math.min(cp + 1, maxCp))}
              disabled={cp >= maxCp}
              aria-label="Recover 1 CP"
            >
              +
            </button>
            <button style={styles.fullButton} onClick={() => props.onCurrentChakraChange(maxCp)} disabled={cp === maxCp}>
              Full
            </button>
          </div>
          {cp < 0 && <span style={styles.warn}>Chakra exhaustion</span>}
        </div>
      )}
    </section>
  );
}

function StressTrackRow({
  label,
  keySkill,
  marks,
  onChange,
}: {
  label: string;
  keySkill: string;
  marks: boolean[];
  onChange: (boxes: boolean[]) => void;
}) {
  const used = marks.filter(Boolean).length;
  return (
    <div style={styles.row}>
      <span style={styles.label}>
        {label}
        <span style={styles.sub}>from {keySkill}</span>
      </span>
      <div style={styles.boxes}>
        {marks.map((checked, i) => (
          <button
            key={i}
            style={{ ...styles.box, ...(checked ? styles.boxChecked : {}) }}
            onClick={() => onChange(marks.map((m, j) => (j === i ? !m : m)))}
            aria-pressed={checked}
            aria-label={`${label} box ${i + 1}`}
            title={checked ? "Clear box" : "Mark box"}
          >
            {i + 1}
          </button>
        ))}
        <span style={styles.cpMax}>
          {used}/{marks.length}
        </span>
        {used > 0 && (
          <button style={styles.fullButton} onClick={() => onChange(marks.map(() => false))}>
            Clear
          </button>
        )}
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  panel: {
    border: "1px solid #2A2A30",
    borderRadius: "4px",
    background: "#1C1C22",
    padding: "0.75rem 1rem",
    display: "flex",
    flexDirection: "column",
    gap: "0.6rem",
  },
  title: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "16px",
    letterSpacing: "0.03em",
    color: "#E8E3D3",
    margin: 0,
  },
  row: {
    display: "grid",
    gridTemplateColumns: "180px 1fr",
    alignItems: "center",
    gap: "0.75rem",
  },
  label: { display: "flex", flexDirection: "column", fontSize: "14px", color: "#E8E3D3" },
  sub: { fontSize: "11px", color: "#7A786E" },
  boxes: { display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" },
  box: {
    width: "28px",
    height: "28px",
    borderRadius: "3px",
    border: "1px solid #4A4A52",
    background: "#15151A",
    color: "#8C8A7E",
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "12px",
    cursor: "pointer",
  },
  boxChecked: { background: "#A8332B", borderColor: "#D4564E", color: "#E8E3D3" },
  cpControls: { display: "flex", alignItems: "center", gap: "0.4rem" },
  stepper: {
    width: "28px",
    height: "28px",
    borderRadius: "4px",
    border: "1px solid #3A3A40",
    background: "#22222A",
    color: "#E8E3D3",
    cursor: "pointer",
    fontSize: "16px",
    lineHeight: 1,
  },
  cpInput: {
    width: "64px",
    background: "#15151A",
    border: "1px solid #3A3A40",
    borderRadius: "3px",
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "14px",
    padding: "0.25rem 0.4rem",
    textAlign: "right",
  },
  cpMax: { fontFamily: "'IBM Plex Mono', monospace", fontSize: "12px", color: "#8C8A7E" },
  fullButton: {
    background: "transparent",
    border: "1px solid #B08D57",
    borderRadius: "3px",
    color: "#B08D57",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "13px",
    padding: "0.2rem 0.6rem",
    cursor: "pointer",
  },
  warn: { gridColumn: "2", fontSize: "12px", color: "#D4564E" },
};
