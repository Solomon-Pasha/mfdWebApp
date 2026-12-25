// ---------------------------------------------------------------------------
// features/combat/dialogs/ObjectAttackDialog.tsx
// Attack a scene object (door, vase, crate) with one of the active unit's
// attack abilities (rules: Combat → Attacking Objects). The object rolls no
// defence: the attack beats its Durability (its TN). A hit puts shifts +
// Weapon stress on its track; stress past the track destroys it. Built from
// the same pieces as AttackDialog (DialogFrame, EffectPicker, AdvOptions,
// InvokePicker, ConsequencePicker); the server does the checks and the roll.
// ---------------------------------------------------------------------------

import { errorText } from "../../../shared/api";
import { useEffect, useMemo, useState } from "react";
import {
  cpAt, clampEffect, groupAbilities, inRange, itemKey, itemName, rangeAt, rangeText, refOf, type AbilityItem,
} from "../lib/abilities";
import type { ActiveConstruct, CombatAspect, CombatEntity, CombatSession, CombatZone, EntityAbilities } from "../lib/types";
import { activeEntityOf, zoneDistance, zoneOf } from "../lib/zones";
import { useUnitAbilities } from "../hooks/useAbilities";
import type { AbilityLoader } from "../hooks/useAbilities";
import AdvOptions from "../panels/AdvOptions";
import ConsequencePicker from "../panels/ConsequencePicker";
import InvokePicker, { cyclePick, invokeOptions, invokeTotals, type InvokePicks, type InvokeRef } from "../panels/InvokePicker";
import DialogFrame, { EffectPicker, dialogStyles } from "./DialogFrame";
import { mayAttackObject, objectAttackState, objectGoneText, objectToShow, resetForAbility } from "../lib/objectAttack";

export interface ObjectAttackBody {
  ability: { kind: "skill" | "jutsu"; name?: string; jutsuId?: number };
  constructId: string;
  effect: number;
  attackerModifier: number;
  elementSource: boolean;
  reflexive: boolean;
  condition: boolean;
  attackerInvokes: InvokeRef[];
  attackerConsequences: string[];
}

export interface ObjectAttackResult {
  attacker: CombatEntity;
  total: number;
  tn: number;
  hit: boolean;
  shifts: number;
  stress: number;
  broken: boolean;
  summary: string;
}

interface Props {
  attacker: CombatEntity;
  /** The object as it stands now, or null once it is gone from the board. */
  object: ActiveConstruct | null;
  /** The object as the dialog opened (or last saw it): shown once it's gone. */
  snapshot: ActiveConstruct;
  /** Zone the object is in, and the attacker's zone (for the range). */
  objectZone: CombatZone | null;
  attackerZone: CombatZone | null;
  distance: number;
  /** Not the attacker's turn: the action is reflexive. */
  reflexive: boolean;
  /** Aspects that can be invoked besides the unit's own. */
  sceneAspects: CombatAspect[];
  abilities: AbilityLoader;
  onRoll: (body: ObjectAttackBody) => Promise<ObjectAttackResult>;
  onClose: () => void;
}

const d = dialogStyles;

export default function ObjectAttackDialog({
  attacker, object: live, snapshot, objectZone, attackerZone, distance, reflexive, sceneAspects, abilities, onRoll, onClose,
}: Props) {
  const object = objectToShow(live, snapshot);
  const loaded = useUnitAbilities(abilities, attacker.id);
  const items: AbilityItem[] = useMemo(
    () => (loaded.data ? groupAbilities(loaded.data as EntityAbilities).groups.attack.filter(i => i.profile.canAttack) : []),
    [loaded.data]);

  const [pick, setPick] = useState<string | null>(null);
  const item = items.find(i => itemKey(i) === pick) ?? items[0] ?? null;
  const p = item?.profile ?? null;
  const isJutsu = item?.kind === "jutsu";

  const [effectPick, setEffect] = useState(p?.minEffect ?? 1);
  const effect = p ? clampEffect(p, effectPick) : 1;
  const [atkMod, setAtkMod] = useState("0");
  const [source, setSource] = useState(false);
  const [condition, setCondition] = useState(false);
  const [atkPicks, setAtkPicks] = useState<InvokePicks>(new Map());
  const [atkConseq, setAtkConseq] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ObjectAttackResult | null>(null);
  // A roll has started (or finished): a gone object then counts as broken by it
  const rollStarted = busy || result !== null;
  const state = objectAttackState(live !== null, rollStarted);
  const goneText = objectGoneText(state, object.name);

  // Invokes: the object has no aspects of its own, so only the attacker's and the scene's
  const atkOptions = useMemo(
    () => (p ? invokeOptions(attacker, attacker, sceneAspects, [attackerZone, objectZone], p) : []),
    [attacker, sceneAspects, attackerZone, objectZone, p]);
  const atkInv = p ? invokeTotals(atkOptions, atkPicks, p.rank) : null;

  const range = p ? rangeAt(p, effect) : 0;
  const rangeOk = inRange(range, distance, false);
  const cp = p && isJutsu ? cpAt(p, effect, source) : 0;
  const chakraOk = cp <= attacker.chakraCurrent;
  const fateOk = (atkInv?.fp ?? 0) <= attacker.fatePoints;
  const canRoll = !!p && mayAttackObject(state, rollStarted, rangeOk && chakraOk && fateOk && !busy);

  // Switching ability resets what belonged to the old one (CP, range and invokes follow the new one)
  function switchAbility(key: string) {
    const next = items.find(i => itemKey(i) === key);
    if (!next) return;
    const reset = resetForAbility(next.profile, source);
    setPick(key);
    setEffect(reset.effect);
    setSource(reset.source);
    setCondition(reset.condition);
    setAtkPicks(new Map());
  }

  async function roll() {
    if (!item || !p) return;
    setBusy(true);
    setError(null);
    try {
      const res = await onRoll({
        ability: refOf(item),
        constructId: object.id,
        effect,
        attackerModifier: parseInt(atkMod, 10) || 0,
        elementSource: source,
        reflexive,
        condition,
        attackerInvokes: (atkInv?.chosen ?? []).map(o => o.ref),
        attackerConsequences: atkConseq,
      });
      setResult(res);
    } catch (err) {
      setError(errorText(err, "The attack failed."));
    } finally {
      setBusy(false);
    }
  }

  const boxes = object.boxes.map(b => (b ? "■" : "□")).join("");
  const stands = state === "live";

  return (
    <DialogFrame
      title={<>Attack {object.name}</>}
      label="Attack an object"
      onClose={onClose}
      tone="danger"
    >
      <div style={d.small}>
        <span style={d.muted}>
          TN {object.tn} (its Durability) · {object.boxes.length} stress box{object.boxes.length === 1 ? "" : "es"} {boxes}
          {objectZone ? ` · ${objectZone.label}` : ""}
          {!stands && !result ? " · gone" : ""}
        </span>
        <span style={d.muted}>Nobody defends. A hit puts shifts + Weapon stress on it; past the track it breaks.</span>
      </div>

      {goneText && <p style={d.warn}>{goneText}</p>}
      {loaded.error && <p style={d.error}>{loaded.error}</p>}
      {!loaded.data && !loaded.error && <p style={d.muted}>Loading {attacker.name}'s abilities…</p>}
      {loaded.data && items.length === 0 && <p style={d.warn}>{attacker.name} has no attack ability.</p>}

      {item && p && (
        <>
          <label style={d.label}>
            {attacker.name} attacks with
            <select style={d.select} value={itemKey(item)} onChange={e => switchAbility(e.target.value)}>
              {items.map(i => <option key={itemKey(i)} value={itemKey(i)}>{itemName(i)} ({i.profile.rank})</option>)}
            </select>
          </label>

          {isJutsu && (
            <EffectPicker profile={p} effect={effect} onChange={setEffect} source={source} who={attacker} cost={cp} />
          )}

          <AdvOptions profile={p} effect={effect} reflexive={reflexive} source={source} onSource={setSource}
            condition={condition} onCondition={setCondition} />

          <label style={d.label}>
            Modifier
            <input style={d.input} value={atkMod} onChange={e => setAtkMod(e.target.value)} />
          </label>

          {atkInv && atkOptions.length > 0 && (
            <InvokePicker roller={attacker} options={atkOptions} picked={atkPicks} rank={p.rank}
              onToggle={o => setAtkPicks(prev => cyclePick(prev, o))} />
          )}

          <ConsequencePicker roller={attacker} rank={p.rank} picked={atkConseq} onChange={setAtkConseq} />

          {stands && !rangeOk && <p style={d.warn}>{object.name} is out of range for {itemName(item)} ({rangeText(range)}).</p>}
          {stands && !chakraOk && <p style={d.warn}>Needs {cp} CP; {attacker.name} has {attacker.chakraCurrent}.</p>}
        </>
      )}

      {error && <p style={d.error}>{error}</p>}

      {result && (
        <div style={d.result}>
          <p style={d.rollLine}>
            <span style={d.rollWho}>{attacker.name}</span>
            <span>{result.total} vs TN {result.tn} → {result.hit ? "hit" : "miss"}</span>
          </p>
          <p style={d.summary}>{result.summary}</p>
        </div>
      )}

      <div style={d.footer}>
        {!result ? (
          <>
            <button style={d.secondary} onClick={onClose}>Cancel</button>
            <button style={{ ...d.primary, ...(canRoll ? {} : d.disabled) }} disabled={!canRoll} onClick={roll}>
              {busy ? "Rolling…" : "Attack"}
            </button>
          </>
        ) : (
          <button style={d.primary} onClick={onClose}>Done</button>
        )}
      </div>
    </DialogFrame>
  );
}

/** Opens the object attack for an attacker and an object on the board: works
 *  out the zones, the distance and whether it's off-turn from the session. */
export function ObjectAttackFor({ session, objectId, attackerId, abilities, submit, onClose }: {
  session: CombatSession;
  objectId: string;
  attackerId: string;
  abilities: AbilityLoader;
  /** Posts to the combat API; refusals are thrown for the dialog to show. */
  submit: <T>(path: string, body: unknown) => Promise<T>;
  onClose: () => void;
}) {
  const live = session.constructs?.find(c => c.id === objectId) ?? null;
  // The last sight of the object: kept when a roll breaks it, so the result stays
  const [snapshot, setSnapshot] = useState<ActiveConstruct | null>(live);
  useEffect(() => { if (live) setSnapshot(live); }, [live]);

  const attacker = session.entities[attackerId];
  if (!attacker || !snapshot) return null;
  const from = zoneOf(session.zones, attacker.id) ?? null;
  const to = session.zones.find(z => z.id === snapshot.zoneId) ?? null;
  const distance = from && to ? zoneDistance(from, to, session.zones) : 0;
  return (
    <ObjectAttackDialog
      attacker={attacker}
      object={live}
      snapshot={snapshot}
      objectZone={to}
      attackerZone={from}
      distance={distance}
      reflexive={activeEntityOf(session) !== attacker.id}
      sceneAspects={session.sceneAspects}
      abilities={abilities}
      onRoll={body => submit<ObjectAttackResult>(`/entities/${attacker.id}/attack-object`, body)}
      onClose={onClose}
    />
  );
}
