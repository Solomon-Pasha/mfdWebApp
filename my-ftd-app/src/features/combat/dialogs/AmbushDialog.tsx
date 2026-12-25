// ---------------------------------------------------------------------------
// features/combat/dialogs/AmbushDialog.tsx
// Starts the fight with an ambush (rules: Ambushes). Pick the ambushers, say
// whether the defenders are cautious, add modifiers, and roll. The server
// rolls the one contest (lowest Stealth against the highest Alertness, or
// Examination when cautious) and the result stays on screen, itemised, until
// the dialog closes. Not built: hiding again mid-fight, and later Alertness
// rolls to spot hidden attackers.
// ---------------------------------------------------------------------------

import { useState } from "react";
import { errorText, noticeTone } from "../../../shared/api";
import type { AmbushOutcome, AmbushRoll, CombatEntity, CombatSession } from "../lib/types";
import DialogFrame, { dialogStyles } from "./DialogFrame";

interface AmbushDialogProps {
  entities: Record<string, CombatEntity>;
  /** POST .../start with the ambush body; resolves to the session. */
  onStart: (body: object) => Promise<CombatSession>;
  onClose: () => void;
}

const d = dialogStyles;

export default function AmbushDialog({ entities, onStart, onClose }: AmbushDialogProps) {
  const units = Object.values(entities).filter(u => !u.isTakenOut);
  const [ambushers, setAmbushers] = useState<string[]>([]);
  const [cautious, setCautious]   = useState(false);
  const [stealthMod, setStealthMod] = useState(0);
  const [alertMod, setAlertMod]     = useState(0);
  const [busy, setBusy]           = useState(false);
  const [error, setError]         = useState<{ text: string; tone: "warn" | "error" } | null>(null);
  const [started, setStarted]     = useState(false);
  const [result, setResult]       = useState<AmbushOutcome | null>(null);

  const defenders = units.filter(u => !ambushers.includes(u.id));
  const canRoll = !busy && !started && ambushers.length > 0 && defenders.length > 0;

  function toggle(id: string) {
    setAmbushers(list => list.includes(id) ? list.filter(x => x !== id) : [...list, id]);
  }

  async function roll() {
    setBusy(true);
    setError(null);
    try {
      const session = await onStart({
        ambusherIds: ambushers,
        cautious,
        stealthModifier: stealthMod,
        alertnessModifier: alertMod,
      });
      setStarted(true);
      setResult(session.ambush ?? null);
    } catch (err) {
      setError({ text: errorText(err, "Couldn't start the fight."), tone: noticeTone(err) });
    } finally {
      setBusy(false);
    }
  }

  const nameOf = (id: string | null | undefined) => (id && entities[id]?.name) || "";

  return (
    <DialogFrame title="Start with an ambush" label="Start with an ambush" onClose={onClose}>
      {!started && (
        <>
          <span style={d.small}>Ambushers</span>
          {units.length === 0 && <span style={d.muted}>No units in the fight yet.</span>}
          {units.map(u => (
            <label key={u.id} style={d.inline}>
              <input type="checkbox" checked={ambushers.includes(u.id)} onChange={() => toggle(u.id)} disabled={busy} />
              <span>{u.name}</span>
            </label>
          ))}

          <label style={d.inline}>
            <input type="checkbox" checked={cautious} onChange={e => setCautious(e.target.checked)} disabled={busy} />
            <span>Defenders are being cautious</span>
          </label>

          <div style={d.grid}>
            <label style={d.label}>
              Stealth modifier
              <input type="number" style={d.input} value={stealthMod} disabled={busy}
                onChange={e => setStealthMod(Number(e.target.value) || 0)} />
            </label>
            <label style={d.label}>
              Alertness modifier
              <input type="number" style={d.input} value={alertMod} disabled={busy}
                onChange={e => setAlertMod(Number(e.target.value) || 0)} />
            </label>
          </div>

          {error && <p style={error.tone === "warn" ? d.warn : d.error}>{error.text}</p>}

          <div style={d.footer}>
            <span style={d.muted}>Hiding again mid-fight, and later spotting rolls, are not built.</span>
            <button style={{ ...d.primary, ...(canRoll ? {} : d.disabled) }} onClick={roll} disabled={!canRoll}>
              {busy ? "Rolling…" : "Roll and start"}
            </button>
          </div>
        </>
      )}

      {started && (
        <>
          {!result && <p style={d.summary}>The fight started normally: no ambush held.</p>}
          {result && (
            <>
              <div style={d.result}>
                <RollRow label="Stealth" roll={result.stealth} />
                <RollRow label="Spotting" roll={result.spotting} />
                {result.cautious && <span style={d.muted}>Defenders are cautious: Examination counts 1.5×, if higher.</span>}
              </div>
              <p style={d.outcome}>
                {result.holds
                  ? `The ambush holds. ${defenders.map(u => u.name).join(", ")} ${defenders.length === 1 ? "is" : "are"} Flat-Footed; ${nameOf(result.leadEntityId)} acts first.`
                  : `${result.spotting.name} spots ${result.stealth.name}: no ambush.`}
              </p>
            </>
          )}
          <div style={d.footer}>
            <span style={d.muted}>Hiding again mid-fight, and later spotting rolls, are not built.</span>
            <button style={d.primary} onClick={onClose}>Close</button>
          </div>
        </>
      )}
    </DialogFrame>
  );
}

function RollRow({ label, roll }: { label: string; roll: AmbushRoll }) {
  return (
    <div>
      <div style={d.rollLine}>
        <span style={d.rollWho}>{label}: {roll.name}</span>
        <span style={d.muted}>{roll.skill}</span>
        <span style={d.rollTotal}>{roll.total}</span>
      </div>
      <div style={d.muted}>{roll.breakdown}</div>
    </div>
  );
}
