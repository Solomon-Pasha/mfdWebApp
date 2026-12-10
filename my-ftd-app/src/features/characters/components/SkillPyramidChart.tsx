// ---------------------------------------------------------------------------
// SkillPyramidChart.tsx
// Horizontal bar chart of how many skills (and jutsu) sit at each Aspect
// Bonus, highest AB at the top so the bars read as the Skill Pyramid
// (rules: Skills → Skill Pyramid). Used in the character creator's ledger.
//
// A tier is drawn in red when it fails either pyramid check for that tier:
//   1. fewer entries than the tier directly above it, or
//   2. fewer than (top − N + 1) entries, counted from the highest tier.
// AB 1 (ranks 1–9) is unlimited in the rules, so it is never flagged and is
// always drawn one longer than AB 2 with an "∞" count, whatever is actually
// in it — the pyramid's base is never the limiting tier. Hovering a bar
// lists the names in that tier.
// ---------------------------------------------------------------------------

import { aspectBonusForRank } from "../../skills/lib/skillData";

export interface PyramidEntry {
  name: string;
  rank: number;
  kind: "skill" | "jutsu";
}

const SKILL_COLOR = "#B08D57"; // gold accent
const JUTSU_COLOR = "#5C7A6E"; // jade — chakra-related accent
const FAIL_COLOR = "#D4564E";

export default function SkillPyramidChart({ entries }: { entries: PyramidEntry[] }) {
  const ranked = entries.filter((e) => e.rank > 0);
  if (ranked.length === 0) {
    return <p style={styles.empty}>No skills or jutsu bought yet.</p>;
  }

  const tiers = new Map<number, { skills: string[]; jutsu: string[] }>();
  for (const e of ranked) {
    const ab = aspectBonusForRank(e.rank);
    const tier = tiers.get(ab) ?? { skills: [], jutsu: [] };
    (e.kind === "skill" ? tier.skills : tier.jutsu).push(`${e.name} ${e.rank}`);
    tiers.set(ab, tier);
  }

  const topAB = Math.max(...tiers.keys());
  const countAt = (ab: number) => {
    const t = tiers.get(ab);
    return t ? t.skills.length + t.jutsu.length : 0;
  };
  // AB 1's bar is nominal: one longer than AB 2 (see header).
  const baseCount = countAt(2) + 1;
  const maxCount = Math.max(baseCount, ...Array.from(tiers.keys(), (ab) => (ab === 1 ? 0 : countAt(ab))));

  const rows = [];
  for (let ab = topAB; ab >= 1; ab--) {
    const tier = tiers.get(ab) ?? { skills: [], jutsu: [] };
    const count = countAt(ab);
    const fails =
      ab >= 2 && ab < topAB && (count < countAt(ab + 1) || count < topAB - ab + 1);
    const pct = (n: number) => `${(n / maxCount) * 100}%`;
    const names = [...tier.skills, ...tier.jutsu].join(", ");

    rows.push(
      <div key={ab} style={styles.row} title={names || "None"}>
        <span style={{ ...styles.abLabel, color: fails ? FAIL_COLOR : "#A8A595" }}>
          +{ab}
        </span>
        <div style={{ ...styles.track, outline: fails ? `1px solid ${FAIL_COLOR}` : "none" }}>
          {ab === 1 ? (
            <div style={{ ...styles.segment, width: pct(baseCount), background: SKILL_COLOR }} />
          ) : (
            <>
              <div style={{ ...styles.segment, width: pct(tier.skills.length), background: SKILL_COLOR }} />
              <div style={{ ...styles.segment, width: pct(tier.jutsu.length), background: JUTSU_COLOR }} />
            </>
          )}
        </div>
        <span style={{ ...styles.count, color: fails ? FAIL_COLOR : "#E8E3D3" }}>{ab === 1 ? "∞" : count}</span>
      </div>
    );
  }

  return (
    <div style={styles.wrap}>
      {rows}
      <div style={styles.legend}>
        <span><i style={{ ...styles.swatch, background: SKILL_COLOR }} />Skills</span>
        <span><i style={{ ...styles.swatch, background: JUTSU_COLOR }} />Jutsu</span>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  wrap: { display: "flex", flexDirection: "column", gap: "4px" },
  row: {
    display: "grid",
    gridTemplateColumns: "28px 1fr 22px",
    alignItems: "center",
    gap: "0.5rem",
    cursor: "default",
  },
  abLabel: { fontFamily: "'IBM Plex Mono', monospace", fontSize: "12px", textAlign: "right" },
  track: {
    display: "flex",
    height: "14px",
    background: "#15151A",
    borderRadius: "2px",
    overflow: "hidden",
  },
  segment: { height: "100%", transition: "width 120ms ease-out" },
  count: { fontFamily: "'IBM Plex Mono', monospace", fontSize: "12px", textAlign: "right" },
  legend: {
    display: "flex",
    gap: "0.9rem",
    fontSize: "11px",
    color: "#8C8A7E",
    marginTop: "0.35rem",
    paddingLeft: "36px",
  },
  swatch: {
    display: "inline-block",
    width: "8px",
    height: "8px",
    borderRadius: "1px",
    marginRight: "4px",
  },
  empty: { fontSize: "12px", color: "#7A786E", margin: 0 },
};
