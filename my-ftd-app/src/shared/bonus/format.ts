// ---------------------------------------------------------------------------
// format.ts
// How a bonus is written everywhere: "+3", "−2" (a real minus sign), "+0".
// ---------------------------------------------------------------------------

export const signed = (v: number): string => (v < 0 ? `−${-v}` : `+${v}`);

/** Green for a bonus, red for a penalty. */
export const bonusColour = (v: number): string => (v < 0 ? "#D94A4A" : "#5CA88A");

/** Like signed(), but no change reads "0" (deltas, strain, GM adjustments). */
export const signedDelta = (v: number): string => (v === 0 ? "0" : signed(v));
