// ---------------------------------------------------------------------------
// features/combat/dialogs/AreaAttackDialog.tsx
// Rolls an area Attack or Maneuver (rules: Jutsu Design → AOE; Attack;
// Maneuver). Opened when an AOE jutsu's targeting picks a zone or unit on
// the board. Who can be caught depends on the jutsu's AOE row (AreaSpec):
//   zone     everyone in the zone picked, ticked by default — the GM
//            unticks allies the caster avoids (friendly fire otherwise)
//   melee    the unit picked plus everyone in melee with it
//   targets  up to N units within range, picked here
//   zones    up to Effect contiguous zones (Bleeding River): the zone clicked
//            is the first, the rest are added here next to the picked ones;
//            the zones may hold nobody, and the attack still marks them
// The attacker rolls once (Effect, modifier, invokes); every target picks
// its own defence (abilities loaded per target) and modifier. Consequences
// that hurt a roll are ticked per roller (ConsequencePicker). Rulings:
// no counterattacks against area attacks; CP and the action are paid once.
// POST .../area-attack re-checks everything and answers 409 when it refuses.
// ---------------------------------------------------------------------------

import { errorText } from "../../../shared/api";
import { useEffect, useMemo, useState } from "react";
import {
  ab, armourPenalty, buffTotal, clampEffect, cpAt, defenceOptions, evalFormula, inRange, itemKey, itemName,
  rangeAt, rangeText, refOf, weaponAt, type AbilityItem,
} from "../lib/abilities";
import type { AreaAttackResult, CombatEntity, CombatSession, CombatZone, EntityAbilities } from "../lib/types";
import AdvOptions from "../panels/AdvOptions";
import ConsequencePicker from "../panels/ConsequencePicker";
import { sameZone, zoneDistance, zoneOf } from "../lib/zones";
import InvokePicker, { cyclePick, invokeOptions, invokeTotals, type InvokeOption, type InvokePicks, type InvokeRef } from "../panels/InvokePicker";
import { RollLine } from "./AttackDialog";
import DialogFrame, { EffectPicker, dialogStyles } from "./DialogFrame";

const d = dialogStyles;

export interface AreaAttackBody {
  ability: { kind: "skill" | "jutsu"; name?: string; jutsuId?: number };
  zoneId: string | null;
  /** Zones mode: every zone picked, the first in range. */
  zoneIds?: string[] | null;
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

export default function AreaAttackDialog({
  session, attacker, item, maneuver, zoneId, primaryId, reflexive, loadAbilities, onRoll, onResolveStress, onClose,
}: Props) {
  const p = item.profile;
  const area = p.area!;
  const isJutsu = item.kind === "jutsu";
  const ambush = p.attackKinds.includes("Ambush");
  const fromZone = zoneOf(session.zones, attacker.id);
  const pickedZone = session.zones.find(z => z.id === zoneId) ?? null;

  const [effectPick, setEffect] = useState(p.maxEffect);
  const effect = clampEffect(p, effectPick);
  const range = rangeAt(p, effect);
  // Zones mode: how many contiguous zones the jutsu covers at this Effect
  const zonesMode = area.mode === "zones";
  const zoneFormula = p.effects?.zone?.zones;
  const maxZones = zonesMode && zoneFormula ? Math.max(1, evalFormula(zoneFormula, effect, p.rank)) : 1;
  const [zoneIds, setZoneIds] = useState<string[]>([zoneId]);
  const zoneList = useMemo(
    () => zoneIds.map(id => session.zones.find(z => z.id === id)).filter((z): z is CombatZone => !!z),
    [session.zones, zoneIds]);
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
    if (area.mode === "zones") {
      const ids = zoneIds.flatMap(zid => session.zones.find(z => z.id === zid)?.entityIds ?? []);
      return ids.filter((id, i, a) => a.indexOf(id) === i && alive(id)).map(id => session.entities[id]);
    }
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
      const z = zoneOf(session.zones, e.id);
      return alive(e.id) && z && inRange(range, zoneDistance(fromZone, z, session.zones), false);
    });
  }, [session, area.mode, area.excludeMelee, pickedZone, primaryId, attacker.id, fromZone, range, zoneIds]);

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
  // A zones attack's "Creates Aspect" is the zone aspect (server: PlaceAttackZones), not one per hit
  const placesAspect = !zonesMode && (maneuver || !!p.adv?.createsAspect);
  // Without "Selective" everyone in the area is caught (server refuses a partial pick)
  const locked = area.mode !== "targets" && !area.selective;
  const [atkPicks, setAtkPicks] = useState<InvokePicks>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AreaAttackResult | null>(null);

  // Zones mode: whoever is in the zones picked is caught (the mode is locked),
  // so the ticks follow the zones as they change
  useEffect(() => {
    if (zonesMode) setPicked(new Set(candidates.map(c => c.id)));
  }, [candidates, zonesMode]);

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


  const optionsFor = (c: CombatEntity) => {
    const a = abilities[c.id];
    if (!a || a === "error") return [];
    return defenceOptions(a, p, sameZone(session.zones, zoneOf(session.zones, c.id), fromZone), c);
  };
  const defenceFor = (c: CombatEntity) => {
    const opts = optionsFor(c);
    const key = defKeys[c.id] ?? (opts.length ? itemKey(opts[0].item) : UNDEFENDED);
    return opts.find(o => itemKey(o.item) === key)?.item ?? null;
  };

  const chosen = candidates.filter(c => picked.has(c.id));
  const primary = chosen[0] ?? candidates[0] ?? null;
  const atkOptions = useMemo(
    () => primary ? invokeOptions(attacker, primary, session.sceneAspects, [fromZone, zoneOf(session.zones, primary.id)], p) : [],
    [attacker, primary, session, fromZone, p]);
  const atkInv = invokeTotals(atkOptions, atkPicks, p.rank);
  const atkBuff = buffTotal(attacker, p);
  const atkArmour = armourPenalty(attacker, p); // worn armour's mobility cost (rules: Armor)
  const cp = isJutsu ? cpAt(p, effect, source) : 0;
  const chakraOk = cp <= attacker.chakraCurrent;
  const zoneInRange = area.mode !== "zone" || (!!fromZone && !!pickedZone && inRange(range, zoneDistance(fromZone, pickedZone, session.zones), false));
  // Zones: the first zone in range, at most Effect zones; nobody in them is fine
  const zonesOk = !zonesMode || (zoneList.length > 0 && zoneList.length <= maxZones && !!fromZone
    && inRange(range, zoneDistance(fromZone, zoneList[0], session.zones), false));
  const tooMany = area.mode === "targets" && chosen.length > maxTargets;
  const canRoll = !busy && !result && (zonesMode ? zonesOk : chosen.length > 0) && chakraOk && zoneInRange && !tooMany
    && atkInv.fp <= attacker.fatePoints;

  // Zones left after one is dropped must still touch each other (a chain from the first)
  function connected(ids: string[]): boolean {
    const zs = ids.map(id => session.zones.find(z => z.id === id)).filter((z): z is CombatZone => !!z);
    if (zs.length <= 1) return true;
    const seen = new Set([zs[0].id]);
    const queue = [zs[0]];
    while (queue.length) {
      const cur = queue.shift()!;
      for (const z of zs) if (!seen.has(z.id) && zoneDistance(cur, z) === 1) { seen.add(z.id); queue.push(z); }
    }
    return seen.size === zs.length;
  }
  // Zones that touch a picked one and can be added (the first is fixed)
  const addable = zonesMode && zoneList.length < maxZones
    ? session.zones.filter(z => !zoneIds.includes(z.id) && zoneList.some(pz => zoneDistance(pz, z) === 1))
    : [];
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
        zoneIds: zonesMode ? zoneIds : null,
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
      setError(errorText(err, "The roll failed."));
    } finally {
      setBusy(false);
    }
  }

  const zoneLabels = zoneList.map(z => z.label).join(", ");
  const modeText = area.mode === "zones" ? `everyone in ${zoneLabels || "the zones"}, and the zones are marked`
    : area.mode === "zone" ? `everyone in ${pickedZone?.label ?? "the zone"}`
    : area.mode === "melee" ? `${primaryId ? session.entities[primaryId]?.name : "a target"} and everyone in melee with them`
    : `up to ${maxTargets} target${maxTargets === 1 ? "" : "s"} in range`;

  return (
    <DialogFrame title={<>Area {maneuver ? "maneuver" : "attack"}: {attacker.name}</>} label="Area attack" onClose={onClose} width="440px">

      <div style={d.abilityLine}>
        <span style={d.abilityName}>{itemName(item)}</span>
        <span style={d.muted}>
          rolls {isJutsu ? `Lv ${p.rank}` : p.rank} · {p.attackKinds.join("/")} · {p.action}
          {reflexive ? " · reflexive" : ""} · hits {modeText}
        </span>
        {atkBuff.parts.length > 0 && <span style={d.buffLine}>buffs: {atkBuff.parts.join(", ")}</span>}
        {atkArmour && <span style={d.buffLine}>armour: {atkArmour.part}</span>}
      </div>

      {area.mode === "zone" && (
        <div style={{ ...d.check, color: zoneInRange ? "#5CA88A" : "#D94A4A" }}>
          {zoneInRange ? "✓" : "✕"} {pickedZone?.label} — range: {rangeText(range)}
        </div>
      )}

      {zonesMode && !result && (
        <div style={d.label}>
          Zones {zoneList.length}/{maxZones}
          {zoneList.map((z, i) => (
            <span key={z.id} style={a_.zoneChip}>
              {z.label}
              {i > 0 && (
                <button style={a_.zoneX} title="Take this zone out"
                  disabled={!connected(zoneIds.filter(x => x !== z.id))}
                  onClick={() => setZoneIds(prev => prev.filter(x => x !== z.id))}>✕</button>
              )}
            </span>
          ))}
          {addable.map(z => (
            <button key={z.id} style={{ ...a_.zoneChip, cursor: "pointer" }} onClick={() => setZoneIds(prev => [...prev, z.id])}>
              + {z.label}
            </button>
          ))}
          {zoneList.length > 0 && fromZone && !inRange(range, zoneDistance(fromZone, zoneList[0], session.zones), false) && (
            <span style={d.warn}>{zoneList[0].label} is out of range ({rangeText(range)}).</span>
          )}
          <span style={d.muted}>
            The first zone must be in range; the rest touch the zones picked. Nobody in them is fine.
          </span>
        </div>
      )}

      {!result && (
        <>
          {isJutsu && (
            <EffectPicker profile={p} effect={effect} onChange={setEffect} source={source} who={attacker} />
          )}

          <div style={d.label}>
            Caught in it {area.mode === "targets" ? `(${chosen.length}/${maxTargets})` : ""}
            {candidates.length === 0 && !zonesMode && <span style={d.warn}>No one there to hit.</span>}
            {candidates.length === 0 && zonesMode && <span style={d.muted}>No one in the zones.</span>}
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
          {result.zoneNote && <div style={d.muted}>{result.zoneNote}</div>}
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
    </DialogFrame>
  );
}

const a_: Record<string, React.CSSProperties> = {
  zoneChip: {
    display: "inline-flex", alignItems: "center", gap: "0.25rem", margin: "0 0.3rem 0.2rem 0",
    padding: "1px 7px", borderRadius: "4px", background: "#1C1C22", border: "1px solid #3A3A44",
    color: "#E8E3D3", fontFamily: "'IBM Plex Sans', sans-serif", fontSize: "12px",
  },
  zoneX: {
    background: "none", border: "none", color: "#B08D57", cursor: "pointer", padding: 0, fontSize: "12px",
  },
  row: { display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" },
  who: {
    display: "flex", alignItems: "center", gap: "0.35rem", minWidth: "120px",
    fontFamily: "'IBM Plex Sans', sans-serif", fontSize: "13px", color: "#E8E3D3",
  },
  resultRow: { borderTop: "1px solid #2A2A30", paddingTop: "0.35rem", display: "flex", flexDirection: "column", gap: "0.2rem" },
};
