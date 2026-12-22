// ---------------------------------------------------------------------------
// BonusTag.tsx
// Shows a bonus that is already worked out. With `base` it reads as the
// effective level, "→ 43 (+3 stunts)"; without, just the signed total. The
// parts it adds up from are in the tooltip. Renders nothing for a total of 0.
// ---------------------------------------------------------------------------

import { signed } from "./format";

export interface BonusPart { name: string; value: number }

export default function BonusTag({ parts, base, label, note, style }: {
  parts: BonusPart[];
  /** Level the bonus is added to. */
  base?: number;
  /** Word after the total, e.g. "stunts". */
  label?: string;
  /** Extra tooltip line. */
  note?: string;
  style?: React.CSSProperties;
}) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  if (total === 0) return null;
  const amount = `${signed(total)}${label ? ` ${label}` : ""}`;
  return (
    <span style={style} title={[...parts.map((p) => `${signed(p.value)} ${p.name}`), ...(note ? [note] : [])].join("\n")}>
      {base === undefined ? amount : `→ ${base + total} (${amount})`}
    </span>
  );
}
