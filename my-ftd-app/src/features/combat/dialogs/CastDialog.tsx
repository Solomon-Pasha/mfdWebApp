// ---------------------------------------------------------------------------
// features/combat/dialogs/CastDialog.tsx
// Casting a jutsu's effects on units — no roll (rules: Ninjutsu → Skill
// Bonus / Penalty, Buff Stacking; Maneuver and Multi-Taggable for power-up
// aspects; Armor; Initiative). Opened from the skills panel's "cast"
// button, after a target is picked on the board (or straight away for
// Personal range).
//
// The caster picks the Effect; the preview lists what the cast gives:
// buffs / debuffs (on the target or everyone in its zone), a power-up
// aspect with free tags (shared with picked allies in the caster's zone
// when the jutsu allows), armor, and — before combat starts only — an
// initiative bonus. It lasts for the Duration row (1 round per turn,
// rounded up; over 10 minutes = the rest of the fight). Before the fight
// starts no action is spent (reflexive casting at the start of combat).
// Zone effects (Wind Wall, Hiding in the Mist, Bile) are cast on a zone
// picked on the board, plus contiguous extra zones ticked here; movement
// jutsu (Vacuum Step, Waterspout Leap) move the user to the zone picked;
// barrier constructs (Whirlwind Barrier, Geode Coffin) rise around the
// target. This is a preview — POST .../cast re-checks everything and
// answers 409 when it refuses.
// ---------------------------------------------------------------------------

import { useState } from "react";
import {
  buffRounds, buffTargetText, clampEffect, cpAt, describeFormula, describeSkills, effectLevels,
  evalFormula, inRange, rangeAt, rangeText, type AbilityItem,
} from "../lib/abilities";
import type { CombatEntity, CombatZone } from "../lib/types";
import { durabilityAt, moveReach } from "../lib/abilities";
import AdvOptions from "../panels/AdvOptions";

export interface CastBody {
  jutsuId: number;
  targetEntityId: string;
  effect: number;
  reflexive: boolean;
  allyIds?: string[];
  /** Elemental source nearby (Elemental Requirement / −10 strain). */
  elementSource?: boolean;
  /** Zone effect: zones covered (first = the one picked). */
  zoneIds?: string[];
  /** Movement: where the user goes. */
  destinationZoneId?: string;
}

interface CastDialogProps {
  caster: CombatEntity;
  target: CombatEntity;
  item: AbilityItem;
  distance: number;
  reflexive: boolean;
  round: number;
  /** True before the fight starts: no action is spent, initiative counts. */
  setup: boolean;
  /** Other units in the caster's zone (for shared power-up aspects). */
  zoneMates: CombatEntity[];
  /** Units in the target's zone (for zone-wide buffs). */
  targetZoneUnits: CombatEntity[];
  /** Every zone (zone effects, movement reach). */
  zones?: CombatZone[];
  /** Zone effect: the zone picked on the board. */
  pickedZone?: CombatZone | null;
  /** Movement: where the user goes. */
  destination?: CombatZone | null;
  /** The caster's zone. */
  casterZone?: CombatZone | null;
  onCast: (body: CastBody) => Promise<void>;
  onClose: () => void;
}

const sign = (v: number) => (v >= 0 ? `+${v}` : `−${Math.abs(v)}`);

export default function CastDialog({
  caster, target, item, distance, reflexive, round, setup, zoneMates, targetZoneUnits, onCast, onClose,
  zones = [], pickedZone = null, destination = null, casterZone = null,
}: CastDialogProps) {
  const p = item.profile;
  const fx = p.effects;
  const [effect, setEffect] = useState(p.maxEffect);
  const [allies, setAllies] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [source, setSource] = useState(false);
  const [extraZones, setExtraZones] = useState<string[]>([]);

  if (item.kind !== "jutsu" || !fx) return null;

  const eff = clampEffect(p, effect);
  const level = p.rank;
  const isSelf = caster.id === target.id;
  const range = rangeAt(p, eff);
  const rangeOk = isSelf || inRange(range, distance, false);
  const cp = cpAt(p, eff, source);
  const chakraOk = cp <= caster.chakraCurrent;
  const buffsSet = fx.buffs.every(b => !!b.element || b.skills.length > 0);
  const rounds = buffRounds(p.durationTurns);
  const until = rounds === null ? "the rest of the fight"
    : rounds === 1 ? "the end of this round" : `the end of round ${round + rounds - 1}`;
  const tName = isSelf ? caster.name : target.name;
  const armorRating = fx.armor ? Math.max(0, evalFormula(fx.armor.rating, eff, level)) : 0;

  // Zone effect: picked zone + contiguous extras, up to the jutsu's count
  const zdef = fx.zone ?? null;
  const maxZones = zdef ? Math.max(1, evalFormula(zdef.zones, eff, level)) : 1;
  const coveredIds = pickedZone ? [pickedZone.id, ...extraZones.filter(z => z !== pickedZone.id)].slice(0, maxZones) : [];
  const covered = coveredIds.map(id => zones.find(z => z.id === id)).filter((z): z is CombatZone => !!z);
  const adjacent = (a: CombatZone, b: CombatZone) =>
    Math.abs(a.position.x - b.position.x) + Math.abs(a.position.y - b.position.y) === 1;
  const extraCandidates = zdef && maxZones > 1
    ? zones.filter(z => !coveredIds.includes(z.id) && covered.some(c => adjacent(c, z)))
    : [];
  // Movement: still in reach at this Effect?
  const mv = fx.movement?.who === "self" ? fx.movement : null;
  const reachOk = !mv || !destination || !casterZone
    || moveReach(zones, casterZone, p, mv, eff).some(z => z.id === destination.id);

  const lines: string[] = [];
  for (const b of fx.buffs) {
    const who = b.who === "zone"
      ? `everyone in ${tName}'s zone (${targetZoneUnits.filter(u => !u.isTakenOut).map(u => u.name).join(", ") || "nobody"})`
      : tName;
    const v = b.formula.kind === "armor"
      ? Math.ceil(armorRating * (b.formula.k || 1)) * (b.negative ? -1 : 1)
      : (b.negative ? -1 : 1) * Math.abs(evalFormula(b.formula, eff, level));
    let line = `${sign(v)} to ${buffTargetText(b)} for ${who}`;
    if (b.formula.kind === "armor") line += " (follows the armor)";
    if (b.alt) line += ` — ${sign((b.negative ? -1 : 1) * Math.abs(evalFormula(b.alt, eff, level)))} ${b.altLabel ?? "alt"} (GM toggle)`;
    lines.push(line);
  }
  if (fx.powerUp) {
    const pu = fx.powerUp;
    const tags = Math.max(0, evalFormula(pu.tags, eff, level));
    lines.push(
      `“${pu.aspect || item.jutsu.name}” on ${tName}${allies.size ? ` and ${allies.size} all${allies.size === 1 ? "y" : "ies"}` : ""}` +
      ` with ${tags} free tag${tags === 1 ? "" : "s"}${pu.refresh === "round" ? " every round" : ""}` +
      `, up to ${pu.maxPerRoll}× per roll on ${describeSkills(pu.skills)}` +
      (pu.maxPerRoll >= 4 ? ` (${pu.maxPerRoll} on one roll costs 1 stress)` : "") +
      (pu.zoneBound ? "; lost on leaving the zone" : ""),
    );
  }
  if (fx.armor)
    lines.push(`Armor ${armorRating} for ${tName}${fx.armor.ablative ? " (ablative — breaks at 0)" : ""}` +
      `${fx.armor.energy ? ", also vs energy" : ""}`);
  // Skill Bonus / Penalty rows aimed at the user (server: ApplyCasterBuffs)
  for (const b of p.adv?.casterBuffs ?? [])
    lines.push(`${sign((b.negative ? -1 : 1) * Math.abs(evalFormula(b.formula, eff, level)))} to ${buffTargetText(b)} for ${caster.name} (using it)`);
  if (fx.armor && p.adv?.breaksPainfully)
    lines.push(`If the armor breaks, ${caster.name} takes ${eff} physical stress (Breaks Painfully)`);
  if (zdef && covered.length) {
    const where = covered.map(z => z.label).join(", ");
    if (zdef.aspect) lines.push(`“${zdef.aspect}” on ${where} with ${Math.max(0, evalFormula(zdef.tags, eff, level))} tag(s) for ${caster.name}${zdef.refresh === "round" ? " every round" : ""}`);
    if (zdef.border) {
      let b = Math.max(0, evalFormula(zdef.border, eff, level));
      if (zdef.borderCap != null) b = Math.min(b, zdef.borderCap);
      lines.push(`Borders into / out of ${where} ${zdef.borderMode === "add" ? `+${b}` : `at least ${b}`}`);
    }
    for (const b of zdef.buffs)
      lines.push(`${sign((b.negative ? -1 : 1) * Math.abs(evalFormula(b.formula, eff, level)))} to ${buffTargetText(b)} for everyone inside${zdef.sparesCaster ? ` but ${caster.name}` : ""}`);
    if (zdef.hazardStress) lines.push(`${evalFormula(zdef.hazardStress, eff, level)} physical stress to everyone inside at the end of each round (ignores armor)`);
    if (zdef.hazardAttack) lines.push(`Attacks everyone inside at the end of each round at ${level + evalFormula(zdef.hazardAttack, eff, level)}${zdef.hazardDefence ? ` vs ${zdef.hazardDefence}` : ""}`);
  }
  if (fx.construct?.kind === "barrier") {
    const dur = durabilityAt(item.profile, eff);
    lines.push(`${fx.construct.name || item.jutsu.name}: barrier, Durability ${dur} (TN ${dur * 10}, ${dur} box${dur === 1 ? "" : "es"})` +
      `${fx.construct.protectsCaster ? ` around ${caster.name}` : ""}${!isSelf ? ` and ${target.name}` : ""}` +
      `${fx.construct.trapsTarget && !isSelf ? ` — ${target.name} can't leave until it breaks` : ""}`);
  }
  if (mv && destination)
    lines.push(`${caster.name} moves to ${destination.label}${reachOk ? "" : " — out of reach at this Effect"}`);
  if (fx.initiative)
    lines.push(setup
      ? `${sign(evalFormula(fx.initiative, eff, level))} initiative for ${tName}`
      : "No initiative bonus — the order is already set");

  const sharable = fx.powerUp?.share === "zone" ? zoneMates.filter(u => u.id !== target.id && !u.isTakenOut) : [];
  const replaces = target.buffs.some(b => b.jutsuId === item.jutsu.jutsuId)
    || (target.armors ?? []).some(a => a.jutsuId === item.jutsu.jutsuId)
    || target.temporaryAspects.some(a => a.sourceJutsuId === item.jutsu.jutsuId);

  async function cast() {
    if (item.kind !== "jutsu") return;
    setBusy(true);
    setError(null);
    try {
      await onCast({ jutsuId: item.jutsu.jutsuId, targetEntityId: target.id, effect: eff, reflexive, allyIds: [...allies], elementSource: source,
        zoneIds: coveredIds.length ? coveredIds : undefined, destinationZoneId: destination?.id });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The cast failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={d.backdrop} onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={d.dialog} role="dialog" aria-label="Cast jutsu">
        <div style={d.header}>
          <span style={d.title}>Cast: {caster.name} → {isSelf ? "self" : target.name}</span>
          <button style={d.close} onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div style={d.col}>
          <span style={d.name}>{item.jutsu.name}</span>
          <span style={d.muted}>
            Lv {p.rank} · {setup ? "before combat — no action" : p.action}{reflexive && !setup ? " · reflexive" : ""}
          </span>
        </div>

        {!buffsSet && (
          <span style={d.warn}>A buff on this jutsu has no skill or element — set it in the jutsu editor.</span>
        )}

        <div style={{ ...d.check, color: rangeOk ? "#5CA88A" : "#D94A4A" }}>
          {rangeOk ? "✓" : "✕"} {isSelf ? "Self" : `${distance} zone${distance === 1 ? "" : "s"} away`} — range: {rangeText(range)}
        </div>

        {!done && (
          <>
            <label style={d.label}>
              Effect
              <select style={d.select} value={eff} disabled={!!p.adv?.staticEffect}
                onChange={e => setEffect(parseInt(e.target.value))}>
                {effectLevels(p).map(lv => (
                  <option key={lv} value={lv}>{lv} — {cpAt(p, lv, source)} CP</option>
                ))}
              </select>
              <span style={{ ...d.muted, color: chakraOk ? undefined : "#D94A4A" }}>
                {caster.name} has {caster.chakraCurrent} CP{chakraOk ? "" : " — not enough"}
              </span>
            </label>

            <AdvOptions profile={p} effect={eff} reflexive={reflexive && !setup}
              source={source} onSource={setSource} />

            {zdef && pickedZone && (
              <div style={d.label}>
                Zones covered ({covered.length}/{maxZones})
                <span style={d.muted}>{covered.map(z => z.label).join(", ")}</span>
                {extraCandidates.length > 0 && covered.length < maxZones && extraCandidates.map(z => (
                  <label key={z.id} style={d.ally}>
                    <input type="checkbox" checked={false} onChange={() => setExtraZones(prev => [...prev, z.id])} />
                    add {z.label}
                  </label>
                ))}
                {extraZones.length > 0 && (
                  <button style={d.secondary} onClick={() => setExtraZones([])}>only {pickedZone.label}</button>
                )}
              </div>
            )}

            {sharable.length > 0 && (
              <div style={d.label}>
                Share “{fx.powerUp!.aspect || item.jutsu.name}” with
                {sharable.map(u => (
                  <label key={u.id} style={d.ally}>
                    <input
                      type="checkbox"
                      checked={allies.has(u.id)}
                      onChange={e => setAllies(prev => {
                        const next = new Set(prev);
                        if (e.target.checked) next.add(u.id); else next.delete(u.id);
                        return next;
                      })}
                    />
                    {u.name}
                  </label>
                ))}
              </div>
            )}

            <div style={d.summary}>
              {lines.map((l, i) => <div key={i}>• {l}</div>)}
              <div style={d.muted}>Until {until}.{replaces ? " Replaces this jutsu's current effects on the target." : ""}</div>
              {fx.buffs.length > 0 && <div style={d.muted}>Only the strongest buff counts on a roll; every debuff does.</div>}
              {fx.buffs.some(b => b.formula.kind !== "effect") && (
                <div style={d.muted}>{fx.buffs.map(b => `${buffTargetText(b)}: ${describeFormula(b.formula)}`).join(" · ")}</div>
              )}
            </div>

            {error && <span style={d.error}>{error}</span>}

            <div style={d.buttons}>
              <button style={d.secondary} onClick={onClose}>Cancel</button>
              <button
                style={{ ...d.primary, opacity: !busy && rangeOk && chakraOk && buffsSet && reachOk ? 1 : 0.45 }}
                disabled={busy || !rangeOk || !chakraOk || !buffsSet || !reachOk}
                onClick={cast}
              >
                {busy ? "Casting…" : `Cast (${cp} CP)`}
              </button>
            </div>
          </>
        )}

        {done && (
          <>
            <div style={d.summary}>
              {item.jutsu.name} is up until {until}.
              {lines.map((l, i) => <div key={i}>• {l}</div>)}
            </div>
            <div style={d.buttons}>
              <button style={d.primary} onClick={onClose}>Done</button>
            </div>
          </>
        )}
      </div>
    </div>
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
    width: "360px", maxWidth: "calc(100vw - 32px)", maxHeight: "86vh", overflowY: "auto",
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
  col: { display: "flex", flexDirection: "column" },
  name: { fontFamily: cond, fontSize: "16px", color: "#5CA88A" },
  muted: { fontSize: "12px", color: "#8C8A7E" },
  check: { fontFamily: mono, fontSize: "11px" },
  label: { display: "flex", flexDirection: "column", gap: "0.25rem", fontFamily: cond, fontSize: "13px", color: "#8C8A7E" },
  select: {
    background: "#15151A", border: "1px solid #3A3A40", borderRadius: "3px", color: "#E8E3D3",
    fontFamily: mono, fontSize: "12px", padding: "4px 6px",
  },
  summary: {
    fontSize: "13px", lineHeight: 1.45, background: "#15151A", border: "1px solid #2A2A30",
    borderRadius: "4px", padding: "0.5rem 0.6rem",
  },
  ally: { display: "flex", alignItems: "center", gap: "0.4rem", fontFamily: "'IBM Plex Sans', sans-serif", fontSize: "13px", color: "#E8E3D3" },
  warn: { fontSize: "12px", color: "#D9A44A" },
  error: { fontSize: "12px", color: "#D94A4A" },
  buttons: { display: "flex", justifyContent: "flex-end", gap: "0.5rem" },
  primary: {
    background: "#B08D57", border: "none", borderRadius: "3px", color: "#15151A",
    fontFamily: cond, fontSize: "14px", padding: "0.35rem 0.9rem", cursor: "pointer",
  },
  secondary: {
    background: "transparent", border: "1px solid #3A3A40", borderRadius: "3px", color: "#8C8A7E",
    fontFamily: cond, fontSize: "14px", padding: "0.35rem 0.9rem", cursor: "pointer",
  },
};
