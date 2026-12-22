// ---------------------------------------------------------------------------
// amounts.ts
// Limits on amounts worked out from user-written formulas. Mirrors
// Common/Amounts.cs, so previews match what the server applies.
// ---------------------------------------------------------------------------

/** Largest bonus, penalty, rating… either way. */
export const AMOUNT_LIMIT = 1_000_000;

/** Most boxes a construct can have. */
export const MAX_DURABILITY = 1_000;

export const clampAmount = (v: number): number => Math.max(-AMOUNT_LIMIT, Math.min(AMOUNT_LIMIT, v));
export const clampDurability = (v: number): number => Math.max(1, Math.min(MAX_DURABILITY, v));
