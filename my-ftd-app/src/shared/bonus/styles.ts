// Styles shared by the bonus inputs and the editors built around them.

const mono = "'IBM Plex Mono', monospace";
const cond = "'Barlow Condensed', sans-serif";

export const bonusStyles: Record<string, React.CSSProperties> = {
  wrap: { display: "flex", flexDirection: "column", gap: "0.6rem" },
  muted: { fontSize: "12px", color: "#8C8A7E", margin: 0 },
  card: {
    display: "flex", flexDirection: "column", gap: "0.45rem", padding: "0.6rem",
    background: "#15151A", border: "1px solid #2A2A30", borderRadius: "4px",
  },
  cardHead: { display: "flex", gap: "0.4rem", alignItems: "center", flexWrap: "wrap" },
  cardTitle: { fontFamily: cond, fontSize: "15px", color: "#B08D57", flex: 1 },
  row: { display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "flex-end" },
  field: { display: "flex", flexDirection: "column", gap: "2px", fontSize: "11px", color: "#8C8A7E", flex: 1, minWidth: "120px" },
  label: { fontSize: "11px", color: "#8C8A7E" },
  check: { display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "12px", color: "#E8E3D3" },
  select: {
    background: "#1C1C22", border: "1px solid #3A3A40", borderRadius: "3px", color: "#E8E3D3",
    fontSize: "12px", padding: "4px 6px",
  },
  input: {
    background: "#1C1C22", border: "1px solid #3A3A40", borderRadius: "3px", color: "#E8E3D3",
    fontSize: "12px", padding: "4px 6px", fontFamily: mono,
  },
  summary: { fontFamily: mono, fontSize: "11px", color: "#5CA88A" },
  chips: { display: "flex", flexWrap: "wrap", gap: "4px", alignItems: "center" },
  chip: {
    display: "inline-flex", alignItems: "center", gap: "4px", background: "#2A2418", border: "1px solid #B08D57",
    borderRadius: "10px", fontSize: "11px", color: "#E8E3D3", padding: "2px 8px",
  },
  chipX: { background: "transparent", border: "none", color: "#8C8A7E", cursor: "pointer", fontSize: "10px", padding: 0 },
  remove: {
    marginLeft: "auto", background: "transparent", border: "1px solid #3A3A40", borderRadius: "3px",
    color: "#8C8A7E", cursor: "pointer", fontSize: "11px", padding: "2px 6px",
  },
  addRow: { display: "flex", gap: "0.4rem", flexWrap: "wrap" },
  add: {
    background: "transparent", border: "1px solid #B08D57", borderRadius: "3px", color: "#B08D57",
    fontFamily: cond, fontSize: "13px", padding: "3px 10px", cursor: "pointer",
  },
};
