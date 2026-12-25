// ---------------------------------------------------------------------------
// ConditionPanel.tsx
// The character sheet's current condition: physical and mental stress
// tracks, Consequences and current chakra (CP). Used by CharacterCreator.
//
// Rules: Shifts and Stress — box count comes from the key skill (Physique
// for physical, Resolve for mental): 2 boxes, +1 per 20 ranks (from 60 the
// count is 1 + rank/20, per the Stress Tracks table). Chakra — max
// CP is 10 x Chakra Reserves; current CP may go negative (exhaustion) but
// not above max. Civilians have no chakra, so the CP row is hidden.
// Consequences are added by committing a fight; here they can be marked
// healed, which takes them off the sheet and frees the slot on save. Each
// unhealed Consequence shows how long it takes to heal (rules: Consequences
// and Injury, Time to Heal table; Healing) and when it was taken, if known.
// Nothing heals automatically and no healed-by date is worked out: medical
// care changes the rate (see healing.ts).
// Box counts and max CP are previews; the server recomputes both on save.
// ---------------------------------------------------------------------------

import type { SheetConsequence } from "../lib/characterVersions";
import { maxChakraForRank, stressBoxCountForRank } from "../../skills/lib/skillData";
import { healTimeText, takenOnText } from "../lib/healing";

interface ConditionPanelProps {
  physiqueRank: number;
  resolveRank: number;
  chakraReservesRank: number;
  isCivilian: boolean;
  physicalBoxes: boolean[];
  mentalBoxes: boolean[];
  /** null = untouched; shows as full (max) CP. */
  currentChakra: number | null;
  consequences: SheetConsequence[];
  /** Ids marked healed, applied on save. */
  healed: string[];
  onHealedChange: (ids: string[]) => void;
  /** Viewing an old version: nothing can be healed. */
  readOnly: boolean;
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

      <div style={styles.row}>
        <span style={styles.label}>
          Consequences
          <span style={styles.sub}>from committed fights</span>
        </span>
        <div style={styles.consequences}>
          {props.consequences.length === 0 && <span style={styles.sub}>None</span>}
          {props.consequences.map((c) => {
            const isHealed = props.healed.includes(c.id);
            return (
              <div key={c.id} style={styles.consequence}>
                <span style={styles.severity}>{c.severity}</span>
                <span style={styles.sub}>{c.trackType}</span>
                <span style={isHealed ? styles.healed : undefined}>{c.text || "Unnamed"}</span>
                {!isHealed && healTimeText(c.severity) && (
                  <span style={styles.sub}>
                    heals in {healTimeText(c.severity)}
                    {takenOnText(c.appliedAt) && `, ${takenOnText(c.appliedAt)}`}
                  </span>
                )}
                {isHealed && <span style={styles.sub}>healed when you save</span>}
                {!props.readOnly && (
                  <button
                    type="button"
                    style={styles.fullButton}
                    onClick={() => props.onHealedChange(isHealed ? props.healed.filter((id) => id !== c.id) : [...props.healed, c.id])}
                    aria-label={`${isHealed ? "Keep" : "Heal"} ${c.text || c.severity}`}
                  >
                    {isHealed ? "Undo" : "Healed"}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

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
  boxChecked: { background: "#A8332B", border: "1px solid #D4564E", color: "#E8E3D3" },
  consequences: { display: "flex", flexDirection: "column", gap: "0.35rem" },
  consequence: { display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap", fontSize: "14px" },
  severity: { fontSize: "12px", color: "#D4564E", fontWeight: 600 },
  healed: { textDecoration: "line-through", color: "#7A786E" },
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
