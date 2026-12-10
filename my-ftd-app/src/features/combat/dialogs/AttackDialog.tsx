// ---------------------------------------------------------------------------
// features/combat/dialogs/AttackDialog.tsx
// Rolls an Attack or Maneuver from one unit at another (rules: Attack,
// Maneuver, Shifts and Stress).
//
// Before rolling the GM picks:
//   • the jutsu's Effect (cost and, for scaling jutsu, range change with it)
//   • the target's defence — only abilities whose def:* tags match the
//     attack kind are offered (plus melee skills against a same-zone ranged
//     attack, and "Undefended" = TN 0)
//   • aspect invokes for each side (InvokePicker: +AB each, free tag or
//     1 FP) — the defender only when it actually rolls
//   • which consequences hurt each side's roll (ConsequencePicker:
//     −½ / −1 / −2 × AB), other modifiers, Weapon rating, and for
//     maneuvers the aspect to place
// The result shows each roll itemised (RollDetail.breakdown), as logged.
// The server re-checks all of this, rolls 4dF for both sides and applies
// the result. Stress that overflows a track can be resolved from here.
// Movement jutsu that move their target (Great Breakthrough) ask where a
// hit pushes it; a barrier round the target (Whirlwind Barrier) takes the
// hit instead (TN 10 × Durability); a persistent jutsu (Water Whip) costs
// no CP while it is up. The server re-checks all of it.
// ---------------------------------------------------------------------------

import { useEffect, useMemo, useState } from "react";
import {
  ab, advRollMods, buffTotal, clampEffect, cpAt, defenceOptions, effectLevels, inRange, itemKey, itemName, moveReach, rangeAt, rangeText, refOf, weaponAt,
  type AbilityItem,
} from "../lib/abilities";
import type {
  ActiveConstruct, AttackResult, CombatAspect, CombatEntity, CombatZone, EntityAbilities, RollDetail,
} from "../lib/types";
import AdvOptions from "../panels/AdvOptions";
import ConsequencePicker from "../panels/ConsequencePicker";
import InvokePicker, { cyclePick, invokeOptions, invokeTotals, type InvokeOption, type InvokePicks, type InvokeRef } from "../panels/InvokePicker";

export interface AttackRequestBody {
  ability: { kind: "skill" | "jutsu"; name?: string; jutsuId?: number };
  targetEntityId: string;
  maneuver: boolean;
  effect: number;
  defence: { kind: "skill" | "jutsu"; name?: string; jutsuId?: number } | null;
  attackerModifier: number;
  defenderModifier: number;
  weapon: number | null;
  stressCap: number | null;
  aspectText: string | null;
  aspectFragile: boolean;
  reflexive: boolean;
  /** Elemental source nearby (Elemental Requirement / −10 strain). */
  elementSource: boolean;
  /** GM: a conditional attack bonus / malus applies. */
  condition: boolean;
  /** Movement "target" jutsu: where a hit pushes the target. */
  pushZoneId?: string | null;
  attackerInvokes: InvokeRef[];
  defenderInvokes: InvokeRef[];
  /** Consequence ids the GM rules hurt each side's roll. */
  attackerConsequences?: string[];
  defenderConsequences?: string[];
}

interface AttackDialogProps {
  attacker: CombatEntity;
  target: CombatEntity;
  item: AbilityItem;
  maneuver: boolean;
  /** Zones between the two units (N/E/S/W steps). */
  distance: number;
  sameZone: boolean;
  /** Not the attacker's turn: the action is reflexive. */
  reflexive: boolean;
  targetAbilities: EntityAbilities | null;
  targetAbilitiesError: string | null;
  /** Aspects that can be invoked besides the two units' own. */
  sceneAspects: CombatAspect[];
  attackerZone: CombatZone | null;
  targetZone: CombatZone | null;
  /** Every zone (push reach). */
  zones?: CombatZone[];
  /** Constructs on the board (barriers, persistent jutsu). */
  constructs?: ActiveConstruct[];
  onRoll: (body: AttackRequestBody) => Promise<AttackResult>;
  onResolveStress: (entityId: string) => void;
  onClose: () => void;
}

const UNDEFENDED = "__none__";

export default function AttackDialog({
  attacker, target, item, maneuver, distance, sameZone, reflexive,
  targetAbilities, targetAbilitiesError, sceneAspects, attackerZone, targetZone,
  onRoll, onResolveStress, onClose, zones = [], constructs = [],
}: AttackDialogProps) {
  const p = item.profile;
  const isJutsu = item.kind === "jutsu";
  const ambush = p.attackKinds.includes("Ambush");

  const [effectPick, setEffect] = useState(p.minEffect ?? 1);
  const effect = clampEffect(p, effectPick);
  const [defKey, setDefKey] = useState<string | null>(null);
  const [atkMod, setAtkMod] = useState("0");
  const [defMod, setDefMod] = useState("0");
  const [weapon, setWeapon] = useState<string>("");
  const [cap, setCap] = useState("");
  const [aspectText, setAspectText] = useState(ambush ? "Flat-Footed" : "");
  const [fragile, setFragile] = useState(ambush);
  const [source, setSource] = useState(false);
  const [condition, setCondition] = useState(false);
  const [pushTo, setPushTo] = useState("");
  // "Creates Aspect" attacks place an aspect on a hit, like a maneuver
  const placesAspect = maneuver || !!p.adv?.createsAspect;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AttackResult | null>(null);
  const [atkPicks, setAtkPicks] = useState<InvokePicks>(new Map());
  const [defPicks, setDefPicks] = useState<InvokePicks>(new Map());
  const [atkConseq, setAtkConseq] = useState<string[]>([]);
  const [defConseq, setDefConseq] = useState<string[]>([]);

  const toggle = (set: React.Dispatch<React.SetStateAction<InvokePicks>>) => (o: InvokeOption) =>
    set(prev => cyclePick(prev, o));

  const options = useMemo(
    () => (targetAbilities ? defenceOptions(targetAbilities, p, sameZone) : []),
    [targetAbilities, p, sameZone]);

  // Default to the target's best defence once it loads
  useEffect(() => {
    if (defKey === null && targetAbilities)
      setDefKey(options.length ? itemKey(options[0].item) : UNDEFENDED);
  }, [defKey, options, targetAbilities]);

  // Esc closes
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const isSelf = attacker.id === target.id;
  const range = rangeAt(p, effect);
  const rangeOk = inRange(range, distance, isSelf);
  // Persistent jutsu already up: no CP (server: alreadyUp)
  const persistentUp = isJutsu && p.effects?.construct?.kind === "persistent"
    && constructs.some(c => c.kind === "persistent" && c.casterId === attacker.id && c.jutsuId === (item.kind === "jutsu" ? item.jutsu.jutsuId : null));
  const cp = isJutsu && !persistentUp ? cpAt(p, effect, source) : 0;
  // A barrier round the target takes the hit (server: BarrierFor)
  const barrier = constructs.find(c => c.kind === "barrier" && c.zoneId === targetZone?.id
    && c.protectedIds.includes(target.id) && !c.protectedIds.includes(attacker.id) && c.casterId !== attacker.id) ?? null;
  // Push on hit (movement who = target)
  const pushDef = p.effects?.movement?.who === "target" ? p.effects.movement : null;
  const pushOptions = pushDef && targetZone && !maneuver
    ? moveReach(zones, targetZone, p, pushDef, effect).filter(z => z.id !== targetZone.id) : [];
  const chakraOk = cp <= attacker.chakraCurrent;
  const defaultWeapon = weaponAt(p, effect) + (isJutsu && !maneuver ? effect : 0);
  const chosen = options.find(o => itemKey(o.item) === defKey) ?? null;
  const counters = !!chosen && chosen.meleeExchange && !p.noCounter && !maneuver && !target.isFullDefense;
  // Buffs on each side (strongest buff + every debuff) — the server adds the same
  const atkBuff = buffTotal(attacker, p);
  const defBuff = chosen ? buffTotal(target, chosen.item.profile) : null;
  // Block Bonus rows on the defending jutsu (server: AdvRollMods)
  const defAdv = chosen ? advRollMods(chosen.item.profile.adv?.defenceMods, chosen.item.profile.minEffect ?? 1, chosen.item.profile.rank, false) : null;
  const chosenProfile = chosen?.item.profile ?? null;
  const atkOptions = useMemo(
    () => invokeOptions(attacker, target, sceneAspects, [attackerZone, targetZone], p),
    [attacker, target, sceneAspects, attackerZone, targetZone, p]);
  const defOptions = useMemo(
    () => invokeOptions(target, attacker, sceneAspects, [attackerZone, targetZone], chosenProfile),
    [attacker, target, sceneAspects, attackerZone, targetZone, chosenProfile]);
  const atkInv = invokeTotals(atkOptions, atkPicks, p.rank);
  const defInv = invokeTotals(defOptions, chosen ? defPicks : new Map(), chosen?.item.profile.rank ?? 0);
  const fateOk = atkInv.fp <= attacker.fatePoints && defInv.fp <= target.fatePoints;
  const canRoll = !busy && !result && rangeOk && chakraOk && fateOk && defKey !== null;

  async function roll() {
    setBusy(true);
    setError(null);
    try {
      const res = await onRoll({
        ability: refOf(item),
        targetEntityId: target.id,
        maneuver,
        effect,
        defence: chosen ? refOf(chosen.item) : null,
        attackerModifier: parseInt(atkMod) || 0,
        defenderModifier: parseInt(defMod) || 0,
        weapon: weapon.trim() === "" ? null : parseInt(weapon) || 0,
        stressCap: cap.trim() === "" ? null : Math.max(0, parseInt(cap) || 0),
        aspectText: placesAspect ? aspectText.trim() || null : null,
        aspectFragile: fragile,
        reflexive,
        elementSource: source,
        condition,
        pushZoneId: pushOptions.some(z => z.id === pushTo) ? pushTo : null,
        attackerInvokes: atkInv.chosen.map(o => o.ref),
        defenderInvokes: defInv.chosen.map(o => o.ref),
        attackerConsequences: atkConseq,
        defenderConsequences: chosen ? defConseq : [],
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The roll failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={d.backdrop} onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={d.dialog} role="dialog" aria-label={`${maneuver ? "Maneuver" : "Attack"} roll`}>
        <div style={d.header}>
          <span style={d.title}>
            {maneuver ? "Maneuver" : "Attack"}: {attacker.name} → {target.name}
          </span>
          <button style={d.close} onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div style={d.abilityLine}>
          <span style={d.abilityName}>{itemName(item)}</span>
          <span style={d.muted}>
            rolls {isJutsu ? `Lv ${p.rank}` : p.rank} · {p.attackKinds.join("/")} · {p.action}
            {reflexive ? " · reflexive" : ""}
          </span>
          {atkBuff.parts.length > 0 && <span style={d.buffLine}>buffs: {atkBuff.parts.join(", ")}</span>}
        </div>

        <div style={{ ...d.check, color: rangeOk ? "#5CA88A" : "#D94A4A" }}>
          {rangeOk ? "✓" : "✕"} {isSelf ? "Self" : `${distance} zone${distance === 1 ? "" : "s"} away`} — range: {rangeText(range)}
        </div>

        {!result && (
          <>
            {isJutsu && (
              <label style={d.label}>
                Effect
                <select style={d.select} value={effect} disabled={!!p.adv?.staticEffect}
                  onChange={e => setEffect(parseInt(e.target.value))}>
                  {effectLevels(p).map(lv => (
                    <option key={lv} value={lv}>
                      {lv} — {cpAt(p, lv, source)} CP{p.rangeByEffect?.length ? ` · ${rangeText(rangeAt(p, lv))}` : ""}
                    </option>
                  ))}
                </select>
                <span style={{ ...d.muted, color: chakraOk ? undefined : "#D94A4A" }}>
                  {attacker.name} has {attacker.chakraCurrent} CP{chakraOk ? "" : " — not enough"}
                </span>
              </label>
            )}

            <label style={d.label}>
              {target.name} defends with
              {targetAbilitiesError && <span style={d.error}>{targetAbilitiesError}</span>}
              {!targetAbilities && !targetAbilitiesError && <span style={d.muted}>Loading…</span>}
              {targetAbilities && (
                <select style={d.select} value={defKey ?? ""} onChange={e => setDefKey(e.target.value)}>
                  {options.map(o => (
                    <option key={itemKey(o.item)} value={itemKey(o.item)}>
                      {itemName(o.item)} ({o.item.profile.rank}
                      {target.isFullDefense ? ` +${ab(o.item.profile.rank)} full def.` : ""}
                      {(() => { const b = buffTotal(target, o.item.profile); return b.total ? ` ${b.total > 0 ? "+" : ""}${b.total} buffs` : ""; })()})
                      {o.meleeExchange && !p.noCounter && !maneuver && !target.isFullDefense ? " — counterattacks" : ""}
                      {o.item.kind === "jutsu" && o.item.profile.cpPerEffect.length ? ` — ${cpAt(o.item.profile, o.item.profile.minEffect ?? 1)} CP` : ""}
                    </option>
                  ))}
                  <option value={UNDEFENDED}>Undefended (TN 0)</option>
                </select>
              )}
              {targetAbilities && options.length === 0 && (
                <span style={d.warn}>
                  Nothing {target.name} has can be rolled against a {p.attackKinds.join("/")} attack.
                </span>
              )}
              {defBuff && defBuff.parts.length > 0 && <span style={d.buffLine}>buffs: {defBuff.parts.join(", ")}</span>}
              {defAdv && defAdv.parts.length > 0 && <span style={d.buffLine}>{defAdv.parts.join(", ")}</span>}
              {counters && (
                <span style={d.muted}>If {attacker.name} rolls lower, {target.name} counterattacks.</span>
              )}
            </label>

            <InvokePicker
              roller={attacker}
              options={atkOptions}
              picked={atkPicks}
              rank={p.rank}
              onToggle={toggle(setAtkPicks)}
            />
            {chosen && (
              <InvokePicker
                roller={target}
                options={defOptions}
                picked={defPicks}
                rank={chosen.item.profile.rank}
                onToggle={toggle(setDefPicks)}
              />
            )}
            <ConsequencePicker roller={attacker} rank={p.rank} picked={atkConseq} onChange={setAtkConseq} />
            {chosen && (
              <ConsequencePicker roller={target} rank={chosen.item.profile.rank} picked={defConseq} onChange={setDefConseq} />
            )}

            <div style={d.grid}>
              <label style={d.small}>
                {attacker.name} mod
                <input style={d.input} value={atkMod} onChange={e => setAtkMod(e.target.value)} inputMode="numeric" />
              </label>
              <label style={d.small}>
                {target.name} mod
                <input style={d.input} value={defMod} onChange={e => setDefMod(e.target.value)} inputMode="numeric" />
              </label>
              {!maneuver && (
                <>
                  <label style={d.small} title="Extra shifts on a hit. Weapon ratings don't stack — use the highest.">
                    Weapon
                    <input style={d.input} value={weapon} placeholder={String(defaultWeapon)}
                      onChange={e => setWeapon(e.target.value)} inputMode="numeric" />
                  </label>
                  <label style={d.small} title="Pull punches: inflict at most this much stress.">
                    Max stress
                    <input style={d.input} value={cap} placeholder="—"
                      onChange={e => setCap(e.target.value)} inputMode="numeric" />
                  </label>
                </>
              )}
            </div>

            {isJutsu && (
              <AdvOptions profile={p} effect={effect} reflexive={reflexive}
                source={source} onSource={setSource} condition={condition} onCondition={setCondition} />
            )}

            {persistentUp && <span style={d.muted}>{p.name} is already up — no CP this time.</span>}
            {barrier && (
              <span style={d.warn}>
                {target.name} is inside {barrier.name}: the attack hits the barrier (TN {barrier.tn}, {barrier.boxes.filter(b => !b).length}/{barrier.boxes.length} boxes left), not {target.name}.
              </span>
            )}
            {pushDef && !maneuver && (
              <label style={d.label}>
                On a hit, push {target.name} to
                <select style={d.input} value={pushTo} onChange={e => setPushTo(e.target.value)}>
                  <option value="">— stay put —</option>
                  {pushOptions.map(z => <option key={z.id} value={z.id}>{z.label}</option>)}
                </select>
              </label>
            )}

            {placesAspect && (
              <label style={d.label}>
                Aspect to place on {target.name}{!maneuver ? " if it hits (Creates Aspect)" : ""}
                <input style={d.input} value={aspectText} placeholder={`e.g. "Temporarily Blind"`}
                  onChange={e => setAspectText(e.target.value)} />
                <span style={d.inline}>
                  <input type="checkbox" checked={fragile} onChange={e => setFragile(e.target.checked)} />
                  <span style={d.muted}>Fragile (gone at end of round)</span>
                </span>
              </label>
            )}
          </>
        )}

        {error && <p style={d.error}>{error}</p>}

        {result && (
          <div style={d.result}>
            <RollLine roll={result.attacker} who={attacker.name} />
            {result.defender
              ? <RollLine roll={result.defender} who={target.name} />
              : <div style={d.rollLine}><span style={d.rollWho}>{target.name}</span><span>undefended — TN 0</span></div>}
            <div style={{ ...d.outcome, color: result.hit ? "#E8C27A" : "#8CB4D9" }}>
              {result.hit ? "Hit" : "Miss"} by {Math.abs(result.attacker.total - (result.defender?.total ?? 0))}
              {" "}→ {result.shifts} shift{result.shifts === 1 ? "" : "s"}
              {!result.maneuver && result.hit && result.weapon ? ` + Weapon:${result.weapon}` : ""}
              {result.armorBlocked ? ` − ${result.armorName ?? "armor"} ${result.armorBlocked}` : ""}
            </div>
            <p style={d.summary}>{result.summary.split(". ").slice(1).join(". ") || result.summary}</p>
            {result.barrier && <p style={d.summary}>Barrier: {result.barrier}</p>}
            {result.pushedTo && <p style={d.summary}>{target.name} pushed to {result.pushedTo}.</p>}
            {result.targetOverflow && (
              <button style={d.secondary} onClick={() => onResolveStress(target.id)}>
                Resolve {target.name}'s stress…
              </button>
            )}
            {result.attackerOverflow && (
              <button style={d.secondary} onClick={() => onResolveStress(attacker.id)}>
                Resolve {attacker.name}'s stress…
              </button>
            )}
          </div>
        )}

        <div style={d.footer}>
          {!result ? (
            <>
              <span style={d.muted}>
                {isJutsu ? `${cp} CP · ` : ""}1 {p.action}
              </span>
              <button style={{ ...d.primary, ...(canRoll ? {} : d.disabled) }} disabled={!canRoll} onClick={roll}>
                {busy ? "Rolling…" : "Roll"}
              </button>
            </>
          ) : (
            <button style={d.primary} onClick={onClose}>Done</button>
          )}
        </div>
      </div>
    </div>
  );
}

export function RollLine({ roll, who }: { roll: RollDetail; who: string }) {
  return (
    <>
      <div style={d.rollLine}>
        <span style={d.rollWho}>{who}</span>
        <span>
          {roll.name} {roll.rank} [{roll.dice.map(x => (x > 0 ? `+${x}` : `${x}`)).join(" ")}]
          {roll.modifier ? ` ${roll.modifier > 0 ? "+" : ""}${roll.modifier}` : ""}
        </span>
        <b style={d.rollTotal}>{roll.total}</b>
      </div>
      {roll.breakdown && <div style={d.invokeLine}>{roll.breakdown}</div>}
      {roll.invokes?.length > 0 && (
        <div style={d.invokeLine}>invoked {roll.invokes.join(", ")}</div>
      )}
      {roll.buff && <div style={d.invokeLine}>buff {roll.buff}</div>}
    </>
  );
}

const mono = "'IBM Plex Mono', monospace";
const cond = "'Barlow Condensed', sans-serif";

const d: Record<string, React.CSSProperties> = {
  backdrop: {
    position: "fixed", inset: 0, background: "rgba(10, 10, 12, 0.45)", zIndex: 300,
    display: "flex", alignItems: "center", justifyContent: "center",
  },
  dialog: {
    width: "380px", maxWidth: "calc(100vw - 32px)", maxHeight: "86vh", overflowY: "auto",
    display: "flex", flexDirection: "column", gap: "0.55rem",
    background: "#1C1C22", border: "1px solid #3A3A40", borderRadius: "6px", padding: "0.9rem",
    boxShadow: "0 12px 32px rgba(0,0,0,0.6)", fontFamily: "'IBM Plex Sans', sans-serif", color: "#E8E3D3",
  },
  header: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" },
  title: { fontFamily: cond, fontSize: "19px" },
  close: {
    background: "transparent", border: "1px solid #3A3A40", borderRadius: "3px", color: "#8C8A7E",
    cursor: "pointer", fontSize: "12px", padding: "2px 5px",
  },
  abilityLine: { display: "flex", flexDirection: "column" },
  abilityName: { fontFamily: cond, fontSize: "16px", color: "#D9774A" },
  buffLine: { fontFamily: mono, fontSize: "11px", color: "#5CA88A" },
  check: { fontFamily: mono, fontSize: "11px" },
  label: { display: "flex", flexDirection: "column", gap: "0.25rem", fontFamily: cond, fontSize: "13px", color: "#8C8A7E" },
  small: { display: "flex", flexDirection: "column", gap: "0.2rem", fontFamily: cond, fontSize: "12px", color: "#8C8A7E" },
  grid: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.4rem" },
  select: {
    background: "#15151A", border: "1px solid #3A3A40", borderRadius: "4px", color: "#E8E3D3",
    fontSize: "13px", padding: "0.35rem 0.45rem",
  },
  input: {
    background: "#15151A", border: "1px solid #3A3A40", borderRadius: "4px", color: "#E8E3D3",
    fontSize: "13px", padding: "0.3rem 0.45rem", minWidth: 0,
  },
  inline: { display: "flex", alignItems: "center", gap: "0.35rem" },
  muted: { fontFamily: mono, fontSize: "10px", color: "#5C5A50" },
  warn: { fontSize: "12px", color: "#D9A44A" },
  error: { fontSize: "12px", color: "#D4564E", margin: 0 },
  result: {
    display: "flex", flexDirection: "column", gap: "4px", padding: "8px",
    border: "1px solid #3A3A40", borderRadius: "4px", background: "#18181D",
  },
  rollLine: { display: "flex", alignItems: "baseline", gap: "0.5rem", fontFamily: mono, fontSize: "11px", color: "#B8B3A3" },
  rollWho: { fontFamily: cond, fontSize: "14px", color: "#E8E3D3", minWidth: "70px" },
  invokeLine: { fontFamily: mono, fontSize: "10px", color: "#B08D57", paddingLeft: "78px" },
  rollTotal: { marginLeft: "auto", fontSize: "14px", color: "#E8E3D3" },
  outcome: { fontFamily: cond, fontSize: "17px" },
  summary: { fontSize: "13px", margin: 0, color: "#E8E3D3" },
  footer: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem" },
  primary: {
    background: "#B08D57", color: "#15151A", border: "none", borderRadius: "4px",
    padding: "0.5rem 1.1rem", fontFamily: cond, fontSize: "15px", cursor: "pointer", marginLeft: "auto",
  },
  secondary: {
    background: "transparent", color: "#D94A4A", border: "1px solid #5A2420", borderRadius: "4px",
    padding: "0.35rem 0.6rem", fontFamily: cond, fontSize: "14px", cursor: "pointer", alignSelf: "flex-start",
  },
  disabled: { opacity: 0.45, cursor: "default" },
};

export const attackDialogStyles = d;
