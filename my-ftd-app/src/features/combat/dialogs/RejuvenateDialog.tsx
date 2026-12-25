// ---------------------------------------------------------------------------
// features/combat/dialogs/RejuvenateDialog.tsx
// Rapid Rejuvenation (known-jutsu.md): a Standard action on your turn that
// heals an ally in melee range. Medical Ninjutsu vs TN 10 × the ally's
// physical stress; nobody defends. Shifts of success lower the ally's stress
// one step at a time (a step from s to s−1 costs s shifts). If the ally's
// turn is still to come it loses its Standard for the round, whatever the
// roll gives. The server re-checks everything (POST .../rejuvenate).
// ---------------------------------------------------------------------------

import { useMemo, useState } from "react";
import { errorText } from "../../../shared/api";
import { itemName, refOf, type AbilityItem } from "../lib/abilities";
import type { AbilitySkill, CombatEntity, CombatSession } from "../lib/types";
import { rejuvenationTn, type RejuvenateBody, type RejuvenateResult } from "../lib/rejuvenation";
import { zoneOf } from "../lib/zones";
import ConsequencePicker from "../panels/ConsequencePicker";
import InvokePicker, { cyclePick, invokeOptions, invokeTotals, type InvokePicks } from "../panels/InvokePicker";
import DialogFrame, { dialogStyles as d } from "./DialogFrame";

interface Props {
  session: CombatSession;
  healer: CombatEntity;
  target: CombatEntity;
  item: AbilityItem;
  /** The healer's Medical Ninjutsu skill (the roll), when loaded. */
  medical: AbilitySkill | null;
  onHeal: (body: RejuvenateBody) => Promise<RejuvenateResult>;
  onClose: () => void;
}

export default function RejuvenateDialog({ session, healer, target, item, medical, onHeal, onClose }: Props) {
  const [modifier, setModifier] = useState(0);
  const [picks, setPicks] = useState<InvokePicks>(new Map());
  const [conseq, setConseq] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RejuvenateResult | null>(null);

  const stress = target.physicalStress.filled.filter(Boolean).length;
  const tn = rejuvenationTn(stress);
  const profile = medical?.profile ?? null;
  const rank = medical?.rank ?? 0;
  const healerZone = zoneOf(session.zones, healer.id);
  const targetZone = zoneOf(session.zones, target.id);

  const options = useMemo(
    () => (profile ? invokeOptions(healer, target, session.sceneAspects, [healerZone, targetZone], profile) : []),
    [healer, target, session.sceneAspects, healerZone, targetZone, profile]);
  const inv = invokeTotals(options, picks, rank);

  const targetIndex = session.initiativeOrder.findIndex(e => e.entityId === target.id);
  const yetToAct = targetIndex > session.currentInitiativeIndex;
  const standardsOk = healer.actionsLeft.standard > 0 && target.actionsLeft.standard > 0;
  const fateOk = inv.fp <= healer.fatePoints;
  const canHeal = !busy && !result && stress > 0 && !!profile && standardsOk && fateOk;
  const steps = Array.from({ length: stress }, (_, i) => stress - i); // s = stress, s−1 … 1

  async function heal() {
    setBusy(true);
    setError(null);
    try {
      setResult(await onHeal({
        ability: refOf(item),
        targetEntityId: target.id,
        modifier,
        healerInvokes: inv.chosen.map(o => o.ref),
        healerConsequences: conseq,
      }));
    } catch (err) {
      setError(errorText(err, "The heal failed."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogFrame title={itemName(item)} label={`${itemName(item)} on ${target.name}`} onClose={onClose}>
      <div style={d.abilityLine}>
        <span style={d.abilityName}>{healer.name} → {target.name}</span>
        <span style={d.small}>
          {!result && `${target.name} has ${stress} physical stress: target number ${tn} (10 × ${stress}).`}
          {" "}{profile
            ? `Roll: Medical Ninjutsu ${rank} (AB ${Math.floor(rank / 10) + 1}).`
            : "No Medical Ninjutsu on the sheet, so there is no roll."}
        </span>
      </div>

      {/* The board refreshes after the roll, so the notes for before it are hidden */}
      {!result && stress > 0 && (
        <div style={d.small}>
          Each step costs shifts: {steps.map(s => `${s}→${s - 1} ${s} shift${s === 1 ? "" : "s"}`).join(", ")}.
          Shifts pay automatically, from the first step down; the rest are unspent.
        </div>
      )}

      {!result && yetToAct && (
        <div style={d.warn}>
          {target.name}'s turn hasn't come yet: they lose their Standard for this round, whatever the roll gives.
        </div>
      )}
      {!result && target.actionsLeft.standard <= 0 && (
        <div style={d.warn}>{target.name} has already used their Standard this round, so they can't be healed.</div>
      )}
      {!result && stress === 0 && <div style={d.warn}>{target.name} has no physical stress to lower.</div>}

      <label style={d.label}>
        Modifier
        <input style={d.input} type="number" value={modifier}
          onChange={e => setModifier(Number(e.target.value) || 0)} />
      </label>

      {profile && (
        <InvokePicker roller={healer} options={options} picked={picks} rank={rank}
          onToggle={o => setPicks(prev => cyclePick(prev, o))} />
      )}
      {medical && <ConsequencePicker roller={healer} rank={rank} picked={conseq} onChange={setConseq} />}

      {error && <div style={d.error}>{error}</div>}
      {result && (
        <div style={d.result}>
          {result.success
            ? `Success, ${result.shifts} shift${result.shifts === 1 ? "" : "s"}: ${target.name} is at ${result.stress} stress` +
              ` (${result.cleared} step${result.cleared === 1 ? "" : "s"} cleared, ${result.spent} shift${result.spent === 1 ? "" : "s"} spent).`
            : `Failed (${result.total} vs TN ${result.tn}): ${target.name} keeps ${result.stress} stress.`}
          {result.targetLostStandard && ` ${target.name} loses their Standard this round.`}
        </div>
      )}

      <div style={d.inline}>
        {!result && (
          <button style={{ ...d.input, cursor: canHeal ? "pointer" : "default", opacity: canHeal ? 1 : 0.5 }}
            disabled={!canHeal} onClick={heal}>
            {busy ? "Rolling…" : "Heal"}
          </button>
        )}
        <button style={d.input} onClick={onClose}>{result ? "Close" : "Cancel"}</button>
      </div>
    </DialogFrame>
  );
}
