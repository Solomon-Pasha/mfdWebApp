// Styles shared by the Social tab's page and share lists.

import type { CSSProperties } from "react";

const cond = "'Barlow Condensed', sans-serif";
const mono = "'IBM Plex Mono', monospace";

const button: CSSProperties = {
  background: "transparent", color: "#B8B4A5", border: "1px solid #3A3A40", borderRadius: "4px",
  padding: "0.35rem 0.8rem", fontFamily: cond, fontSize: "14px", cursor: "pointer", whiteSpace: "nowrap",
};

export const so: Record<string, CSSProperties> = {
  cards: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "1rem", marginBottom: "1.5rem" },
  card: { background: "#1C1C22", border: "1px solid #2A2A30", borderRadius: "4px", padding: "1rem" },
  heading: {
    fontFamily: cond, fontSize: "13px", fontWeight: 600, letterSpacing: "0.08em", textTransform: "uppercase",
    color: "#B08D57", margin: "0 0 0.5rem",
  },
  line: { display: "flex", alignItems: "center", gap: "0.6rem" },
  code: { flex: 1, fontFamily: mono, fontSize: "20px", color: "#E8E3D3", userSelect: "all" },
  hint: { fontSize: "12px", color: "#8C8A7E", margin: "0.5rem 0 0", lineHeight: 1.5 },
  input: {
    flex: 1, minWidth: 0, background: "#15151A", color: "#E8E3D3", border: "1px solid #3A3A40", borderRadius: "4px",
    padding: "0.45rem 0.6rem", fontFamily: mono, fontSize: "14px",
  },
  button,
  primary: { ...button, background: "#B08D57", color: "#15151A", border: "1px solid #B08D57" },
  ok: {
    color: "#8FB3A3", fontSize: "13px", padding: "0.5rem 0.75rem", border: "1px solid #2A3A34",
    borderRadius: "4px", background: "#18201D", marginBottom: "1rem",
  },
  row: {
    display: "flex", alignItems: "center", gap: "0.6rem", padding: "0.5rem 1rem",
    background: "#1C1C22", border: "1px solid #2A2A30", borderRadius: "4px",
  },
  name: { flex: 1, minWidth: 0, fontFamily: cond, fontSize: "16px", overflowWrap: "anywhere" },
  friend: { background: "#1C1C22", border: "1px solid #2A2A30", borderRadius: "4px" },
  expand: {
    flex: 1, minWidth: 0, textAlign: "left", background: "transparent", border: "none", color: "#E8E3D3",
    fontFamily: cond, fontSize: "16px", padding: "0.25rem 0", cursor: "pointer", overflowWrap: "anywhere",
  },
  counts: { display: "block", color: "#8C8A7E", fontSize: "13px", marginLeft: "1.1rem" },
  shares: {
    display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "1.5rem",
    padding: "1rem", borderTop: "1px solid #2A2A30",
  },
  kind: { display: "flex", flexDirection: "column", gap: "0.3rem", marginTop: "0.9rem" },
  kindLabel: { fontFamily: cond, fontSize: "14px", color: "#8C8A7E" },
  check: { display: "flex", alignItems: "baseline", gap: "0.5rem", fontSize: "14px", overflowWrap: "anywhere" },
  via: { color: "#8C8A7E", fontSize: "12px" },
  link: { color: "#E8E3D3", textDecorationColor: "#5A4A2A" },
};
