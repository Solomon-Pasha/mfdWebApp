// ---------------------------------------------------------------------------
// JutsuEffectsEditor.tsx
// The "Combat effects" part of the jutsu creator: what casting the jutsu does
// to units on the combat board, with no roll. Saved as features.effects and
// read by the server (Combat/JutsuEffects.cs → CombatEffectsSpec).
//
//   Buffs / debuffs   ± an amount on skills (names or groups) or an element,
//                     on the target or everyone in its zone, with an optional
//                     alternate value the GM can switch to (rules: Skill
//                     Bonus / Skill Penalty; Buff Stacking)
//   Power-up aspect   an aspect with free tags, a per-roll cap
//                     (Multi-Taggable), skill restriction, refill each round,
//                     shared with allies in the zone (rules: Maneuver)
//   Armor             Armor:N, ablative or not, optionally vs energy (Armor)
//   Initiative        bonus when cast before combat starts (Initiative)
//   Movement          the user moves (Vacuum Step, Waterspout Leap) or a hit
//                     pushes the target (Great Breakthrough): up to N zones,
//                     1 + Border each, some border points waived, straight
//   Zone effect       on the picked zone(s): an aspect, raised borders (Wind
//                     Wall), buffs / debuffs for everyone inside (mist),
//                     hazards at the end of each round (Bile, Stone Storm)
//   Construct         a barrier round the target (Whirlwind Barrier, Geode
//                     Coffin; TN 10 × Durability, stress track = Durability),
//                     or a persistent jutsu that's free to reuse (Water Whip).
//                     Its Durability is the jutsu's own Durability row (fixed,
//                     per-Effect table or formula) — there is no second one here.
//
// Amounts are formulas: k×Effect, level÷k, k×AB, flat k, or k×current armor
// (that one only for buffs on a jutsu that also gives armor — Ghost Scales).
// The strain for all of this still comes from the spec sheet's advantage /
// disadvantage rows; this only says what happens in combat.
// ---------------------------------------------------------------------------

import type {
  ArmorDef, BuffDef, CombatEffectsSpec, ConstructDef, EffectFormula, MovementDef, PowerUpDef, ZoneEffectDef,
} from "../../combat/lib/types";
import { SKILL_GROUPS, describeFormula, describeSkills } from "../../combat/lib/abilities";

const ELEMENTS = ["Fire", "Water", "Earth", "Wind", "Lightning"];

export const EMPTY_EFFECTS: CombatEffectsSpec = {
  buffs: [], powerUp: null, armor: null, initiative: null, movement: null, zone: null, construct: null,
};

export function hasEffects(fx: CombatEffectsSpec | null | undefined): fx is CombatEffectsSpec {
  return !!fx && (fx.buffs.length > 0 || !!fx.powerUp || !!fx.armor || !!fx.initiative
    || !!fx.movement || !!fx.zone || !!fx.construct);
}

const formula = (kind: EffectFormula["kind"] = "effect", k = 1): EffectFormula => ({ kind, k, round: "up" });

/** Normalises whatever was saved (possibly partial, or the legacy `buff`
 *  block) into a full spec. */
export function normaliseEffects(raw: any, legacyBuff?: any): CombatEffectsSpec {
  const f = (x: any, fallback: EffectFormula): EffectFormula => x && typeof x === "object"
    ? { kind: x.kind ?? "effect", k: typeof x.k === "number" ? x.k : 1, round: x.round === "down" ? "down" : "up" }
    : fallback;
  const buff = (b: any): BuffDef => ({
    skills: Array.isArray(b.skills) ? b.skills : [],
    element: b.element ?? null,
    formula: f(b.formula, formula()),
    negative: !!b.negative,
    alt: b.alt ? f(b.alt, formula()) : null,
    altLabel: b.altLabel ?? null,
    who: b.who === "zone" ? "zone" : "target",
  });
  const fx: CombatEffectsSpec = {
    movement: raw?.movement ? {
      who: raw.movement.who === "target" ? "target" : "self",
      zones: f(raw.movement.zones, formula()),
      ignoreBorder: raw.movement.ignoreBorder ? f(raw.movement.ignoreBorder, formula()) : null,
      straight: !!raw.movement.straight,
    } : null,
    zone: raw?.zone ? {
      zones: f(raw.zone.zones, formula("flat")),
      aspect: raw.zone.aspect || null,
      tags: f(raw.zone.tags, formula()),
      refresh: raw.zone.refresh === "round" ? "round" : "once",
      border: raw.zone.border ? f(raw.zone.border, formula()) : null,
      borderMode: raw.zone.borderMode === "add" ? "add" : "atLeast",
      borderCap: typeof raw.zone.borderCap === "number" ? raw.zone.borderCap : null,
      buffs: Array.isArray(raw.zone.buffs) ? raw.zone.buffs.map(buff) : [],
      sparesCaster: !!raw.zone.sparesCaster,
      hazardStress: raw.zone.hazardStress ? f(raw.zone.hazardStress, formula()) : null,
      hazardAttack: raw.zone.hazardAttack ? f(raw.zone.hazardAttack, formula("flat", 0)) : null,
      hazardDefence: raw.zone.hazardDefence || null,
    } : null,
    construct: raw?.construct ? {
      kind: raw.construct.kind === "persistent" ? "persistent" : "barrier",
      name: raw.construct.name || null,
      // Legacy: kept only so the jutsu creator can move it onto the
      // Durability row when an older sheet is opened
      durability: raw.construct.durability ? f(raw.construct.durability, formula("flat")) : null,
      protectsCaster: raw.construct.protectsCaster !== false,
      trapsTarget: !!raw.construct.trapsTarget,
    } : null,
    buffs: Array.isArray(raw?.buffs) ? raw.buffs.map((b: any): BuffDef => ({
      skills: Array.isArray(b.skills) ? b.skills : [],
      element: b.element ?? null,
      formula: f(b.formula, formula()),
      negative: !!b.negative,
      alt: b.alt ? f(b.alt, formula()) : null,
      altLabel: b.altLabel ?? null,
      who: b.who === "zone" ? "zone" : "target",
    })) : [],
    powerUp: raw?.powerUp ? {
      aspect: raw.powerUp.aspect ?? "",
      tags: f(raw.powerUp.tags, formula()),
      maxPerRoll: raw.powerUp.maxPerRoll ?? 1,
      skills: Array.isArray(raw.powerUp.skills) ? raw.powerUp.skills : [],
      refresh: raw.powerUp.refresh === "round" ? "round" : "once",
      share: raw.powerUp.share === "zone" ? "zone" : "self",
      zoneBound: !!raw.powerUp.zoneBound,
    } : null,
    armor: raw?.armor ? {
      rating: f(raw.armor.rating, formula()),
      ablative: !!raw.armor.ablative,
      energy: !!raw.armor.energy,
    } : null,
    initiative: raw?.initiative ? f(raw.initiative, formula()) : null,
  };
  if (fx.buffs.length === 0 && legacyBuff && typeof legacyBuff === "object") {
    const element = legacyBuff.target === "element";
    fx.buffs.push({
      skills: !element && legacyBuff.skill ? [legacyBuff.skill] : [],
      element: element ? legacyBuff.element ?? null : null,
      formula: formula("effect", Math.max(1, legacyBuff.perEffect ?? 1)),
      negative: false, alt: null, altLabel: null, who: "target",
    });
  }
  return fx;
}

interface Props {
  value: CombatEffectsSpec;
  onChange: (fx: CombatEffectsSpec) => void;
  skillNames: string[];
}

export default function JutsuEffectsEditor({ value, onChange, skillNames }: Props) {
  const set = (patch: Partial<CombatEffectsSpec>) => onChange({ ...value, ...patch });
  const setBuff = (i: number, patch: Partial<BuffDef>) =>
    set({ buffs: value.buffs.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  const setPu = (patch: Partial<PowerUpDef>) => value.powerUp && set({ powerUp: { ...value.powerUp, ...patch } });
  const setArmor = (patch: Partial<ArmorDef>) => value.armor && set({ armor: { ...value.armor, ...patch } });
  const setMove = (patch: Partial<MovementDef>) => value.movement && set({ movement: { ...value.movement, ...patch } });
  const setZone = (patch: Partial<ZoneEffectDef>) => value.zone && set({ zone: { ...value.zone, ...patch } });
  const setZoneBuff = (i: number, patch: Partial<BuffDef>) =>
    value.zone && setZone({ buffs: value.zone.buffs.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  const setCon = (patch: Partial<ConstructDef>) => value.construct && set({ construct: { ...value.construct, ...patch } });

  return (
    <div style={e.wrap}>
      <p style={e.muted}>
        What casting this does on the combat board — no roll; the effects just happen. Strain still comes from
        the advantage / disadvantage rows below (Skill Bonus, Multi-Taggable, Affects Initiative…).
      </p>

      {value.buffs.map((b, i) => (
        <div key={i} style={{ ...e.card, borderColor: b.negative ? "#3A2420" : "#2A3A34" }}>
          <div style={e.cardHead}>
            <select style={e.select} value={b.negative ? "neg" : "pos"} onChange={ev => setBuff(i, { negative: ev.target.value === "neg" })}>
              <option value="pos">Buff (+)</option>
              <option value="neg">Debuff (−)</option>
            </select>
            <select style={e.select} value={b.element !== null ? "element" : "skills"}
              onChange={ev => setBuff(i, ev.target.value === "element"
                ? { element: "Fire", skills: [] } : { element: null })}>
              <option value="skills">to skills</option>
              <option value="element">to an element</option>
            </select>
            <select style={e.select} value={b.who} onChange={ev => setBuff(i, { who: ev.target.value as BuffDef["who"] })}>
              <option value="target">on the target</option>
              <option value="zone">on everyone in the target's zone</option>
            </select>
            <button style={e.remove} onClick={() => set({ buffs: value.buffs.filter((_, j) => j !== i) })}>✕</button>
          </div>

          {b.element !== null ? (
            <label style={e.field}>Element
              <select style={e.select} value={b.element} onChange={ev => setBuff(i, { element: ev.target.value })}>
                {ELEMENTS.map(el => <option key={el}>{el}</option>)}
              </select>
            </label>
          ) : (
            <SkillList value={b.skills} onChange={skills => setBuff(i, { skills })} skillNames={skillNames} />
          )}

          <FormulaInput label="Amount" value={b.formula} allowArmor={!!value.armor}
            onChange={formula => setBuff(i, { formula })} />

          <label style={e.check}>
            <input type="checkbox" checked={!!b.alt}
              onChange={ev => setBuff(i, ev.target.checked ? { alt: formula(), altLabel: "while moving" } : { alt: null, altLabel: null })} />
            Alternate value the GM can switch to
          </label>
          {b.alt && (
            <div style={e.row}>
              <FormulaInput label="Alt amount" value={b.alt} onChange={alt => setBuff(i, { alt })} />
              <label style={e.field}>When
                <input style={e.input} value={b.altLabel ?? ""} placeholder="while moving"
                  onChange={ev => setBuff(i, { altLabel: ev.target.value })} />
              </label>
            </div>
          )}
          <span style={e.summary}>
            {b.negative ? "−" : "+"}{describeFormula(b.formula)} to {b.element ? `${b.element} rolls` : describeSkills(b.skills)}
            {b.who === "zone" ? " for everyone in the zone" : ""}
            {b.alt ? ` · ${b.negative ? "−" : "+"}${describeFormula(b.alt)} ${b.altLabel ?? ""}` : ""}
          </span>
        </div>
      ))}

      {value.powerUp && (
        <div style={e.card}>
          <div style={e.cardHead}>
            <span style={e.cardTitle}>Power-up aspect</span>
            <button style={e.remove} onClick={() => set({ powerUp: null })}>✕</button>
          </div>
          <div style={e.row}>
            <label style={{ ...e.field, flex: 2 }}>Aspect
              <input style={e.input} value={value.powerUp.aspect} placeholder="Power of the Pangolin"
                onChange={ev => setPu({ aspect: ev.target.value })} />
            </label>
            <label style={e.field}>Per roll (Multi-Taggable)
              <select style={e.select} value={value.powerUp.maxPerRoll}
                onChange={ev => setPu({ maxPerRoll: parseInt(ev.target.value) })}>
                {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n}×{n >= 4 ? " (max = 1 stress)" : ""}</option>)}
              </select>
            </label>
          </div>
          <FormulaInput label="Free tags" value={value.powerUp.tags} onChange={tags => setPu({ tags })} />
          <div style={e.row}>
            <label style={e.field}>Tags
              <select style={e.select} value={value.powerUp.refresh}
                onChange={ev => setPu({ refresh: ev.target.value as PowerUpDef["refresh"] })}>
                <option value="once">given once</option>
                <option value="round">refill every round</option>
              </select>
            </label>
            <label style={e.field}>Who gets it
              <select style={e.select} value={value.powerUp.share}
                onChange={ev => setPu({ share: ev.target.value as PowerUpDef["share"] })}>
                <option value="self">the target</option>
                <option value="zone">the target + allies picked in the caster's zone</option>
              </select>
            </label>
          </div>
          <label style={e.check}>
            <input type="checkbox" checked={value.powerUp.zoneBound}
              onChange={ev => setPu({ zoneBound: ev.target.checked })} />
            Lost when the holder leaves the zone it was cast in
          </label>
          <span style={e.label}>Helps only these rolls (empty = any)</span>
          <SkillList value={value.powerUp.skills} onChange={skills => setPu({ skills })} skillNames={skillNames} />
        </div>
      )}

      {value.armor && (
        <div style={e.card}>
          <div style={e.cardHead}>
            <span style={e.cardTitle}>Armor</span>
            <button style={e.remove} onClick={() => set({ armor: null, buffs: value.buffs.filter(b => b.formula.kind !== "armor") })}>✕</button>
          </div>
          <FormulaInput label="Rating" value={value.armor.rating} onChange={rating => setArmor({ rating })} />
          <label style={e.check}>
            <input type="checkbox" checked={value.armor.ablative} onChange={ev => setArmor({ ablative: ev.target.checked })} />
            Ablative — loses 1 per shift it blocks; the jutsu ends at 0
          </label>
          <label style={e.check}>
            <input type="checkbox" checked={value.armor.energy} onChange={ev => setArmor({ energy: ev.target.checked })} />
            Also stops energy attacks (Fire, trait:Energy)
          </label>
          <span style={e.muted}>Highest armor applies; halved vs Lightning and armor-piercing attacks.</span>
        </div>
      )}

      {value.initiative && (
        <div style={e.card}>
          <div style={e.cardHead}>
            <span style={e.cardTitle}>Initiative (cast before combat starts)</span>
            <button style={e.remove} onClick={() => set({ initiative: null })}>✕</button>
          </div>
          <FormulaInput label="Bonus" value={value.initiative} onChange={initiative => set({ initiative })} />
        </div>
      )}

      {value.movement && (
        <div style={e.card}>
          <div style={e.cardHead}>
            <span style={e.cardTitle}>Movement</span>
            <button style={e.remove} onClick={() => set({ movement: null })}>✕</button>
          </div>
          <label style={e.field}>Who moves
            <select style={e.select} value={value.movement.who}
              onChange={ev => setMove({ who: ev.target.value as MovementDef["who"] })}>
              <option value="self">the user, when cast (Vacuum Step)</option>
              <option value="target">the target, pushed on a hit (attack jutsu)</option>
            </select>
          </label>
          <FormulaInput label="Up to … zones (each costs 1 + Border)" value={value.movement.zones} onChange={zones => setMove({ zones })} />
          {value.movement.ignoreBorder ? (
            <div style={e.row}>
              <div style={{ flex: 1 }}>
                <FormulaInput label="Border points waived (total)" value={value.movement.ignoreBorder}
                  onChange={ignoreBorder => setMove({ ignoreBorder })} />
              </div>
              <button style={e.remove} onClick={() => setMove({ ignoreBorder: null })}>✕</button>
            </div>
          ) : (
            <button style={{ ...e.add, alignSelf: "flex-start" }} onClick={() => setMove({ ignoreBorder: formula() })}>+ Ignores borders</button>
          )}
          <label style={e.check}>
            <input type="checkbox" checked={value.movement.straight} onChange={ev => setMove({ straight: ev.target.checked })} />
            Straight line only (one row or column)
          </label>
          <span style={e.muted}>Walls always stop it; a full zone refuses it.</span>
        </div>
      )}

      {value.zone && (
        <div style={e.card}>
          <div style={e.cardHead}>
            <span style={e.cardTitle}>Zone effect</span>
            <button style={e.remove} onClick={() => set({ zone: null })}>✕</button>
          </div>
          <FormulaInput label="Zones covered (picked + contiguous)" value={value.zone.zones} onChange={zones => setZone({ zones })} />
          <label style={e.field}>Zone aspect (blank = none)
            <input style={e.input} value={value.zone.aspect ?? ""} placeholder={`e.g. "Thick Mist"`}
              onChange={ev => setZone({ aspect: ev.target.value || null })} />
          </label>
          {value.zone.aspect && (
            <div style={e.row}>
              <div style={{ flex: 2 }}>
                <FormulaInput label="Free tags for the caster" value={value.zone.tags} onChange={tags => setZone({ tags })} />
              </div>
              <label style={e.field}>Tags
                <select style={e.select} value={value.zone.refresh}
                  onChange={ev => setZone({ refresh: ev.target.value as ZoneEffectDef["refresh"] })}>
                  <option value="once">given once</option>
                  <option value="round">refill every round</option>
                </select>
              </label>
            </div>
          )}

          {value.zone.border ? (
            <>
              <div style={e.row}>
                <label style={e.field}>Borders into / out of it
                  <select style={e.select} value={value.zone.borderMode}
                    onChange={ev => setZone({ borderMode: ev.target.value as ZoneEffectDef["borderMode"] })}>
                    <option value="atLeast">become at least…</option>
                    <option value="add">go up by…</option>
                  </select>
                </label>
                <label style={{ ...e.field, flex: "0 0 90px" }}>Cap
                  <input style={e.input} type="number" value={value.zone.borderCap ?? ""} placeholder="—"
                    onChange={ev => setZone({ borderCap: ev.target.value === "" ? null : parseInt(ev.target.value) || 0 })} />
                </label>
                <button style={e.remove} onClick={() => setZone({ border: null })}>✕</button>
              </div>
              <FormulaInput label="Border" value={value.zone.border} onChange={border => setZone({ border })} />
            </>
          ) : (
            <button style={{ ...e.add, alignSelf: "flex-start" }} onClick={() => setZone({ border: formula() })}>+ Raise borders (Wind Wall)</button>
          )}

          {value.zone.buffs.map((b, i) => (
            <div key={i} style={{ ...e.card, borderColor: b.negative ? "#3A2420" : "#2A3A34" }}>
              <div style={e.cardHead}>
                <select style={e.select} value={b.negative ? "neg" : "pos"} onChange={ev => setZoneBuff(i, { negative: ev.target.value === "neg" })}>
                  <option value="pos">Buff (+)</option>
                  <option value="neg">Debuff (−)</option>
                </select>
                <select style={e.select} value={b.element !== null ? "element" : "skills"}
                  onChange={ev => setZoneBuff(i, ev.target.value === "element" ? { element: "Fire", skills: [] } : { element: null })}>
                  <option value="skills">to skills</option>
                  <option value="element">to an element</option>
                </select>
                <span style={e.muted}>for everyone inside</span>
                <button style={e.remove} onClick={() => value.zone && setZone({ buffs: value.zone.buffs.filter((_, j) => j !== i) })}>✕</button>
              </div>
              {b.element !== null ? (
                <label style={e.field}>Element
                  <select style={e.select} value={b.element} onChange={ev => setZoneBuff(i, { element: ev.target.value })}>
                    {ELEMENTS.map(el => <option key={el}>{el}</option>)}
                  </select>
                </label>
              ) : (
                <SkillList value={b.skills} onChange={skills => setZoneBuff(i, { skills })} skillNames={skillNames} />
              )}
              <FormulaInput label="Amount" value={b.formula} onChange={f => setZoneBuff(i, { formula: f })} />
            </div>
          ))}
          <div style={e.row}>
            <button style={e.add} onClick={() => value.zone && setZone({ buffs: [...value.zone.buffs, {
              skills: [], element: null, formula: formula(), negative: true, alt: null, altLabel: null, who: "zone",
            }] })}>+ Buff / debuff inside</button>
            {value.zone.buffs.length > 0 && (
              <label style={e.check}>
                <input type="checkbox" checked={value.zone.sparesCaster} onChange={ev => setZone({ sparesCaster: ev.target.checked })} />
                not the caster
              </label>
            )}
          </div>

          {value.zone.hazardStress ? (
            <div style={e.row}>
              <div style={{ flex: 1 }}>
                <FormulaInput label="Stress to everyone inside, end of each round (ignores armor)" value={value.zone.hazardStress}
                  onChange={hazardStress => setZone({ hazardStress })} />
              </div>
              <button style={e.remove} onClick={() => setZone({ hazardStress: null })}>✕</button>
            </div>
          ) : null}
          {value.zone.hazardAttack ? (
            <>
              <div style={e.row}>
                <div style={{ flex: 1 }}>
                  <FormulaInput label="Attack each round: level + …" value={value.zone.hazardAttack}
                    onChange={hazardAttack => setZone({ hazardAttack })} />
                </div>
                <button style={e.remove} onClick={() => setZone({ hazardAttack: null, hazardDefence: null })}>✕</button>
              </div>
              <label style={e.field}>Defended with (skill)
                <select style={e.select} value={value.zone.hazardDefence ?? ""} onChange={ev => setZone({ hazardDefence: ev.target.value || null })}>
                  <option value="">— undefended (TN 0) —</option>
                  {skillNames.map(n => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            </>
          ) : null}
          {(!value.zone.hazardStress || !value.zone.hazardAttack) && (
            <div style={e.row}>
              {!value.zone.hazardStress && (
                <button style={e.add} onClick={() => setZone({ hazardStress: formula() })}>+ Hazard: flat stress</button>
              )}
              {!value.zone.hazardAttack && (
                <button style={e.add} onClick={() => setZone({ hazardAttack: formula("flat", 0), hazardDefence: "Athletics" })}>+ Hazard: attack roll</button>
              )}
            </div>
          )}
          <span style={e.muted}>Cast on a zone in range; lasts the jutsu's Duration; hazards resolve at the end of each round.</span>
        </div>
      )}

      {value.construct && (
        <div style={e.card}>
          <div style={e.cardHead}>
            <span style={e.cardTitle}>Construct</span>
            <button style={e.remove} onClick={() => set({ construct: null })}>✕</button>
          </div>
          <div style={e.row}>
            <label style={e.field}>Kind
              <select style={e.select} value={value.construct.kind}
                onChange={ev => setCon({ kind: ev.target.value as ConstructDef["kind"] })}>
                <option value="barrier">barrier round the target (cast)</option>
                <option value="persistent">persistent — free to reuse while up (attack)</option>
              </select>
            </label>
            <label style={e.field}>Name (blank = jutsu name)
              <input style={e.input} value={value.construct.name ?? ""}
                onChange={ev => setCon({ name: ev.target.value || null })} />
            </label>
          </div>
          {value.construct.kind === "barrier" && (
            <>
              <span style={e.muted}>
                Durability (TN 10 × D, D stress boxes) comes from the Durability row of the spec sheet.
              </span>
              <label style={e.check}>
                <input type="checkbox" checked={value.construct.protectsCaster}
                  onChange={ev => setCon({ protectsCaster: ev.target.checked })} />
                Also shields the caster when in that zone
              </label>
              <label style={e.check}>
                <input type="checkbox" checked={value.construct.trapsTarget}
                  onChange={ev => setCon({ trapsTarget: ev.target.checked })} />
                Traps the target — it can't leave the zone until it breaks (Geode Coffin)
              </label>
            </>
          )}
        </div>
      )}

      <div style={e.addRow}>
        <button style={e.add} onClick={() => set({ buffs: [...value.buffs, {
          skills: [], element: null, formula: formula(), negative: false, alt: null, altLabel: null, who: "target",
        }] })}>+ Buff / debuff</button>
        {!value.powerUp && (
          <button style={e.add} onClick={() => set({ powerUp: {
            aspect: "", tags: formula(), maxPerRoll: 1, skills: [], refresh: "once", share: "self", zoneBound: false,
          } })}>+ Power-up aspect</button>
        )}
        {!value.armor && (
          <button style={e.add} onClick={() => set({ armor: { rating: formula(), ablative: true, energy: false } })}>+ Armor</button>
        )}
        {!value.initiative && (
          <button style={e.add} onClick={() => set({ initiative: formula() })}>+ Initiative</button>
        )}
        {!value.movement && (
          <button style={e.add} onClick={() => set({ movement: { who: "self", zones: formula(), ignoreBorder: null, straight: false } })}>+ Movement</button>
        )}
        {!value.zone && (
          <button style={e.add} onClick={() => set({ zone: {
            zones: formula("flat"), aspect: null, tags: formula(), refresh: "once", border: null, borderMode: "atLeast",
            borderCap: null, buffs: [], sparesCaster: false, hazardStress: null, hazardAttack: null, hazardDefence: null,
          } })}>+ Zone effect</button>
        )}
        {!value.construct && (
          <button style={e.add} onClick={() => set({ construct: {
            kind: "barrier", name: null, protectsCaster: true, trapsTarget: false,
          } })}>+ Construct</button>
        )}
      </div>
    </div>
  );
}

export function FormulaInput({ label, value, onChange, allowArmor = false }: {
  label: string; value: EffectFormula; onChange: (f: EffectFormula) => void; allowArmor?: boolean;
}) {
  return (
    <div style={e.row}>
      <label style={e.field}>{label}
        <select style={e.select} value={value.kind} onChange={ev => onChange({ ...value, kind: ev.target.value as EffectFormula["kind"] })}>
          <option value="effect">k × Effect</option>
          <option value="level">level ÷ k</option>
          <option value="ab">k × AB (of the level)</option>
          <option value="flat">flat k</option>
          {(allowArmor || value.kind === "armor") && <option value="armor">k × current armor</option>}
        </select>
      </label>
      <label style={{ ...e.field, flex: "0 0 70px" }}>k
        <input style={e.input} type="number" step="any" value={value.k}
          onChange={ev => onChange({ ...value, k: parseFloat(ev.target.value) || 0 })} />
      </label>
      <label style={{ ...e.field, flex: "0 0 90px" }}>Round
        <select style={e.select} value={value.round} onChange={ev => onChange({ ...value, round: ev.target.value as EffectFormula["round"] })}>
          <option value="up">up</option>
          <option value="down">down</option>
        </select>
      </label>
    </div>
  );
}

export function SkillList({ value, onChange, skillNames }: { value: string[]; onChange: (v: string[]) => void; skillNames: string[] }) {
  return (
    <div style={e.chips}>
      {value.map(t => (
        <span key={t} style={e.chip}>
          {describeSkills([t])}
          <button style={e.chipX} onClick={() => onChange(value.filter(x => x !== t))}>✕</button>
        </span>
      ))}
      <select style={{ ...e.select, width: "auto" }} value=""
        onChange={ev => { if (ev.target.value && !value.includes(ev.target.value)) onChange([...value, ev.target.value]); }}>
        <option value="">+ add skill / group</option>
        <optgroup label="Groups">
          {SKILL_GROUPS.map(g => <option key={g.token} value={g.token}>{g.label}</option>)}
        </optgroup>
        <optgroup label="Skills">
          {skillNames.map(n => <option key={n} value={n}>{n}</option>)}
        </optgroup>
      </select>
    </div>
  );
}

const mono = "'IBM Plex Mono', monospace";
const cond = "'Barlow Condensed', sans-serif";

const e: Record<string, React.CSSProperties> = {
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
