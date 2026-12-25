// ---------------------------------------------------------------------------
// CombatBoardPage.tsx
// The combat board: puts the canvas, the panels and the dialogs together.
//   hooks/useCombatSession   the fight, and every change to it
//   hooks/useBoardScene      the isometric canvas (board/boardScene.ts):
//                            pan, zoom, clicks, moving units, drawing
//   hooks/useTargeting       picking who an ability is used on
//   panels/                  turn tracker, skills panel, zone panel, chips
//   dialogs/                 attacks, casts, stress, adding characters
//
// Rules: Combat (Initiative, Actions, Movement). Before combat starts,
// placement is free and a right-click picks a unit up. In combat a unit
// moves from its skills panel, on its own turn, with the shifts it has;
// Shift + right-click is the GM's override. The server checks everything
// again.
// ---------------------------------------------------------------------------

import { useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";

import { errorText, noticeTone } from "../../../shared/api";

import type { MoveHover, MoveState, RouteInfo } from "../board/moveMode";
import { budgetApplies } from "../board/movement";
import AbilityDialogs from "../dialogs/AbilityDialogs";
import { ObjectAttackFor } from "../dialogs/ObjectAttackDialog";
import AddCharacterDialog from "../dialogs/AddCharacterDialog";
import AmbushDialog from "../dialogs/AmbushDialog";
import StressDialog from "../dialogs/StressDialog";
import { useAbilityLoader, useUnitAbilities } from "../hooks/useAbilities";
import { useBoardScene } from "../hooks/useBoardScene";
import { useCombatSession } from "../hooks/useCombatSession";
import { useGridMode } from "../hooks/useGridMode";
import { useNotice } from "../hooks/useNotice";
import { useTargeting } from "../hooks/useTargeting";
import { activeJutsuOf, itemKey, type AbilityItem } from "../lib/abilities";
import type { Splash } from "../lib/targeting";
import type { CardinalDir, CombatSession, PanelKind } from "../lib/types";
import { downloadCombatLog } from "../lib/downloadLog";
import { activeEntityOf, centreZone, neighbourZone, zoneOf } from "../lib/zones";
import { MoveChip, TargetingChip, useCursorChip } from "../panels/CursorChip";
import { ZonePanel, ZonePicker } from "../panels/InspectPanel";
import SkillsPanel from "../panels/SkillsPanel";
import TurnTracker from "../panels/TurnTracker";

const SKILLS_PANEL_W = 300;

export default function CombatBoardPage() {
  const { id }   = useParams<{ id: string }>();
  const navigate = useNavigate();

  const [notice, notify] = useNotice();
  const [downloadingLog, setDownloadingLog] = useState(false);
  const { session, loading, error, setError, act, submit } = useCombatSession(id, notify);
  const target = useTargeting(session, notify);
  const [gridMode, toggleGrid] = useGridMode();

  // Panels and dialogs
  const [panel, setPanel]                 = useState<PanelKind | null>(null);
  const [highlightEdge, setHighlightEdge] = useState<CardinalDir | null>(null);
  const [selectedId, setSelectedId]       = useState<string | null>(null);
  /** An object being attacked, and the unit attacking it (the selected one, else whoever's turn it is). */
  const [objectAttack, setObjectAttack]   = useState<{ objectId: string; attackerId: string } | null>(null);
  const [addDialog, setAddDialog]         = useState<{ zoneId: string | null } | null>(null);
  const [stressFor, setStressFor]         = useState<{ entityId: string; pendingId: string | null } | null>(null);
  const [turnBusy, setTurnBusy]           = useState(false);
  const [ambushOpen, setAmbushOpen]       = useState(false);
  const [unitBusy, setUnitBusy]           = useState(false);

  const abilities = useAbilityLoader(id);
  const selectedAbilities = useUnitAbilities(abilities, selectedId);

  // What the board is doing, for the chip at the pointer
  const chip = useCursorChip();
  const [moving, setMoving]       = useState<MoveState | null>(null);
  const [moveHover, setMoveHover] = useState<MoveHover | null>(null);
  const [route, setRoute]         = useState<RouteInfo | null>(null);
  const [splash, setSplash]       = useState<Splash | null>(null);

  function openPanel(next: PanelKind | null) {
    setPanel(next);
    setHighlightEdge(null);
  }

  const mountRef = useRef<HTMLDivElement>(null);
  const scene = useBoardScene(mountRef, {
    session, gridMode, highlightEdge,
    targeting: target.targeting,
    reach: target.reach,
    panelZoneId: panel?.kind === "zone" ? panel.zone.id : null,
    onError: setError,
    events: {
      onPointer: chip.moveTo,
      onNotice: notify,
      onPanel: openPanel,
      onSelectUnit: setSelectedId,
      onMoving: setMoving,
      onMoveHover: setMoveHover,
      onRoute: setRoute,
      onMove: (entityId, zoneId, force) => act("POST", `/entities/${entityId}/move`, "Move failed.", { zoneId, force }),
      onSplash: setSplash,
      onPickUnit: target.pickUnit,
      onPickArea: target.pickArea,
      onPickZone: target.pickZone,
      onCancelTargeting: target.cancel,
    },
  });

  // ── Actions ────────────────────────────────────────────────────────────────

  /** Start, next turn, end round. */
  async function turnAction(path: string) {
    setTurnBusy(true);
    await act("POST", path, "Action failed.");
    setTurnBusy(false);
  }

  /** Sprint, quick step, action pools, Full Defense for the selected unit. */
  async function unitAction(path: string, body?: unknown) {
    setUnitBusy(true);
    await act("POST", `/entities/${selectedId}${path}`, "Action failed.", body);
    setUnitBusy(false);
  }

  function startAbility(item: AbilityItem, maneuver: boolean, buff = false) {
    if (!selectedId) return;
    scene?.cancelMove();
    openPanel(null);
    target.start(selectedId, item, maneuver, buff);
  }

  /** Saves the combat log so far; works mid-fight, not only from the summary. */
  async function downloadBoardLog() {
    if (!id || downloadingLog) return;
    setDownloadingLog(true);
    try {
      await downloadCombatLog(id);
    } catch (err) {
      notify(errorText(err, "Couldn't download the log."), noticeTone(err));
    } finally {
      setDownloadingLog(false);
    }
  }

  /**
   * Ends the fight (results are not committed) and opens the summary with
   * every combatant's stats and the log download. An already-ended fight
   * just goes to the summary.
   */
  async function endFight() {
    if (session?.phase !== "Ended") {
      if (!window.confirm("End this fight? No more turns or rolls can be made.")) return;
      if (!await act("POST", "/end", "Couldn't end the fight.")) return;
    }
    navigate(`/combat/${id}/summary`);
  }

  // ── Render ─────────────────────────────────────────────────────────────────

  const ended    = session?.phase === "Ended";
  const nameOf   = (eid: string) => session?.entities[eid]?.name ?? "someone";
  const selected = (selectedId && session?.entities[selectedId]) || null;
  const unitPath = selected ? `/entities/${selected.id}` : "";
  // The panel holds a snapshot; show live data so edits (borders) appear
  const liveZone = panel?.kind === "zone" ? session?.zones.find(z => z.id === panel.zone.id) ?? panel.zone : null;
  // The unit with Kamui open steers the zone panel's stretch / compress rows
  const kamuiUser = session ? Object.values(session.entities).find(e => (e.kamuiUses ?? 0) > 0) ?? null : null;
  const zoneAct  = (method: string, path: string, body?: unknown) => void act(method, path, "Couldn't change it.", body);

  const stressUnit = stressFor ? session?.entities[stressFor.entityId] : undefined;
  const pendingStress = stressUnit?.pendingStress.find(ps => ps.id === stressFor?.pendingId) ?? stressUnit?.pendingStress[0];

  return (
    <div style={s.page}>
      <header style={s.header}>
        <button style={s.backBtn} onClick={() => navigate("/combat/new")}>← Back</button>
        {session && (
          <div style={s.headerMeta}>
            <span style={s.sessionName}>{session.name}</span>
            <span style={s.pill}>{session.isCanonical ? "Canonical" : "Theoretical"}</span>
            <span style={s.pill}>
              {session.phase === "Setup" ? "Not started" : session.phase === "Ended" ? "Ended" : `Round ${session.round}`}
            </span>
            <span style={s.pill}>{session.zones.length} zones</span>
          </div>
        )}
        <button
          style={{ ...s.gridToggle, ...(gridMode ? s.gridToggleOn : {}) }}
          onClick={toggleGrid}
          aria-pressed={gridMode}
          title="Move along the grid one zone at a time (G)"
        >
          <span style={{ ...s.gridToggleDot, ...(gridMode ? s.gridToggleDotOn : {}) }} />
          Grid movement {gridMode ? "on" : "off"}
        </button>
        {session && (
          <button style={s.logBtn} onClick={downloadBoardLog} disabled={downloadingLog}>
            {downloadingLog ? "Preparing…" : "Download log"}
          </button>
        )}
        {session && (
          <button style={s.endFightBtn} onClick={endFight}>
            {session.phase === "Ended" ? "View results" : "End fight"}
          </button>
        )}
      </header>

      <div style={s.boardWrap}>
        {loading && <div style={s.statusOverlay}><p style={s.status}>Loading session…</p></div>}
        {error   && <div style={s.statusOverlay}><p style={s.errorText}>{error}</p></div>}
        {!loading && !error && <div ref={mountRef} style={s.canvasMount} />}

        {session && (
          <TurnTracker
            session={session}
            busy={turnBusy}
            onStart={() => turnAction("/start")}
            onAmbush={() => setAmbushOpen(true)}
            onNextTurn={() => turnAction("/next-turn")}
            onEndRound={() => turnAction("/end-round")}
            onAddCharacter={() => setAddDialog({ zoneId: centreZone(session.zones)?.id ?? null })}
          />
        )}

        {session && ambushOpen && (
          <AmbushDialog
            entities={session.entities}
            onStart={body => submit<CombatSession>("/start", body)}
            onClose={() => setAmbushOpen(false)}
          />
        )}

        {session && addDialog && (
          <AddCharacterDialog
            zones={session.zones}
            entities={session.entities}
            defaultZoneId={addDialog.zoneId}
            onAdd={async (characterId, zoneId) => { await submit("/entities/from-character", { characterId, zoneId }); }}
            onClose={() => setAddDialog(null)}
          />
        )}

        {panel?.kind === "picker" && (
          <ZonePicker
            zone={panel.zone}
            entities={panel.entities}
            x={panel.x} y={panel.y}
            onSelectZone={() => openPanel({ kind: "zone", zone: panel.zone, x: panel.x, y: panel.y })}
            onSelectEntity={entity => {
              // Same as clicking the cube: the unit's one panel (SkillsPanel)
              openPanel(null);
              setSelectedId(entity.id);
            }}
            onClose={() => openPanel(null)}
          />
        )}

        {panel?.kind === "zone" && liveZone && (
          <ZonePanel
            zone={liveZone}
            x={panel.x} y={panel.y}
            highlightEdge={highlightEdge}
            onHighlight={edge => setHighlightEdge(prev => prev === edge ? null : edge)}
            onClose={() => openPanel(null)}
            onAddCharacter={ended ? undefined : () => {
              setAddDialog({ zoneId: panel.zone.id });
              openPanel(null);
            }}
            onSetBorder={ended ? undefined : (dir, value) =>
              void act("PUT", `/zones/${liveZone.id}/border`, "Couldn't change the border.", { direction: dir, value })}
            kamui={{
              uses: kamuiUser?.kamuiUses ?? 0,
              userZone: kamuiUser && session ? zoneOf(session.zones, kamuiUser.id) ?? null : null,
              zones: session?.zones ?? [],
              edges: session?.kamuiEdges ?? [],
              onBend: ended || !kamuiUser || !session ? undefined : (dir, delta) => {
                const n = neighbourZone(session.zones, liveZone, dir);
                if (n) void act("POST", `/entities/${kamuiUser.id}/kamui/bend`, "Couldn't bend space.",
                  { zoneAId: liveZone.id, zoneBId: n.id, delta });
              },
              onCancel: ended || !session ? undefined : dir => {
                const n = neighbourZone(session.zones, liveZone, dir);
                const change = n ? (session.kamuiEdges ?? []).find(e =>
                  (e.zoneAId === liveZone.id && e.zoneBId === n.id) || (e.zoneAId === n.id && e.zoneBId === liveZone.id)) : undefined;
                if (n && change) void act("POST", `/entities/${change.casterId}/kamui/cancel`, "Couldn't cancel Kamui.",
                  { zoneAId: liveZone.id, zoneBId: n.id });
              },
            }}
            zoneEffects={(session?.zoneEffects ?? []).filter(e => e.zoneIds.includes(liveZone.id))}
            constructs={(session?.constructs ?? []).filter(c => c.zoneId === liveZone.id)}
            nameOf={nameOf}
            round={session?.round ?? 0}
            onEndZoneEffect={ended ? undefined : effectId => zoneAct("DELETE", `/zone-effects/${effectId}`)}
            onEndConstruct={ended ? undefined : constructId => zoneAct("DELETE", `/constructs/${constructId}`)}
            onDamageConstruct={ended ? undefined : (constructId, amount) =>
              zoneAct("POST", `/constructs/${constructId}/damage`, { amount })}
            onAddObject={ended ? undefined : (name, durability) =>
              void act("POST", "/objects", "Couldn't add the object.", { name, zoneId: liveZone.id, durability })}
            canAttackObject={!!(selectedId ?? (session ? activeEntityOf(session) : null))}
            onAttackObject={ended ? undefined : constructId => {
              const attackerId = selectedId ?? (session ? activeEntityOf(session) : null);
              if (attackerId) setObjectAttack({ objectId: constructId, attackerId });
            }}
          />
        )}


        {session && selected && (
          <SkillsPanel
            key={selected.id}
            entity={selected}
            phase={session.phase}
            isTurn={activeEntityOf(session) === selected.id}
            abilities={selectedAbilities.data}
            loading={!selectedAbilities.data && !selectedAbilities.error}
            error={selectedAbilities.error}
            busy={unitBusy}
            x={window.innerWidth - SKILLS_PANEL_W - 40}
            y={70}
            onSprint={() => unitAction("/sprint")}
            onDrop={() => unitAction("/drop")}
            onKamuiOpen={(jutsuId, reflexive) => unitAction("/kamui/open", { ability: { kind: "jutsu", jutsuId }, reflexive })}
            onQuickStep={() => unitAction("/quick-step")}
            onAdjust={delta => unitAction("/movement-adjust", { delta })}
            onSpendAction={(kind, reflexive) => unitAction("/actions/spend", { kind, reflexive })}
            onAdjustAction={(kind, delta, perTurn) => unitAction("/actions/adjust", { kind, delta, perTurn })}
            onUse={(item, maneuver) => startAbility(item, maneuver)}
            onCast={item => startAbility(item, false, true)}
            targetingKey={target.targeting?.entityId === selected.id ? itemKey(target.targeting.item) : null}
            onCancelTarget={target.cancel}
            onFullDefense={() => unitAction("/full-defense")}
            onResolveStress={pendingId => setStressFor({ entityId: selected.id, pendingId })}
            round={session.round}
            nameOf={nameOf}
            onRemoveBuff={ended ? undefined : buffId =>
              void act("DELETE", `${unitPath}/buffs/${buffId}`, "Couldn't remove the buff.")}
            onToggleAlt={ended ? undefined : (buffId, useAlt) =>
              void act("PATCH", `${unitPath}/buffs/${buffId}`, "Couldn't change the buff.", { useAlt })}
            onRemoveArmor={ended ? undefined : armorId =>
              void act("DELETE", `${unitPath}/armors/${armorId}`, "Couldn't remove the armor.")}
            activeJutsu={activeJutsuOf(session, selected.id)}
            onDispel={ended ? undefined : jutsuId => zoneAct("POST", `${unitPath}/dispel/${jutsuId}`)}
            isMoving={moving?.entityId === selected.id}
            onMove={() => scene?.startMove(selected.id)}
            onCancelMove={() => scene?.cancelMove()}
            onClose={() => setSelectedId(null)}
          />
        )}

        {session && objectAttack && (
          <ObjectAttackFor
            session={session}
            objectId={objectAttack.objectId}
            attackerId={objectAttack.attackerId}
            abilities={abilities}
            submit={submit}
            onClose={() => setObjectAttack(null)}
          />
        )}

        {session && target.dialog && (
          <AbilityDialogs
            session={session}
            dialog={target.dialog}
            abilities={abilities}
            submit={submit}
            onResolveStress={entityId => setStressFor({ entityId, pendingId: null })}
            onClose={target.closeDialog}
          />
        )}

        {stressUnit && pendingStress && (
          <StressDialog
            key={pendingStress.id}
            entity={stressUnit}
            pending={pendingStress}
            onSubmit={async body => { await submit(`/entities/${stressUnit.id}/absorb`, body); }}
            onClose={() => setStressFor(null)}
          />
        )}

        {moving ? (
          <MoveChip
            anchor={chip} moving={moving} hover={moveHover} route={route} gridMode={gridMode}
            shiftsLeft={budgetApplies(session) ? session?.entities[moving.entityId]?.movementRemaining ?? 0 : null}
          />
        ) : target.targeting && (
          <TargetingChip
            anchor={chip} targeting={target.targeting} splash={splash}
            userName={session?.entities[target.targeting.entityId]?.name}
          />
        )}

        {notice && (
          <div key={notice.key} style={{ ...s.notice, ...(notice.tone === "warn" ? s.noticeWarn : {}) }}>
            {notice.tone === "warn" ? "⚠ " : ""}{notice.text}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Page styles ───────────────────────────────────────────────────────────────

const s: Record<string, React.CSSProperties> = {
  page: {
    background: "#15151A",
    color: "#E8E3D3",
    minHeight: "100vh",
    fontFamily: "'IBM Plex Sans', sans-serif",
    display: "flex",
    flexDirection: "column",
  },
  header: {
    display: "flex",
    alignItems: "center",
    gap: "1.25rem",
    padding: "0.75rem 1.25rem",
    borderBottom: "1px solid #2A2A30",
    background: "#1C1C22",
    flexShrink: 0,
  },
  endFightBtn: {
    background: "transparent",
    border: "1px solid #A8332B",
    borderRadius: "4px",
    color: "#D4564E",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "14px",
    letterSpacing: "0.03em",
    padding: "0.3rem 0.9rem",
    cursor: "pointer",
  },
  backBtn: {
    background: "transparent",
    border: "1px solid #3A3A40",
    borderRadius: "4px",
    color: "#8C8A7E",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "13px",
    padding: "0.3rem 0.75rem",
    cursor: "pointer",
  },
  logBtn: {
    background: "transparent",
    border: "1px solid #3A3A40",
    borderRadius: "4px",
    color: "#8C8A7E",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "13px",
    padding: "0.3rem 0.75rem",
    cursor: "pointer",
  },
  headerMeta: { display: "flex", alignItems: "center", gap: "0.75rem" },
  sessionName: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "18px",
    color: "#E8E3D3",
  },
  pill: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "10px",
    color: "#5C5A50",
    border: "1px solid #2A2A30",
    borderRadius: "3px",
    padding: "2px 6px",
  },
  gridToggle: {
    marginLeft: "auto",
    display: "flex",
    alignItems: "center",
    gap: "0.45rem",
    background: "transparent",
    border: "1px solid #3A3A40",
    borderRadius: "4px",
    color: "#8C8A7E",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "13px",
    padding: "0.3rem 0.75rem",
    cursor: "pointer",
  },
  gridToggleOn: {
    border: "1px solid #B08D57",
    color: "#E8C27A",
  },
  gridToggleDot: {
    width: "7px",
    height: "7px",
    borderRadius: "50%",
    background: "#3A3A40",
  },
  gridToggleDotOn: {
    background: "#E8C27A",
  },
  boardWrap: {
    flex: 1,
    display: "flex",
    overflow: "hidden",
    position: "relative",
  },
  canvasMount: {
    flex: 1,
    overflow: "hidden",
    background: "#15151A",
  },
  statusOverlay: {
    flex: 1,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  status:    { color: "#5C5A50", fontFamily: "'Barlow Condensed', sans-serif", fontSize: "16px" },
  errorText: { color: "#D4564E", fontSize: "14px" },
  notice: {
    position: "absolute",
    bottom: "1rem",
    left: "50%",
    transform: "translateX(-50%)",
    background: "#241A19",
    border: "1px solid #5A2420",
    color: "#D4564E",
    fontSize: "13px",
    padding: "0.5rem 0.9rem",
    borderRadius: "4px",
    zIndex: 150,
  },
  noticeWarn: {
    background: "#2A2415",
    border: "1px solid #5A4A2A",
    color: "#D9A44A",
  },
};
