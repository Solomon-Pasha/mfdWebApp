// ---------------------------------------------------------------------------
// BonusEditor.tsx
// The one place a "± amount to these skills" bonus is edited. Used by jutsu
// buffs / debuffs, buffs inside a zone effect, and Skill Bonus / Penalty rows
// (rules: Skill Bonus, Skill Penalty). Each screen switches on the parts its
// saved data has: sign, elements, who it applies to, an alternate value.
//
// Stunts store a different shape (highest / lowest of capped terms, see
// features/stunts/lib/stunts.ts), so StuntBonusEditor keeps its own layout
// but is built from the same inputs: SignSelect, AmountInput, TargetChips.
//
// These only edit; the amounts are worked out by abilities.ts / stunts.ts
// and, for real, on the server.
// ---------------------------------------------------------------------------

import type { EffectFormula } from "../../features/combat/lib/types";
import { SKILL_GROUPS, describeBonus, describeSkills } from "../../features/combat/lib/abilities";
import { NATURE_ELEMENTS } from "../elements";
import { bonusStyles as b } from "./styles";

interface Option { value: string; label: string }
export interface OptionGroup { label: string; options: Option[] }

// ── Inputs ──────────────────────────────────────────────────────────────────

export function SignSelect({ negative, onChange, labels = ["+", "−"] }: {
  negative: boolean; onChange: (negative: boolean) => void; labels?: [string, string];
}) {
  return (
    <select style={b.select} aria-label="Bonus or penalty" value={negative ? "neg" : "pos"}
      onChange={(ev) => onChange(ev.target.value === "neg")}>
      <option value="pos">{labels[0]}</option>
      <option value="neg">{labels[1]}</option>
    </select>
  );
}

/** Something that scales: a kind, its number and how it rounds. */
interface Amount { kind: string; k: number; round: string }

const FORMULA_KINDS: Option[] = [
  { value: "effect", label: "k × Effect" },
  { value: "level", label: "level ÷ k" },
  { value: "ab", label: "k × AB (of the level)" },
  { value: "flat", label: "flat k" },
];
const ARMOR_KIND: Option = { value: "armor", label: "k × current armor" };

/** Amount as kind + k + rounding. Defaults to a jutsu EffectFormula; pass
 *  `kinds` / `rounds` for other shapes (stunt terms). */
export function AmountInput<T extends Amount = EffectFormula>({ label, value, onChange, allowArmor = false, kinds, rounds = ["up", "down"] }: {
  label: string; value: T; onChange: (v: T) => void; allowArmor?: boolean; kinds?: Option[]; rounds?: string[];
}) {
  const options = kinds ?? (allowArmor || value.kind === "armor" ? [...FORMULA_KINDS, ARMOR_KIND] : FORMULA_KINDS);
  return (
    <div style={b.row}>
      <label style={b.field}>{label}
        <select style={b.select} value={value.kind} onChange={(ev) => onChange({ ...value, kind: ev.target.value })}>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>
      <label style={{ ...b.field, flex: "0 0 70px", minWidth: 0 }}>k
        <input style={b.input} type="number" step="any" value={value.k}
          onChange={(ev) => onChange({ ...value, k: parseFloat(ev.target.value) || 0 })} />
      </label>
      <label style={{ ...b.field, flex: "0 0 90px", minWidth: 0 }}>Round
        <select style={b.select} value={value.round} onChange={(ev) => onChange({ ...value, round: ev.target.value })}>
          {rounds.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      </label>
    </div>
  );
}

/** Chosen targets as chips, plus a list to add from and, with `freeText`,
 *  a box for typing a name that isn't listed. */
export function TargetChips({ value, onChange, groups, describe, placeholder, freeText }: {
  value: string[];
  onChange: (v: string[]) => void;
  groups: OptionGroup[];
  describe: (token: string) => string;
  placeholder: string;
  freeText?: { list: string; placeholder: string };
}) {
  const add = (v: string) => { if (v && !value.includes(v)) onChange([...value, v]); };
  return (
    <div style={b.chips}>
      {value.map((t) => (
        <span key={t} style={b.chip} title={t}>
          {describe(t)}
          <button style={b.chipX} aria-label={`Remove ${describe(t)}`} onClick={() => onChange(value.filter((x) => x !== t))}>✕</button>
        </span>
      ))}
      {freeText && (
        <input style={{ ...b.input, width: "150px" }} list={freeText.list} placeholder={freeText.placeholder}
          onKeyDown={(ev) => {
            const el = ev.currentTarget;
            if (ev.key === "Enter" && el.value.trim()) { add(el.value.trim()); el.value = ""; }
          }} />
      )}
      <select style={{ ...b.select, width: "auto", maxWidth: "100%" }} aria-label={placeholder} value="" onChange={(ev) => add(ev.target.value)}>
        <option value="">{placeholder}</option>
        {groups.map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </optgroup>
        ))}
      </select>
    </div>
  );
}

/** Targets of a jutsu bonus: skills by name, or "group:*" tokens. */
export function SkillTargets({ value, onChange, skillNames }: {
  value: string[]; onChange: (v: string[]) => void; skillNames: string[];
}) {
  return (
    <TargetChips value={value} onChange={onChange} describe={(t) => describeSkills([t])} placeholder="+ add skill / group"
      groups={[
        { label: "Groups", options: SKILL_GROUPS.map((g) => ({ value: g.token, label: g.label })) },
        { label: "Skills", options: skillNames.map((n) => ({ value: n, label: n })) },
      ]} />
  );
}

// ── The whole bonus ─────────────────────────────────────────────────────────

/** What every jutsu-style bonus has; BuffDef and AdvParams both fit. */
export interface BonusValue {
  skills: string[];
  formula: EffectFormula;
  who: string;
  element?: string | null;
  negative?: boolean;
  alt?: EffectFormula | null;
  altLabel?: string | null;
}

interface Props<T extends BonusValue> {
  value: T;
  onChange: (v: T) => void;
  skillNames: string[];
  amountLabel?: string;
  /** Choose between a buff and a debuff. */
  sign?: boolean;
  /** May target an element instead of skills. */
  elements?: boolean;
  /** Choices for who gets it, or fixed wording when there's no choice. */
  who?: Option[];
  whoText?: string;
  /** Offer a second value the GM can switch to. */
  alternate?: boolean;
  /** Offer "k × current armor". */
  allowArmor?: boolean;
  /** Shown while no skill or element is named. */
  emptyWarning?: string;
  /** Adds a frame and a remove button. */
  onRemove?: () => void;
}

export default function BonusEditor<T extends BonusValue>({
  value, onChange, skillNames, amountLabel = "Amount", sign, elements, who, whoText, alternate, allowArmor, emptyWarning, onRemove,
}: Props<T>) {
  const set = (patch: Partial<BonusValue>) => onChange({ ...value, ...patch });
  const onElement = elements && value.element != null;
  const head = sign || elements || who || whoText || onRemove;

  return (
    <div style={onRemove ? { ...b.card, borderColor: value.negative ? "#3A2420" : "#2A3A34" } : b.wrap}>
      {head && (
        <div style={b.cardHead}>
          {sign && <SignSelect negative={!!value.negative} labels={["Buff (+)", "Debuff (−)"]} onChange={(negative) => set({ negative })} />}
          {elements && (
            <select style={b.select} aria-label="Applies to" value={onElement ? "element" : "skills"}
              onChange={(ev) => set(ev.target.value === "element" ? { element: "Fire", skills: [] } : { element: null })}>
              <option value="skills">to skills</option>
              <option value="element">to an element</option>
            </select>
          )}
          {who && (
            <select style={b.select} aria-label="Who gets it" value={value.who} onChange={(ev) => set({ who: ev.target.value })}>
              {who.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          )}
          {whoText && <span style={b.muted}>{whoText}</span>}
          {onRemove && <button style={b.remove} aria-label="Remove bonus" onClick={onRemove}>✕</button>}
        </div>
      )}

      {onElement ? (
        <label style={b.field}>Element
          <select style={b.select} value={value.element!} onChange={(ev) => set({ element: ev.target.value })}>
            {NATURE_ELEMENTS.map((el) => <option key={el}>{el}</option>)}
          </select>
        </label>
      ) : (
        <SkillTargets value={value.skills} onChange={(skills) => set({ skills })} skillNames={skillNames} />
      )}

      <AmountInput label={amountLabel} value={value.formula} allowArmor={allowArmor} onChange={(formula) => set({ formula })} />

      {alternate && (
        <label style={b.check}>
          <input type="checkbox" checked={!!value.alt}
            onChange={(ev) => set(ev.target.checked
              ? { alt: { kind: "effect", k: 1, round: "up" }, altLabel: "while moving" } : { alt: null, altLabel: null })} />
          Alternate value the GM can switch to
        </label>
      )}
      {alternate && value.alt && (
        <div style={b.row}>
          <AmountInput label="Alt amount" value={value.alt} onChange={(alt) => set({ alt })} />
          <label style={b.field}>When
            <input style={b.input} value={value.altLabel ?? ""} placeholder="while moving"
              onChange={(ev) => set({ altLabel: ev.target.value })} />
          </label>
        </div>
      )}

      {!onElement && value.skills.length === 0 && emptyWarning
        ? <span style={{ fontSize: "12px", color: "#D97A4A" }}>{emptyWarning}</span>
        : sign && <span style={b.summary}>{describeBonus(value)}</span>}
    </div>
  );
}
