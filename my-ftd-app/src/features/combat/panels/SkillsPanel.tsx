// ---------------------------------------------------------------------------
// features/combat/panels/SkillsPanel.tsx
// Shown when a unit is selected: its combat skills and jutsu, grouped into
// Attack / Maneuver / Sprint / Buff / Defence. Non-combat skills (social,
// knowledge, crafting…) are left off. See features/combat/lib/abilities.ts.
//
// Each row shows its range (self / melee / zone / ≤n zones), what kind of
// attack it makes and what it defends against. Attack and Maneuver buttons
// put the board into targeting mode; the roll happens in AttackDialog.
// Buff jutsu get a "cast" button instead: pick a unit (or self, for
// Personal range) and CastDialog sets the Effect and casts it. Casting also
// works before the fight starts (Setup): no action, initiative bonuses count.
//
// Actions (top): the unit's Standard / Supplemental pools for the round.
// "use" spends one on its own turn; off-turn the button becomes "reflex",
// which spends it as a reflexive action (same pools). A Supplemental takes
// the Standard once none are left — the rules' swap. "+" refunds one this
// round (GM). "Allowance" edits the per-turn counts.
//
// Active jutsu: every jutsu this unit cast that is still up anywhere (buffs,
// armor, aspects, zone effects, constructs — activeJutsuOf), each with a
// Dispel button. Ruling: a caster can dispel its own jutsu at any time, on
// or off its turn, for no action (POST .../dispel/{jutsuId}).
//
// Bottom: the unit's condition — stress boxes and consequence slots
// (EntityCondition) — then a fold-out with chakra, Fate, buffs, armor and
// aspects (EntityDetails). This is the one panel a unit opens, whether it
// was clicked on the board or picked from a tile's unit list.
//
// Moving: once combat has started, units move from the Move button here
// (their own turn, with shifts left) rather than by right-clicking the cube.
//
// The Sprint group holds the movement balance for the round. Movement
// actions generate shifts; moving spends them:
//   Sprint      spends a Standard      → +1 + (Athletics vs TN 0) SDC shifts
//   Quick step  spends a Supplemental  → +1 shift; each one is −3 on later
//                                        Sprint rolls and 1 shift off each Sprint
//   GM −/+                             adjust the shifts (Sprint jutsu, rulings)
// Crossing a border costs 1 + Border shifts; the board refuses moves the
// balance can't cover.
// ---------------------------------------------------------------------------

import BonusTag from "../../../shared/bonus/BonusTag";
import { useState } from "react";
import { DraggablePanel, EntityCondition, EntityDetails } from "./InspectPanel";
import {
  COMBAT_KINDS, GROUP_LABEL, GROUP_ORDER, TYPICAL_DEFENCE,
  groupAbilities, itemKey, rangeBadge, rangeText, rankOf,
  type AbilityGroup, type AbilityItem,
} from "../lib/abilities";
import { armourPenalty, effectsSummary, handsealBlock, type ActiveJutsu } from "../lib/abilities";
import { movementSources } from "../board/movement";
import type { ActionKind, ActionPool, CombatEntity, CombatPhase, EntityAbilities } from "../lib/types";
import { signedDelta } from "../../../shared/bonus/format";

const OPEN_BY_DEFAULT: Record<AbilityGroup, boolean> = {
  attack: true, maneuver: true, sprint: true, buff: true, defence: true,
};

interface SkillsPanelProps {
  entity: CombatEntity;
  phase: CombatPhase;
  /** True when it's this unit's turn in an active combat. */
  isTurn: boolean;
  abilities: EntityAbilities | null;
  loading: boolean;
  error: string | null;
  busy: boolean;
  x: number;
  y: number;
  onSprint: () => void;
  /** Drop the melee weapon in hand (a free action, any time). */
  onDrop: () => void;
  /** Kamui: open the Bend Space action (free; reflexive when not on the unit's turn). */
  onKamuiOpen?: (jutsuId: number, reflexive: boolean) => void;
  onQuickStep: () => void;
  onAdjust: (delta: number) => void;
  onSpendAction: (kind: ActionKind, reflexive: boolean) => void;
  onAdjustAction: (kind: ActionKind, delta: number, perTurn: boolean) => void;
  /** True while this unit is in move mode on the board. */
  isMoving: boolean;
  onMove: () => void;
  onCancelMove: () => void;
  /** Start targeting with an ability (Attack, or Maneuver when `maneuver`). */
  onUse: (item: AbilityItem, maneuver: boolean) => void;
  /** Start targeting with a Buff jutsu. */
  onCast: (item: AbilityItem) => void;
  /** Key (abilities.itemKey) of the ability being targeted, if any. */
  targetingKey: string | null;
  onCancelTarget: () => void;
  onFullDefense: () => void;
  /** Open the consequences form for overflowing stress. */
  onResolveStress: (pendingId: string) => void;
  /** Current round (when buffs run out). */
  round: number;
  /** Unit names by id ("from …" on buffs). */
  nameOf: (entityId: string) => string;
  /** GM controls on buffs / armor; omitted once the fight is over. */
  onRemoveBuff?: (buffId: string) => void;
  onToggleAlt?: (buffId: string, useAlt: boolean) => void;
  onRemoveArmor?: (armorId: string) => void;
  /** This unit's jutsu still up on the board (activeJutsuOf). */
  activeJutsu: ActiveJutsu[];
  /** End one of them everywhere; omitted once the fight is over. */
  onDispel?: (jutsuId: number) => void;
  onClose: () => void;
}

export default function SkillsPanel({
  entity, phase, isTurn, abilities, loading, error, busy,
  x, y, onSprint, onDrop, onKamuiOpen, onQuickStep, onAdjust, onSpendAction, onAdjustAction,
  isMoving, onMove, onCancelMove, onUse, onCast, targetingKey, onCancelTarget,
  onFullDefense, onResolveStress, round, nameOf, onRemoveBuff, onToggleAlt, onRemoveArmor,
  activeJutsu, onDispel, onClose,
}: SkillsPanelProps) {
  const [open, setOpen] = useState(OPEN_BY_DEFAULT);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const grouped = abilities ? groupAbilities(abilities) : null;
  const groups = grouped?.groups ?? null;
  const canUse = phase === "Active" && !entity.isTakenOut && !busy;
  // Cast effects may go up before combat starts (reflexive casting, initiative)
  const canCast = (phase === "Active" || phase === "Setup") && !entity.isTakenOut && !busy;
  const athletics = abilities ? rankOf(abilities.skills, "Athletics") : 0;

  const title = (
    <>
      {entity.name}
      <span style={k.titleSub}>skills</span>
    </>
  );

  return (
    <DraggablePanel x={x} y={y} title={title} onClose={onClose} width={300}>
      <div style={k.chakraRow}>
        <span style={k.metaLabel}>Chakra</span>
        <span style={k.metaVal}>{entity.chakraCurrent} / {entity.chakraMax}</span>
        {isTurn && <span style={k.turnBadge}>acting</span>}
      </div>

      {entity.isTakenOut && <p style={k.warn}>Taken out — can't act.</p>}

      {entity.pendingStress.map(ps => (
        <div key={ps.id} style={k.pending}>
          <span style={{ flex: 1 }}>
            {ps.amount} {ps.track.toLowerCase()} stress doesn't fit the track
          </span>
          <button style={k.useBtn} onClick={() => onResolveStress(ps.id)}>resolve</button>
        </div>
      ))}

      {phase !== "Ended" && (
        <ActionsBlock
          entity={entity} phase={phase} isTurn={isTurn} busy={busy}
          onSpend={onSpendAction} onAdjust={onAdjustAction}
        />
      )}
      {loading && <p style={k.muted}>Loading skills…</p>}
      {error && <p style={k.error}>{error}</p>}

      {entity.held && (
        <div style={k.activeRow}>
          <span style={k.activeText}>
            Holding: {entity.held.name}
            <span style={k.activeSub}>jutsu that need handseals are blocked</span>
          </span>
          <button style={k.dispelBtn} disabled={busy} onClick={onDrop}
            title="Free action, any time: empty the hand. The weapon stays in the inventory.">Drop</button>
        </div>
      )}

      {groups && onKamuiOpen && (() => {
        // Kamui "Bend Space" (features.effects.bendSpace): a free action, opened here
        const kamui = Object.values(groups).flat().find(i => i.kind === "jutsu" && !!i.profile.effects?.bendSpace);
        if (!kamui || kamui.kind !== "jutsu") return null;
        const open = entity.kamuiUses ?? 0;
        const cp = kamui.jutsu.chakraCost;
        const canOpen = open === 0 && phase === "Active" && !(cp !== null && cp > entity.chakraCurrent);
        return (
          <section style={k.section}>
            <p style={k.sources}>
              Kamui: {open > 0 ? `${open} use${open === 1 ? "" : "s"} left (until your next turn)` : "closed"}
              {entity.kamuiBacklash ? ` · backlash ${entity.kamuiBacklash}` : ""}
              {entity.kamuiIgnored ? ` · ${entity.kamuiIgnored} ignored (GM: −1)` : ""}
            </p>
            <button
              style={{ ...k.action, ...(canOpen ? {} : k.disabled) }}
              disabled={!canOpen}
              onClick={() => onKamuiOpen(kamui.jutsu.jutsuId, !isTurn)}
              title={`Free action${isTurn ? "" : " (reflexive, off-turn)"}: ${cp ?? "?"} CP and 1 physical stress for 3 border uses. Then use the zone panel's stretch / compress.`}
            >
              <span style={k.actionName}>Open Kamui</span>
              <span style={k.sub}> · {cp ?? "?"} CP · 1 stress{isTurn ? "" : " · reflexive"}</span>
            </button>
          </section>
        );
      })()}

      {groups && GROUP_ORDER.map(g => {
        const items = groups[g];
        const isOpen = open[g];
        return (
          <section key={g} style={k.section}>
            <button
              style={k.sectionHead}
              onClick={() => setOpen(o => ({ ...o, [g]: !o[g] }))}
              aria-expanded={isOpen}
            >
              <span style={k.caret}>{isOpen ? "▾" : "▸"}</span>
              <span style={{ ...k.sectionTitle, color: GROUP_COLOUR[g] }}>{GROUP_LABEL[g]}</span>
              <span style={k.count}>{items.length}</span>
            </button>

            {isOpen && g === "sprint" && (
              <MovementBlock
                entity={entity} phase={phase} isTurn={isTurn} busy={busy}
                athletics={athletics}
                onSprint={onSprint} onQuickStep={onQuickStep} onAdjust={onAdjust}
                isMoving={isMoving} onMove={onMove} onCancelMove={onCancelMove}
              />
            )}

            {isOpen && g === "defence" && phase === "Active" && (
              entity.isFullDefense
                ? <p style={k.sources}>On Full Defense: +AB to every defence roll, no counterattacks.</p>
                : (
                  <button
                    style={{ ...k.fullDefBtn, ...(canUse && isTurn && entity.actionsLeft.standard > 0 ? {} : k.disabled) }}
                    disabled={!canUse || !isTurn || entity.actionsLeft.standard <= 0}
                    onClick={onFullDefense}
                    title={!isTurn ? `It isn't ${entity.name}'s turn` :
                      "Standard action: do nothing else this round; +AB on every defence roll"}
                  >
                    Full Defense <span style={k.moveBtnSub}>1 Standard · rest of round</span>
                  </button>
                ))}

            {isOpen && (items.length === 0
              ? <p style={k.muted}>None</p>
              : items.map(item => {
                  const key = itemKey(item);
                  return (
                    <AbilityRow
                      key={key}
                      item={item}
                      group={g}
                      chakra={entity.chakraCurrent}
                      canUse={canUse}
                      canCast={canCast}
                      handseal={handsealBlock(entity, item.profile)}
                      up={item.kind === "jutsu" && activeJutsu.some(j => j.jutsuId === item.jutsu.jutsuId && j.up)}
                      setup={phase === "Setup"}
                      reflexive={phase === "Active" && !isTurn}
                      targeting={targetingKey === key}
                      onUse={maneuver => onUse(item, maneuver)}
                      onCast={() => onCast(item)}
                      onCancel={onCancelTarget}
                    />
                  );
                }))}
          </section>
        );
      })}

      {grouped && grouped.hidden > 0 && (
        <p style={k.sources}>
          {grouped.hidden} non-combat skill{grouped.hidden === 1 ? "" : "s"} / jutsu not shown.
        </p>
      )}

      {activeJutsu.length > 0 && (
        <section style={k.condition}>
          <p style={k.activeHead}>Active jutsu</p>
          {activeJutsu.map(j => (
            <div key={j.jutsuId} style={k.activeRow}>
              <span style={k.activeText}>
                {j.name}
                <span style={k.activeSub}>{j.parts.join(" · ")}</span>
              </span>
              {onDispel && (
                <button style={k.dispelBtn} onClick={() => onDispel(j.jutsuId)}
                  title={`${entity.name} ends ${j.name} everywhere (no action)`}>
                  Dispel
                </button>
              )}
            </div>
          ))}
        </section>
      )}

      <section style={k.condition}>
        <EntityCondition entity={entity} />
        <button style={k.detailsToggle} onClick={() => setDetailsOpen(v => !v)} aria-expanded={detailsOpen}>
          {detailsOpen ? "▾" : "▸"} Chakra, buffs, armor &amp; aspects
          {entity.buffs.length > 0 ? ` (${entity.buffs.length} buff${entity.buffs.length === 1 ? "" : "s"})` : ""}
        </button>
        {detailsOpen && (
          <EntityDetails
            entity={entity}
            round={round}
            nameOf={nameOf}
            onRemoveBuff={onRemoveBuff}
            onToggleAlt={onToggleAlt}
            onRemoveArmor={onRemoveArmor}
          />
        )}
      </section>

      <button style={k.closeBtn} onClick={onClose}>Close</button>
    </DraggablePanel>
  );
}

// ── Actions ───────────────────────────────────────────────────────────────────

const ACTION_ROWS: { kind: ActionKind; key: keyof ActionPool; label: string; hint: string }[] = [
  { kind: "Standard",     key: "standard",     label: "Standard",     hint: "Attack, Block, Full Defense, Maneuver or Sprint" },
  { kind: "Supplemental", key: "supplemental", label: "Supplemental", hint: "Activate a seal, maintain a jutsu, quick step, stand up…" },
];

interface ActionsBlockProps {
  entity: CombatEntity;
  phase: CombatPhase;
  isTurn: boolean;
  busy: boolean;
  onSpend: (kind: ActionKind, reflexive: boolean) => void;
  onAdjust: (kind: ActionKind, delta: number, perTurn: boolean) => void;
}

function ActionsBlock({ entity, phase, isTurn, busy, onSpend, onAdjust }: ActionsBlockProps) {
  const [editing, setEditing] = useState(false);
  const active = phase === "Active";
  const left = entity.actionsLeft;
  const per  = entity.actionsPerTurn;

  return (
    <div style={k.actionsBox}>
      <div style={k.actionsHead}>
        <span style={{ ...k.sectionTitle, color: "#B8B3A3", flex: 1 }}>Actions</span>
        <button style={k.linkBtn} onClick={() => setEditing(v => !v)} aria-pressed={editing}>
          {editing ? "done" : "allowance"}
        </button>
      </div>

      {ACTION_ROWS.map(row => {
        const n = left[row.key];
        const max = per[row.key];
        // A Supplemental can always fall back on an unspent Standard.
        // Off-turn, spending is reflexive — same pool, just outside the turn.
        const reflexive = !isTurn;
        const canSpend = active && !entity.isTakenOut && !busy &&
          (n > 0 || (row.kind === "Supplemental" && left.standard > 0));
        const why = !active ? "Combat hasn't started"
          : !canSpend ? "None left"
          : (reflexive ? `Reflexive: use outside ${entity.name}'s turn. ` : "") +
            (n === 0 && row.kind === "Supplemental" ? "None left — this uses the Standard action" : row.hint);
        return (
          <div key={row.kind} style={k.poolRow} title={row.hint}>
            <span style={k.poolName}>{row.label}</span>
            {editing ? (
              <span style={k.poolEdit}>
                <span style={k.metaLabel}>per turn</span>
                <button style={k.stepBtn} disabled={busy || max <= 0}
                  onClick={() => onAdjust(row.kind, -1, true)} aria-label={`Fewer ${row.label} per turn`}>−</button>
                <span style={k.adjustVal}>{max}</span>
                <button style={k.stepBtn} disabled={busy}
                  onClick={() => onAdjust(row.kind, 1, true)} aria-label={`More ${row.label} per turn`}>+</button>
              </span>
            ) : (
              <>
                <span style={k.poolPips} aria-hidden>
                  {Array.from({ length: Math.max(n, max) }, (_, i) => (
                    <span key={i} style={{ ...k.pip, ...(i < n ? {} : k.pipSpent) }} />
                  ))}
                </span>
                <span style={k.poolCount}>{n}/{max}</span>
                {active && (
                  <>
                    <button style={{ ...k.useBtn, ...(reflexive ? k.reflexBtn : {}), ...(canSpend ? {} : k.disabled) }}
                      disabled={!canSpend} onClick={() => onSpend(row.kind, reflexive)} title={why}>
                      {reflexive ? "reflex" : "use"}
                    </button>
                    <button style={k.stepBtn} disabled={busy}
                      onClick={() => onAdjust(row.kind, 1, false)} title={`Give back a ${row.label} this round (GM)`}>+</button>
                  </>
                )}
              </>
            )}
          </div>
        );
      })}

      {entity.standardSwapped && (
        <p style={k.sources}>Standard action used as a third Supplemental.</p>
      )}
      {!active && <p style={k.sources}>Pools refill to the allowance each round.</p>}
    </div>
  );
}

// ── Movement ──────────────────────────────────────────────────────────────────

interface MovementBlockProps {
  entity: CombatEntity;
  phase: CombatPhase;
  isTurn: boolean;
  busy: boolean;
  athletics: number;
  onSprint: () => void;
  onQuickStep: () => void;
  onAdjust: (delta: number) => void;
  isMoving: boolean;
  onMove: () => void;
  onCancelMove: () => void;
}

function MovementBlock({
  entity, phase, isTurn, busy, athletics, onSprint, onQuickStep, onAdjust,
  isMoving, onMove, onCancelMove,
}: MovementBlockProps) {
  if (phase !== "Active") {
    return (
      <p style={k.muted}>
        {phase === "Setup"
          ? "Movement is free until combat starts."
          : "Combat has ended."}
      </p>
    );
  }

  const left = entity.actionsLeft;
  const canAct = isTurn && !entity.isTakenOut && !busy;
  const canSprint = canAct && left.standard > 0;
  const quickUsesStandard = left.supplemental <= 0 && left.standard > 0;
  const canQuick = canAct && (left.supplemental > 0 || left.standard > 0);
  const notTurn = !isTurn ? `It isn't ${entity.name}'s turn` : undefined;
  const sprintMod = -3 * entity.quickSteps;
  const armourMod = armourPenalty(entity, { kind: "skill", name: "Athletics" })?.value ?? 0; // worn armour (rules: Armor)
  const total = entity.movementShifts;
  const remaining = entity.movementRemaining;

  return (
    <div style={k.moveBox}>
      <div style={k.budgetRow}>
        <span style={k.metaLabel}>Movement</span>
        <span style={{ ...k.budgetVal, color: remaining > 0 ? "#E8C27A" : "#8C8A7E" }}>
          {remaining} / {total}
        </span>
        <span style={k.metaLabel}>shifts left</span>
      </div>
      <Pips total={total} spent={entity.movementSpent} />
      <p style={k.sources}>{movementSources(entity)}</p>

      {isMoving ? (
        <button style={{ ...k.moveBtn, ...k.moveBtnCancel }} onClick={onCancelMove}>
          Cancel move <span style={k.moveBtnSub}>Esc</span>
        </button>
      ) : (
        <button
          style={{ ...k.moveBtn, ...(canAct && remaining > 0 ? {} : k.disabled) }}
          disabled={!canAct || remaining <= 0}
          onClick={onMove}
          title={notTurn ?? (entity.isTakenOut ? "Taken out"
            : remaining <= 0 ? "No movement shifts — Sprint or quick step first"
            : "Then right-click a zone on the board")}
        >
          Move <span style={k.moveBtnSub}>{remaining} shift{remaining === 1 ? "" : "s"}</span>
        </button>
      )}

      <div style={k.actionRow}>
        <button
          style={{ ...k.action, ...(canSprint ? {} : k.disabled) }}
          disabled={!canSprint}
          onClick={onSprint}
          title={notTurn ?? (left.standard <= 0 ? "No Standard action left" :
            `Roll Athletics ${athletics}${sprintMod ? ` ${sprintMod}` : ""}${armourMod ? ` ${armourMod} (armour)` : ""} + 4dF vs TN 0, ÷10`)}
        >
          <span style={k.actionName}>Sprint</span>
          <span style={k.actionCost}>1 Standard → 1 + Ath SDC</span>
        </button>
        <button
          style={{ ...k.action, ...(canQuick ? {} : k.disabled) }}
          disabled={!canQuick}
          onClick={onQuickStep}
          title={notTurn ?? (!canQuick ? "No Supplemental (or Standard) left" :
            "+1 shift. −3 on later Sprint rolls and 1 shift off each Sprint this round.")}
        >
          <span style={k.actionName}>Quick step</span>
          <span style={k.actionCost}>
            {quickUsesStandard ? "1 Standard (swap) → +1" : "1 Supplemental → +1"}
          </span>
        </button>
      </div>

      {entity.sprints.map((roll, i) => (
        <p key={i} style={k.roll}>
          {entity.sprints.length > 1 ? `#${i + 1} ` : ""}Ath {roll.athletics}
          {" "}[{roll.dice.map(d => (d > 0 ? `+${d}` : `${d}`)).join(" ")}]
          {roll.modifier ? ` ${roll.modifier}` : ""} = {roll.total}
          {" → "}SDC {roll.sdc} → <b>{Math.max(0, roll.shifts - entity.quickSteps)}</b> shifts
          {entity.quickSteps ? ` (${roll.shifts} − ${entity.quickSteps} for quick steps)` : ""}
        </p>
      ))}
      {entity.quickSteps > 0 && (
        <p style={k.sources}>
          {entity.quickSteps} quick step{entity.quickSteps > 1 ? "s" : ""}: next Sprint rolls at {sprintMod},
          and every Sprint loses {entity.quickSteps} shift{entity.quickSteps > 1 ? "s" : ""}.
        </p>
      )}

      <div style={k.adjustRow}>
        <span style={k.metaLabel}>GM adjust</span>
        <button style={k.stepBtn} onClick={() => onAdjust(-1)} disabled={busy}
          title="Remove a shift (can't go below what's been spent)">−</button>
        <span style={k.adjustVal}>
          {signedDelta(entity.movementAdjustment)}
        </span>
        <button style={k.stepBtn} onClick={() => onAdjust(1)} disabled={busy}
          title="Add a shift (e.g. a Sprint jutsu)">+</button>
      </div>
    </div>
  );
}

function Pips({ total, spent }: { total: number; spent: number }) {
  if (total <= 0) return null;
  const n = Math.min(total, 24);
  return (
    <div style={k.pips} aria-hidden>
      {Array.from({ length: n }, (_, i) => (
        <span key={i} style={{ ...k.pip, ...(i < spent ? k.pipSpent : {}) }} />
      ))}
      {total > n && <span style={k.metaLabel}>+{total - n}</span>}
    </div>
  );
}

// ── Rows ──────────────────────────────────────────────────────────────────────

interface AbilityRowProps {
  item: AbilityItem;
  group: AbilityGroup;
  chakra: number;
  /** Why this unit can't use it (holding a weapon), or null. */
  handseal: string | null;
  /** A persistent jutsu that is already up: attacks with it need no handseals. */
  up: boolean;
  canUse: boolean;
  canCast: boolean;
  setup: boolean;
  /** Not this unit's turn — using it is a reflexive action. */
  reflexive: boolean;
  targeting: boolean;
  onUse: (maneuver: boolean) => void;
  onCast: () => void;
  onCancel: () => void;
}

function AbilityRow({ item, group, chakra, handseal, up, canUse, canCast, setup, reflexive, targeting, onUse, onCast, onCancel }: AbilityRowProps) {
  const p = item.profile;
  const atk = p.attackKinds.filter(kd => COMBAT_KINDS.includes(kd));
  const def = p.defendsAgainst.filter(kd => COMBAT_KINDS.includes(kd));
  const range = p.rangeByEffect?.length
    ? `${rangeBadge(p.rangeByEffect[0])}–${rangeBadge(p.rangeByEffect[p.rangeByEffect.length - 1])}`
    : rangeBadge(p.range);

  const isJutsu = item.kind === "jutsu";
  const cp = isJutsu ? item.jutsu.chakraCost : null;
  const lowChakra = cp !== null && cp > chakra;

  // Which buttons this group offers
  const showAttack   = group === "attack" && p.canAttack;
  const showManeuver = (group === "attack" || group === "maneuver") && p.canManeuver;
  // Cast effects: buffs etc. under Buff; a movement jutsu under Movement
  const castTarget   = p.effects?.castTarget ?? "unit";
  // Rapid Rejuvenation is a heal on an ally (POST .../rejuvenate), shown where casts are
  const healing      = !!p.effects?.rejuvenate;
  const showCast     = (!!p.effects?.cast || healing) && (group === "buff" || (group === "sprint" && castTarget === "move"));
  const pickText     = healing ? "right-click an ally in melee range"
    : castTarget === "zone" ? "right-click the zone"
    : castTarget === "move" ? "right-click where to go" : "right-click the target (yourself included)";
  // Melee / Ranged Weapons can't attack without a carried weapon (server: ChooseWeapon)
  const unarmed = !!p.needsWeapon && !p.weapons?.length;
  const castable = canCast && !lowChakra && !handseal && !(healing && setup); // a heal is a combat action
  const attackBlock = up ? null : handseal;
  const usable = canUse && !lowChakra && !attackBlock;
  const actionLabel = p.action === "Supplemental" ? "Supplemental" : "Standard";
  const canAttack = usable && !unarmed;
  const useTitle = attackBlock ? `Blocked: ${attackBlock}`
    : lowChakra ? "Not enough chakra"
    : !canUse ? "Only during combat"
    : `${reflexive ? "Reflexive — outside this unit's turn. " : ""}Costs 1 ${actionLabel}. Then right-click a target on the board.`;

  const title = [
    isJutsu ? item.jutsu.description : null,
    `Range: ${rangeText(p.range)}${p.rangeByEffect?.length ? " (grows with Effect)" : ""}`,
    atk.length ? `Attack: ${atk.join("/")} — defended by ${atk.map(kd => TYPICAL_DEFENCE[kd]).join("; ")}` : null,
    def.length ? `Defends against: ${def.join(", ")}` : null,
    p.weapons?.length ? `Carries: ${p.weapons.map(w => `${w.name} (Weapon:${w.rating})`).join(", ")}` : null,
    unarmed ? "No weapon carried" : p.weapon ? `Weapon:${p.weapon}${isJutsu ? " + Effect" : ""}` : (isJutsu && p.canAttack ? "Weapon: Effect" : null),
    p.counters ? "Counterattacks in melee" : null,
    p.noCounter ? "Can't be counterattacked" : null,
    p.effects ? `Cast: ${effectsSummary(p.effects)}` : null,
  ].filter(Boolean).join("\n");

  return (
    <div style={{ ...k.abilityRow, ...(targeting ? k.rowTargeting : {}), opacity: lowChakra ? 0.55 : 1 }} title={title}>
      <div style={k.row}>
        <span style={isJutsu ? k.kindJutsu : k.kindSkill}>{isJutsu ? "jutsu" : "skill"}</span>
        <span style={k.name}>
          {isJutsu ? item.jutsu.name : item.skill.name}
          {!isJutsu && item.skill.specialization ? ` (${item.skill.specialization})` : ""}
          <span style={k.sub}>
            {isJutsu ? `${item.jutsu.type}${item.jutsu.element !== "None" ? ` · ${item.jutsu.element}` : ""}` : ""}
            {isJutsu && cp !== null ? ` · ${cp}${p.cpPerEffect.length > 1 ? "+" : ""} CP` : ""}
            {lowChakra ? " · not enough chakra" : ""}
            {(showCast ? handseal : attackBlock) ? ` · blocked: ${handseal}` : ""}
          </span>
        </span>
        <span style={k.rangeBadge} title={rangeText(p.range)}>{range}</span>
        <span style={k.rank} title={isJutsu ? "Jutsu level (rolled)" : "Skill rank (rolled)"}>
          {isJutsu ? `Lv ${p.rank}` : p.rank}
          {!isJutsu && p.stuntBonus ? (
            <>{" "}<BonusTag parts={[{ name: p.stuntLabel ?? "Stunts", value: p.stuntBonus }]} note="On rolls; AB unchanged." /></>
          ) : null}
        </span>
      </div>

      <div style={k.chips}>
        {group !== "defence" && atk.map(kd => <span key={kd} style={k.atkChip}>{kd}</span>)}
        {group === "defence" && def.map(kd => <span key={kd} style={k.defChip}>vs {kd}</span>)}
        {showAttack && unarmed && <span style={{ ...k.metaChip, color: "#D9A441" }}>no weapon</span>}
        {group !== "defence" && p.weapon > 0 && !unarmed && <span style={k.metaChip}>W:{p.weapon}</span>}
        {p.action === "Supplemental" && group !== "defence" && <span style={k.metaChip}>supp</span>}
        {group !== "defence" && p.area && (
          <span style={k.metaChip} title="Area: one roll, every target caught defends on its own">
            AOE {p.area.mode === "zone" ? "zone" : p.area.mode === "zones" ? "zones" : p.area.mode === "melee" ? "+melee" : `≤${p.area.maxTargets ?? "N"}`}
          </span>
        )}
        {p.effects && (showCast || !p.effects.cast) && <span style={k.metaChip}>{effectsSummary(p.effects)}</span>}

        <span style={{ flex: 1 }} />
        {targeting ? (
          <button style={{ ...k.useBtn, ...k.cancelBtn }} onClick={onCancel}>cancel</button>
        ) : (
          <>
            {showAttack && (
              <button style={{ ...k.useBtn, ...(reflexive ? k.reflexBtn : {}), ...(canAttack ? {} : k.disabled) }}
                disabled={!canAttack} onClick={() => onUse(false)}
                title={unarmed ? `No weapon for ${p.name}. Add one to the character's inventory, then reload the board.` : useTitle}>
                {reflexive ? "attack (reflex)" : "attack"}
              </button>
            )}
            {showManeuver && (
              <button style={{ ...k.useBtn, ...(reflexive ? k.reflexBtn : {}), ...(usable ? {} : k.disabled) }}
                disabled={!usable} onClick={() => onUse(true)} title={useTitle}>
                maneuver
              </button>
            )}
            {showCast && (
              <button style={{ ...k.useBtn, ...(reflexive ? k.reflexBtn : {}), ...(castable ? {} : k.disabled) }}
                disabled={!castable} onClick={onCast}
                title={lowChakra ? "Not enough chakra" : !canCast ? "Only before or during combat"
                  : setup ? `Before combat: no action spent; initiative bonuses count. Then ${pickText}.`
                  : `${reflexive ? "Reflexive — outside this unit's turn. " : ""}Costs 1 ${actionLabel}. Then ${pickText}.`}>
                {healing ? (reflexive ? "heal (reflex)" : "heal")
                  : castTarget === "move" ? (reflexive ? "move (reflex)" : "move") : reflexive ? "cast (reflex)" : "cast"}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const GROUP_COLOUR: Record<AbilityGroup, string> = {
  attack:   "#D9774A",
  maneuver: "#B07AD9",
  sprint:   "#E8C27A",
  buff:     "#5CA88A",
  defence:  "#4A90D9",
};

const mono = "'IBM Plex Mono', monospace";
const cond = "'Barlow Condensed', sans-serif";

const k: Record<string, React.CSSProperties> = {
  condition: {
    borderTop: "1px solid #3A3A44",
    marginTop: "0.5rem",
    paddingTop: "0.25rem",
  },
  activeHead: {
    margin: "0.3rem 0 0.2rem",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "13px",
    letterSpacing: "0.05em",
    textTransform: "uppercase",
    color: "#B08D57",
  },
  activeRow: { display: "flex", alignItems: "center", gap: "0.4rem", padding: "0.15rem 0" },
  activeText: { flex: 1, minWidth: 0, display: "flex", flexDirection: "column", fontSize: "13px", color: "#E8E3D3" },
  activeSub: { fontFamily: "'IBM Plex Mono', monospace", fontSize: "10px", color: "#9A958A" },
  dispelBtn: {
    background: "#15151A",
    color: "#D9A441",
    border: "1px solid #6B5A33",
    borderRadius: "3px",
    padding: "0.15rem 0.5rem",
    fontSize: "11px",
    cursor: "pointer",
  },
  detailsToggle: {
    background: "none",
    border: "none",
    color: "#B08D57",
    cursor: "pointer",
    padding: "0.4rem 0 0.2rem",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "13px",
    letterSpacing: "0.05em",
    textTransform: "uppercase",
    textAlign: "left",
  },
  titleSub: { fontFamily: mono, fontSize: "9px", color: "#5C5A50", marginLeft: "6px" },
  chakraRow: { display: "flex", alignItems: "center", gap: "0.4rem" },
  metaLabel: { fontFamily: mono, fontSize: "9px", color: "#5C5A50", textTransform: "uppercase" },
  metaVal: { fontFamily: mono, fontSize: "12px", color: "#8CB4D9" },
  turnBadge: {
    marginLeft: "auto", fontFamily: mono, fontSize: "9px", color: "#E8C27A",
    border: "1px solid #5A4A2A", borderRadius: "3px", padding: "0 4px",
  },
  section: { display: "flex", flexDirection: "column", gap: "3px", borderTop: "1px solid #2A2A30", paddingTop: "4px" },
  sectionHead: {
    display: "flex", alignItems: "center", gap: "0.35rem",
    background: "transparent", border: "none", padding: "2px 0", cursor: "pointer", textAlign: "left",
  },
  caret: { color: "#5C5A50", fontSize: "10px", width: "10px" },
  sectionTitle: { fontFamily: cond, fontSize: "14px", letterSpacing: "0.05em", textTransform: "uppercase", flex: 1 },
  count: { fontFamily: mono, fontSize: "10px", color: "#5C5A50" },
  row: { display: "flex", alignItems: "center", gap: "0.4rem", padding: "3px 2px" },
  kindSkill: {
    fontFamily: mono, fontSize: "8px", color: "#8C8A7E", border: "1px solid #3A3A40",
    borderRadius: "3px", padding: "0 3px", flexShrink: 0,
  },
  kindJutsu: {
    fontFamily: mono, fontSize: "8px", color: "#B08D57", border: "1px solid #5A4A2A",
    borderRadius: "3px", padding: "0 3px", flexShrink: 0,
  },
  name: { flex: 1, fontSize: "13px", color: "#E8E3D3", display: "flex", flexDirection: "column", minWidth: 0 },
  sub: { fontFamily: mono, fontSize: "9px", color: "#5C5A50" },
  rank: { fontFamily: mono, fontSize: "12px", color: "#E8C27A", flexShrink: 0 },
  muted: { fontFamily: mono, fontSize: "11px", color: "#3A3838", margin: 0 },
  warn: { fontSize: "12px", color: "#D94A4A", margin: 0 },
  error: { fontSize: "12px", color: "#D4564E", margin: 0 },
  moveBox: {
    display: "flex", flexDirection: "column", gap: "4px",
    padding: "6px", border: "1px solid #3A3220", borderRadius: "4px", background: "#1F1D18",
    marginBottom: "2px",
  },
  budgetRow: { display: "flex", alignItems: "baseline", gap: "0.4rem" },
  budgetVal: { fontFamily: mono, fontSize: "16px", fontWeight: "bold" },
  sources: { fontFamily: mono, fontSize: "9px", color: "#5C5A50", margin: 0 },
  pips: { display: "flex", flexWrap: "wrap", gap: "3px", alignItems: "center" },
  pip: { width: "9px", height: "9px", borderRadius: "2px", background: "#E8C27A" },
  pipSpent: { background: "#3A3A40" },
  actionRow: { display: "flex", gap: "4px" },
  action: {
    flex: 1, display: "flex", flexDirection: "column", alignItems: "flex-start",
    background: "#2A2415", border: "1px solid #5A4A2A", borderRadius: "4px",
    padding: "4px 6px", cursor: "pointer",
  },
  actionName: { fontFamily: cond, fontSize: "14px", color: "#E8C27A" },
  actionCost: { fontFamily: mono, fontSize: "8px", color: "#8C8A7E" },
  disabled: { opacity: 0.4, cursor: "default" },
  roll: { fontFamily: mono, fontSize: "10px", color: "#B8B3A3", margin: 0 },
  adjustRow: { display: "flex", alignItems: "center", gap: "0.35rem" },
  adjustVal: { fontFamily: mono, fontSize: "11px", color: "#8C8A7E", minWidth: "18px", textAlign: "center" },
  actionsBox: {
    display: "flex", flexDirection: "column", gap: "3px",
    padding: "6px", border: "1px solid #2A2A30", borderRadius: "4px", background: "#18181D",
  },
  actionsHead: { display: "flex", alignItems: "center" },
  linkBtn: {
    background: "transparent", border: "none", color: "#B08D57", cursor: "pointer",
    fontFamily: mono, fontSize: "9px", padding: 0, textDecoration: "underline",
  },
  poolRow: { display: "flex", alignItems: "center", gap: "0.4rem", minHeight: "20px" },
  poolName: { fontFamily: cond, fontSize: "13px", color: "#E8E3D3", width: "78px", flexShrink: 0 },
  poolPips: { display: "flex", gap: "3px", flex: 1, flexWrap: "wrap" },
  poolCount: { fontFamily: mono, fontSize: "10px", color: "#8C8A7E", minWidth: "24px", textAlign: "right" },
  poolEdit: { display: "flex", alignItems: "center", gap: "0.35rem", flex: 1, justifyContent: "flex-end" },
  useBtn: {
    background: "#2A2415", border: "1px solid #5A4A2A", borderRadius: "3px", color: "#E8C27A",
    fontFamily: mono, fontSize: "9px", padding: "1px 6px", cursor: "pointer",
  },
  reflexBtn: { border: "1px solid #2A4A5A", color: "#8CB4D9", background: "#15222A" },
  moveBtn: {
    display: "flex", alignItems: "baseline", justifyContent: "center", gap: "0.5rem",
    background: "#B08D57", color: "#15151A", border: "none", borderRadius: "4px",
    padding: "5px 8px", fontFamily: cond, fontSize: "15px", cursor: "pointer",
  },
  moveBtnCancel: { background: "transparent", color: "#E8C27A", border: "1px solid #B08D57" },
  moveBtnSub: { fontFamily: mono, fontSize: "9px", opacity: 0.75 },
  closeBtn: {
    alignSelf: "flex-end", background: "transparent", border: "1px solid #3A3A40",
    borderRadius: "4px", color: "#8C8A7E", fontFamily: cond, fontSize: "13px",
    padding: "3px 12px", cursor: "pointer", marginTop: "2px",
  },
  abilityRow: {
    display: "flex", flexDirection: "column", gap: "2px",
    padding: "3px 4px", borderRadius: "4px", border: "1px solid transparent",
  },
  rowTargeting: { border: "1px solid #D9774A", background: "#2A1C15" },
  chips: { display: "flex", alignItems: "center", gap: "3px", flexWrap: "wrap", paddingLeft: "34px" },
  atkChip: {
    fontFamily: mono, fontSize: "8px", color: "#D9774A", border: "1px solid #5A3420",
    borderRadius: "3px", padding: "0 3px",
  },
  defChip: {
    fontFamily: mono, fontSize: "8px", color: "#4A90D9", border: "1px solid #20405A",
    borderRadius: "3px", padding: "0 3px",
  },
  metaChip: {
    fontFamily: mono, fontSize: "8px", color: "#8C8A7E", border: "1px solid #3A3A40",
    borderRadius: "3px", padding: "0 3px",
  },
  rangeBadge: {
    fontFamily: mono, fontSize: "9px", color: "#B8B3A3", background: "#2A2A30",
    borderRadius: "3px", padding: "0 4px", flexShrink: 0,
  },
  cancelBtn: { background: "transparent", color: "#D9774A", border: "1px solid #D9774A" },
  pending: {
    display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "12px", color: "#D94A4A",
    padding: "4px 6px", border: "1px solid #5A2420", borderRadius: "4px", background: "#2A1515",
  },
  fullDefBtn: {
    display: "flex", alignItems: "baseline", justifyContent: "center", gap: "0.5rem",
    background: "#15222A", color: "#8CB4D9", border: "1px solid #2A4A5A", borderRadius: "4px",
    padding: "4px 8px", fontFamily: cond, fontSize: "14px", cursor: "pointer",
  },
  stepBtn: {
    background: "transparent", border: "1px solid #3A3A40", borderRadius: "3px",
    color: "#8C8A7E", width: "20px", height: "18px", lineHeight: 1, cursor: "pointer", padding: 0,
  },
};
