// ---------------------------------------------------------------------------
// features/combat/dialogs/AreaAttackDialog.tsx
// Rolls an area Attack or Maneuver (rules: Jutsu Design → AOE; Attack;
// Maneuver). Opened when an AOE jutsu's targeting picks a zone or unit on
// the board. Who can be caught depends on the jutsu's AOE row (AreaSpec):
//   zone     everyone in the zone picked, ticked by default — the GM
//            unticks allies the caster avoids (friendly fire otherwise)
//   melee    the unit picked plus everyone in melee with it
//   targets  up to N units within range, picked here
// The attacker rolls once (Effect, modifier, invokes); every target picks
// its own defence (abilities loaded per target) and modifier. Consequences
// that hurt a roll are ticked per roller (ConsequencePicker). Rulings:
// no counterattacks against area attacks; CP and the action are paid once.
// POST .../area-attack re-checks everything and answers 409 when it refuses.
// ---------------------------------------------------------------------------

import { useEffect, useMemo, useState } from "react";
import {
  ab, buffTotal, clampEffect, cpAt, defenceOptions, effectLevels, inRange, itemKey, itemName,
  rangeAt, rangeText, refOf, weaponAt, type AbilityItem,
} from "../lib/abilities";
import type { AreaAttackResult, CombatEntity, CombatSession, EntityAbilities } from "../lib/types";
import AdvOptions from "../panels/AdvOptions";
import ConsequencePicker from "../panels/ConsequencePicker";
import InvokePicker, { cyclePick, invokeOptions, invokeTotals, type InvokeOption, type InvokePicks, type InvokeRef } from "../panels/InvokePicker";
import { RollLine, attackDialogStyles as d } from "./AttackDialog";

export interface AreaAttackBody {
  ability: { kind: "skill" | "jutsu"; name?: string; jutsuId?: number };
  zoneId: string | null;
  targets: {
    entityId: string;
    defence: { kind: "skill" | "jutsu"; name?: string; jutsuId?: number } | null;
    modifier: number;
    /** This target's consequences that hurt its defence roll. */
    consequences?: string[];
  }[];
  maneuver: boolean;
  effect: number;
  attackerModifier: number;
  attackerInvokes: InvokeRef[];
  attackerConsequences?: string[];
  weapon: number | null;
  stressCap: number | null;
  aspectText: string | null;
  aspectFragile: boolean;
  reflexive: boolean;
  /** Elemental source nearby (Elemental Requirement / −10 strain). */
  elementSource: boolean;
  /** GM: a conditional attack bonus / malus applies. */
  condition: boolean;
}

interface Props {
  session: CombatSession;
  attacker: CombatEntity;
  item: AbilityItem;
  maneuver: boolean;
  /** Zone picked on the board. */
  zoneId: string;
  /** Unit picked on the board, if any (main target in melee mode). */
  primaryId: string | null;
  reflexive: boolean;
  loadAbilities: (entityId: string) => Promise<EntityAbilities>;
  onRoll: (body: AreaAttackBody) => Promise<AreaAttackResult>;
  onResolveStress: (entityId: string) => void;
  onClose: () => void;
}

const UNDEFENDED = "__undefended__";

function zoneOf(session: CombatSession, entityId: string) {
  return session.zones.find(z => z.entityIds.includes(entityId)) ?? null;
}
function dist(a: { position: { x: number; y: number } }, b: { position: { x: number; y: number } }) {
  return Math.abs(a.position.x - b.position.x) + Math.abs(a.position.y - b.position.y);
}

export default function AreaAttackDialog({
  session, attacker, item, maneuver, zoneId, primaryId, reflexive, loadAbilities, onRoll, onResolveStress, onClose,
}: Props) {
  const p = item.profile;
  const area = p.area!;
  const isJutsu = item.kind === "jutsu";
  const ambush = p.attackKinds.includes("Ambush");
  const fromZone = zoneOf(session, attacker.id);
  const pickedZone = session.zones.find(z => z.id === zoneId) ?? null;

  const [effectPick, setEffect] = useState(p.maxEffect);
  const effect = clampEffect(p, effectPick);
  const range = rangeAt(p, effect);
  const maxTargets = area.maxTargetsByEffect?.length
    ? area.maxTargetsByEffect[Math.min(Math.max(effect - (p.minEffect ?? 1), 0), area.maxTargetsByEffect.length - 1)]
    : area.maxTargets ?? 1;

  // Units that could be caught, by AOE mode
  const candidates = useMemo((): CombatEntity[] => {
    // "Excludes user + melee": the caster's melee partners are never caught
    const partnerOfCaster = (id: string) => !!area.excludeMelee && (session.meleePairs ?? []).some(m =>
      (m.entityIdA === attacker.id && m.entityIdB === id) || (m.entityIdB === attacker.id && m.entityIdA === id));
    const alive = (id: string) => session.entities[id] && !session.entities[id].isTakenOut && id !== attacker.id
      && !partnerOfCaster(id);
    if (area.mode === "zone")
      return (pickedZone?.entityIds ?? []).filter(alive).map(id => session.entities[id]);
    if (area.mode === "melee") {
      if (!primaryId) return [];
      const partners = (session.meleePairs ?? [])
        .filter(m => m.entityIdA === primaryId || m.entityIdB === primaryId)
        .map(m => (m.entityIdA === primaryId ? m.entityIdB : m.entityIdA));
      return [primaryId, ...partners].filter((id, i, a) => a.indexOf(id) === i && alive(id)).map(id => session.entities[id]);
    }
    // targets: everyone within range
    if (!fromZone) return [];
    return Object.values(session.entities).filter(e => {
      const z = zoneOf(session, e.id);
      return alive(e.id) && z && inRange(range, dist(fromZone, z), false);
    });
  }, [session, area.mode, area.excludeMelee, pickedZone, primaryId, attacker.id, fromZone, range]);

  const [picked, setPicked] = useState<Set<string>>(() => new Set(
    area.mode === "targets" ? (primaryId ? [primaryId] : []) : candidates.map(c => c.id)));
  const [defKeys, setDefKeys] = useState<Record<string, string>>({});
  const [mods, setMods] = useState<Record<string, string>>({});
  const [conseq, setConseq] = useState<Record<string, string[]>>({});
  const [atkConseq, setAtkConseq] = useState<string[]>([]);
  const [abilities, setAbilities] = useState<Record<string, EntityAbilities | "error">>({});
  const [atkMod, setAtkMod] = useState("0");
  const [weapon, setWeapon] = useState("");
  const [cap, setCap] = useState("");
  const [aspectText, setAspectText] = useState(ambush ? "Flat-Footed" : "");
  const [fragile, setFragile] = useState(ambush);
  const [source, setSource] = useState(false);
  const [condition, setCondition] = useState(false);
  const placesAspect = maneuver || !!p.adv?.createsAspect;
  // Without "Selective" everyone in the area is caught (server refuses a partial pick)
  const locked = area.mode !== "targets" && !area.selective;
  const [atkPicks, setAtkPicks] = useState<InvokePicks>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AreaAttackResult | null>(null);

  // Load each candidate's abilities for its defence choice
  useEffect(() => {
    let cancelled = false;
    for (const c of candidates) {
      if (abilities[c.id]) continue;
      loadAbilities(c.id)
        .then(a => { if (!cancelled) setAbilities(prev => ({ ...prev, [c.id]: a })); })
        .catch(() => { if (!cancelled) setAbilities(prev => ({ ...prev, [c.id]: "error" })); });
    }
    return () => { cancelled = true; };
  }, [candidates, abilities, loadAbilities]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const optionsFor = (c: CombatEntity) => {
    const a = abilities[c.id];
    if (!a || a === "error") return [];
    return defenceOptions(a, p, zoneOf(session, c.id)?.id === fromZone?.id);
  };
  const defenceFor = (c: CombatEntity) => {
    const opts = optionsFor(c);
    const key = defKeys[c.id] ?? (opts.length ? itemKey(opts[0].item) : UNDEFENDED);
    return opts.find(o => itemKey(o.item) === key)?.item ?? null;
  };

  const chosen = candidates.filter(c => picked.has(c.id));
  const primary = chosen[0] ?? candidates[0] ?? null;
  const atkOptions = useMemo(
    () => primary ? invokeOptions(attacker, primary, session.sceneAspects, [fromZone, zoneOf(session, primary.id)], p) : [],
    [attacker, primary, session, fromZone, p]);
  const atkInv = invokeTotals(atkOptions, atkPicks, p.rank);
  const atkBuff = buffTotal(attacker, p);
  const cp = isJutsu ? cpAt(p, effect, source) : 0;
  const chakraOk = cp <= attacker.chakraCurrent;
  const zoneInRange = area.mode !== "zone" || (!!fromZone && !!pickedZone && inRange(range, dist(fromZone, pickedZone), false));
  const tooMany = area.mode === "targets" && chosen.length > maxTargets;
  const canRoll = !busy && !result && chosen.length > 0 && chakraOk && zoneInRange && !tooMany
    && atkInv.fp <= attacker.fatePoints;
  const defaultWeapon = weaponAt(p, effect) + (isJutsu && !maneuver ? effect : 0);

  function toggle(id: string, on: boolean) {
    setPicked(prev => {
      const next = new Set(prev);
      if (on) next.add(id); else next.delete(id);
      return next;
    });
  }

  async function roll() {
    setBusy(true);
    setError(null);
    try {
      // Melee mode: the main target goes first
      const ordered = area.mode === "melee" && primaryId
        ? [...chosen].sort((a, b) => Number(b.id === primaryId) - Number(a.id === primaryId))
        : chosen;
      const res = await onRoll({
        ability: refOf(item),
        zoneId: area.mode === "zone" ? zoneId : null,
        targets: ordered.map(c => {
          const def = defenceFor(c);
          return {
            entityId: c.id,
            defence: def ? refOf(def) : null,
            modifier: parseInt(mods[c.id] ?? "0") || 0,
            consequences: def ? conseq[c.id] ?? [] : [],
          };
        }),
        maneuver,
        effect,
        attackerModifier: parseInt(atkMod) || 0,
        attackerInvokes: atkInv.chosen.map((o: InvokeOption) => o.ref),
        attackerConsequences: atkConseq,
        weapon: weapon.trim() === "" ? null : parseInt(weapon) || 0,
        stressCap: cap.trim() === "" ? null : Math.max(0, parseInt(cap) || 0),
        aspectText: placesAspect ? aspectText.trim() || null : null,
        aspectFragile: fragile,
        reflexive,
        elementSource: source,
        condition,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The roll failed.");
    } finally {
      setBusy(false);
    }
  }

  const modeText = area.mode === "zone" ? `everyone in ${pickedZone?.label ?? "the zone"}`
    : area.mode === "melee" ? `${primaryId ? session.entities[primaryId]?.name : "a target"} and everyone in melee with them`
    : `up to ${maxTargets} target${maxTargets === 1 ? "" : "s"} in range`;

  return (
    <div style={d.backdrop} onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ ...d.dialog, width: "440px" }} role="dialog" aria-label="Area attack">
        <div style={d.header}>
          <span style={d.title}>Area {maneuver ? "maneuver" : "attack"}: {attacker.name}</span>
          <button style={d.close} onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div style={d.abilityLine}>
          <span style={d.abilityName}>{itemName(item)}</span>
          <span style={d.muted}>
            rolls {isJutsu ? `Lv ${p.rank}` : p.rank} · {p.attackKinds.join("/")} · {p.action}
            {reflexive ? " · reflexive" : ""} · hits {modeText}
          </span>
          {atkBuff.parts.length > 0 && <span style={d.buffLine}>buffs: {atkBuff.parts.join(", ")}</span>}
        </div>

        {area.mode === "zone" && (
          <div style={{ ...d.check, color: zoneInRange ? "#5CA88A" : "#D94A4A" }}>
            {zoneInRange ? "✓" : "✕"} {pickedZone?.label} — range: {rangeText(range)}
          </div>
        )}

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

            <div style={d.label}>
              Caught in it {area.mode === "targets" ? `(${chosen.length}/${maxTargets})` : ""}
              {candidates.length === 0 && <span style={d.warn}>No one there to hit.</span>}
              {candidates.map(c => {
                const opts = optionsFor(c);
                const a = abilities[c.id];
                const def = defenceFor(c);
                return (
                  <div key={c.id} style={a_.row}>
                    <label style={a_.who}>
                      <input type="checkbox" checked={picked.has(c.id)} disabled={locked && picked.has(c.id)}
                        title={locked ? "Not Selective — everyone in the area is caught" : undefined}
                        onChange={e => toggle(c.id, e.target.checked)} />
                      {c.name}
                    </label>
                    {picked.has(c.id) && (
                      <>
                        {a === "error" ? <span style={d.error}>couldn't load</span>
                          : !a ? <span style={d.muted}>loading…</span>
                          : (
                            <select style={{ ...d.select, flex: 1, minWidth: 0 }}
                              value={def ? itemKey(def) : UNDEFENDED}
                              onChange={e => setDefKeys(prev => ({ ...prev, [c.id]: e.target.value }))}>
                              {opts.map(o => (
                                <option key={itemKey(o.item)} value={itemKey(o.item)}>
                                  {itemName(o.item)} ({o.item.profile.rank}
                                  {c.isFullDefense ? ` +${ab(o.item.profile.rank)}` : ""})
                                </option>
                              ))}
                              <option value={UNDEFENDED}>Undefended (TN 0)</option>
                            </select>
                          )}
                        <input style={{ ...d.input, width: "48px" }} value={mods[c.id] ?? "0"} inputMode="numeric"
                          title={`${c.name} modifier`}
                          onChange={e => setMods(prev => ({ ...prev, [c.id]: e.target.value }))} />
                      </>
                    )}
                    {picked.has(c.id) && def && (
                      <div style={{ flexBasis: "100%" }}>
                        <ConsequencePicker roller={c} rank={def.profile.rank} picked={conseq[c.id] ?? []}
                          onChange={ids => setConseq(prev => ({ ...prev, [c.id]: ids }))} />
                      </div>
                    )}
                  </div>
                );
              })}
              {tooMany && <span style={d.warn}>{itemName(item)} hits at most {maxTargets} at Effect {effect}.</span>}
              <span style={d.muted}>
                Area attacks can't be counterattacked. Each target rolls its own defence.
                {locked ? " Not Selective: everyone in the area is caught." : ""}
                {area.excludeMelee ? " The user's melee partners are left out." : ""}
              </span>
            </div>

            {primary && (
              <InvokePicker roller={attacker} options={atkOptions} picked={atkPicks} rank={p.rank}
                onToggle={o => setAtkPicks(prev => cyclePick(prev, o))} />
            )}
            <ConsequencePicker roller={attacker} rank={p.rank} picked={atkConseq} onChange={setAtkConseq} />

            <div style={d.grid}>
              <label style={d.small}>
                {attacker.name} mod
                <input style={d.input} value={atkMod} onChange={e => setAtkMod(e.target.value)} inputMode="numeric" />
              </label>
              {!maneuver && (
                <>
                  <label style={d.small}>
                    Weapon
                    <input style={d.input} value={weapon} placeholder={String(defaultWeapon)} onChange={e => setWeapon(e.target.value)} inputMode="numeric" />
                  </label>
                  <label style={d.small}>
                    Stress cap
                    <input style={d.input} value={cap} placeholder="—" onChange={e => setCap(e.target.value)} inputMode="numeric" />
                  </label>
                </>
              )}
            </div>

            {isJutsu && (
              <AdvOptions profile={p} effect={effect} reflexive={reflexive}
                source={source} onSource={setSource} condition={condition} onCondition={setCondition} />
            )}

            {placesAspect && (
              <div style={d.grid}>
                <label style={{ ...d.small, gridColumn: "span 2" }}>
                  Aspect
                  <input style={d.input} value={aspectText} placeholder={itemName(item)} onChange={e => setAspectText(e.target.value)} />
                </label>
                <label style={d.inline}>
                  <input type="checkbox" checked={fragile} onChange={e => setFragile(e.target.checked)} /> fragile
                </label>
              </div>
            )}

            {error && <span style={d.error}>{error}</span>}
          </>
        )}

        {result && (
          <div style={d.result}>
            <RollLine roll={result.attacker} who={attacker.name} />
            {result.targets.map(t => {
              const ent = session.entities[t.targetId];
              return (
                <div key={t.targetId} style={a_.resultRow}>
                  {t.defender
                    ? <RollLine roll={t.defender} who={ent?.name ?? "?"} />
                    : <div style={d.rollLine}><span style={d.rollWho}>{ent?.name}</span><span>undefended — TN 0</span></div>}
                  <div style={{ ...d.muted, color: t.hit ? "#E8C27A" : "#8CB4D9" }}>{t.summary}</div>
                  {t.targetOverflow && (
                    <button style={d.secondary} onClick={() => onResolveStress(t.targetId)}>
                      Resolve {ent?.name}'s stress…
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div style={d.footer}>
          {!result ? (
            <>
              <span style={d.muted}>{isJutsu ? `${cp} CP · ` : ""}1 {p.action} · {chosen.length} target{chosen.length === 1 ? "" : "s"}</span>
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

const a_: Record<string, React.CSSProperties> = {
  row: { display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" },
  who: {
    display: "flex", alignItems: "center", gap: "0.35rem", minWidth: "120px",
    fontFamily: "'IBM Plex Sans', sans-serif", fontSize: "13px", color: "#E8E3D3",
  },
  resultRow: { borderTop: "1px solid #2A2A30", paddingTop: "0.35rem", display: "flex", flexDirection: "column", gap: "0.2rem" },
};
