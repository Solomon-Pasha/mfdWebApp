// ---------------------------------------------------------------------------
// AbilityDialogs.tsx
// Opens the right dialog for an ability once its target is picked (attack or
// maneuver, area attack, cast), with what that dialog needs from the fight:
// who and where the two sides are, and the target's possible defences.
// ---------------------------------------------------------------------------

import { useUnitAbilities, type AbilityLoader } from "../hooks/useAbilities";
import type { AbilityDialog } from "../lib/targeting";
import type { AreaAttackResult, AttackResult, CombatSession } from "../lib/types";
import type { RejuvenateBody, RejuvenateResult } from "../lib/rejuvenation";
import { activeEntityOf, zoneDistance, zoneOf } from "../lib/zones";
import AreaAttackDialog from "./AreaAttackDialog";
import AttackDialog from "./AttackDialog";
import CastDialog from "./CastDialog";
import RejuvenateDialog from "./RejuvenateDialog";

interface Props {
  session: CombatSession;
  dialog: AbilityDialog;
  abilities: AbilityLoader;
  /** Posts to the combat API; refusals are thrown for the dialog to show. */
  submit: <T>(path: string, body: unknown) => Promise<T>;
  onResolveStress: (entityId: string) => void;
  onClose: () => void;
}

export default function AbilityDialogs({ session, dialog: d, abilities, submit, onResolveStress, onClose }: Props) {
  const defences = useUnitAbilities(abilities, d.kind === "attack" ? d.targetId : null);
  // The healer's Medical Ninjutsu, which Rapid Rejuvenation rolls
  const healerAbilities = useUnitAbilities(abilities, d.kind === "rejuvenate" ? d.userId : null);

  const user = session.entities[d.userId];
  if (!user) return null;
  const path = `/entities/${user.id}`;
  const offTurn = activeEntityOf(session) !== user.id;

  if (d.kind === "area")
    return (
      <AreaAttackDialog
        session={session}
        attacker={user}
        item={d.item}
        maneuver={d.maneuver}
        zoneId={d.zoneId}
        primaryId={d.primaryId}
        reflexive={offTurn}
        loadAbilities={abilities.load}
        onRoll={async body => (await submit<{ result: AreaAttackResult }>(`${path}/area-attack`, body)).result}
        onResolveStress={onResolveStress}
        onClose={onClose}
      />
    );

  const target = session.entities[d.targetId];
  if (!target) return null;
  const from = zoneOf(session.zones, user.id);
  const to = zoneOf(session.zones, target.id);
  const distance = from && to ? zoneDistance(from, to, session.zones) : 0;

  if (d.kind === "rejuvenate")
    return (
      <RejuvenateDialog
        session={session}
        healer={user}
        target={target}
        item={d.item}
        medical={healerAbilities.data?.skills.find(sk => sk.name === "Medical Ninjutsu") ?? null}
        onHeal={body => submit<RejuvenateResult>(`${path}/rejuvenate`, body as RejuvenateBody)}
        onClose={onClose}
      />
    );

  if (d.kind === "attack")
    return (
      <AttackDialog
        attacker={user}
        target={target}
        item={d.item}
        maneuver={d.maneuver}
        distance={distance}
        sameZone={!!from && from.id === to?.id}
        reflexive={offTurn}
        targetAbilities={defences.data}
        targetAbilitiesError={defences.error}
        sceneAspects={session.sceneAspects}
        attackerZone={from ?? null}
        targetZone={to ?? null}
        zones={session.zones}
        constructs={session.constructs ?? []}
        onRoll={async body => (await submit<{ result: AttackResult }>(`${path}/attack`, body)).result}
        onResolveStress={onResolveStress}
        onClose={onClose}
      />
    );

  const units = (ids: string[] = []) => ids.map(id => session.entities[id]).filter(Boolean);
  const zone = (id?: string) => session.zones.find(z => z.id === id) ?? null;
  return (
    <CastDialog
      caster={user}
      target={target}
      item={d.item}
      distance={distance}
      reflexive={session.phase === "Active" && offTurn}
      round={session.round}
      setup={session.phase === "Setup"}
      zoneMates={units(from?.entityIds).filter(u => u.id !== user.id)}
      targetZoneUnits={units(to?.entityIds)}
      zones={session.zones}
      casterZone={from ?? null}
      pickedZone={zone(d.zoneId)}
      destination={zone(d.destinationId)}
      onCast={async body => { await submit(`${path}/cast`, body); }}
      onClose={onClose}
    />
  );
}
