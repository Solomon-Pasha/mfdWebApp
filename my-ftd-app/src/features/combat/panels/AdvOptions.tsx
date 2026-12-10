// ---------------------------------------------------------------------------
// AdvOptions.tsx
// The strip in the attack / area-attack / cast dialogs that shows what a
// jutsu's Advantage & Disadvantage rows do (Combat/JutsuAdvantages.cs) and
// asks the two things only the table knows:
//   • is a source of its element nearby?  Elemental Requirement jutsu need
//     one; any other elemental jutsu gets −10 strain from one (rules: At
//     Time of Use → Available Elemental Source)
//   • does a conditional attack bonus / malus apply? (GM's call)
// Also previews attack bonuses and warns about refusals the server will make
// (off-turn without Reflexive Casting). The server re-checks everything.
// ---------------------------------------------------------------------------

import { advRollMods, cpAt } from "../lib/abilities";
import { attackDialogStyles as d } from "../dialogs/AttackDialog";
import type { AbilityProfile } from "../lib/types";

interface AdvOptionsProps {
  profile: AbilityProfile;
  effect: number;
  /** Used off-turn. */
  reflexive: boolean;
  source: boolean;
  onSource: (v: boolean) => void;
  /** Omit for casts (no attack roll). */
  condition?: boolean;
  onCondition?: (v: boolean) => void;
}

/** Whether the dialog needs to ask about an elemental source. */
export function asksSource(p: AbilityProfile): boolean {
  return !!p.adv?.elementalRequirement || !!p.sourceDiscount;
}

export default function AdvOptions({ profile: p, effect, reflexive, source, onSource, condition, onCondition }: AdvOptionsProps) {
  const adv = p.adv;
  if (!adv && !p.sourceDiscount) return null;
  const element = p.elements.length ? p.elements.join("/").toLowerCase() : "its element";
  const required = !!adv?.elementalRequirement;
  const plainMods = advRollMods(adv?.attackMods.filter(m => !m.conditional), effect, p.rank, false);
  const conditional = adv?.attackMods.filter(m => m.conditional) ?? [];
  const condMods = advRollMods(conditional, effect, p.rank, true);
  const full = cpAt(p, effect), cheap = cpAt(p, effect, true);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.3rem" }}>
      {adv && adv.recognised.length > 0 && (
        <span style={d.muted}>Advantages in play: {adv.recognised.join(" · ")}</span>
      )}
      {plainMods.parts.length > 0 && onCondition && (
        <span style={d.buffLine}>attack: {plainMods.parts.join(", ")}</span>
      )}
      {asksSource(p) && (
        <label style={d.inline}>
          <input type="checkbox" checked={source} onChange={e => onSource(e.target.checked)} />
          <span style={{ ...d.muted, fontSize: "11px", color: required && !source ? "#D9A44A" : undefined }}>
            Source of {element} nearby
            {required ? " — required (Elemental Requirement)"
              : full !== cheap ? ` — −10 strain: ${full} → ${cheap} CP` : " — −10 strain"}
          </span>
        </label>
      )}
      {conditional.length > 0 && onCondition && (
        <label style={d.inline}>
          <input type="checkbox" checked={!!condition} onChange={e => onCondition(e.target.checked)} />
          <span style={{ ...d.muted, fontSize: "11px" }}>
            Condition met: {condMods.parts.join(", ")}
          </span>
        </label>
      )}
      {adv?.staticEffect && <span style={d.muted}>Static Effect — always cast at Effect {effect}.</span>}
      {adv?.noStress && onCondition && <span style={d.muted}>Does not deal stress — a hit only places aspects / effects.</span>}
      {adv?.path && (
        <span style={d.muted}>
          Needs a clear{adv.path === "straight" ? ", straight" : ""} path — walls in the way refuse it.
        </span>
      )}
      {reflexive && adv && !adv.reflexive && (
        <span style={d.warn}>Not {"this unit's"} turn and {p.name} has no Reflexive Casting — it will be refused.</span>
      )}
    </div>
  );
}
