// ---------------------------------------------------------------------------
// SearchBox.tsx
// The search input shown above a registry list (and the character list). It
// is a plain controlled input; the list filters with search.ts. Stays on
// screen even when the search matches nothing, so the user can edit it.
// ---------------------------------------------------------------------------

import type { CSSProperties } from "react";

export default function SearchBox(props: {
  value: string;
  onChange: (value: string) => void;
  /** Accessible name, e.g. "Search skills". */
  label: string;
  placeholder?: string;
}) {
  return (
    <input
      type="search"
      aria-label={props.label}
      placeholder={props.placeholder ?? "Search…"}
      value={props.value}
      onChange={(e) => props.onChange(e.target.value)}
      style={searchStyle}
    />
  );
}

const searchStyle: CSSProperties = {
  width: "100%", boxSizing: "border-box", marginBottom: "1rem", background: "#1C1C22",
  border: "1px solid #3A3A40", borderRadius: "4px", color: "#E8E3D3", padding: "0.5rem 0.75rem", fontSize: "13px",
};
