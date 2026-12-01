// ---------------------------------------------------------------------------
// combat/types.ts
// Shared TypeScript interfaces mirroring the C# CombatModels.cs shapes.
// ---------------------------------------------------------------------------

export interface CombatAspect {
  id: string;
  text: string;
  multiTaggable: number;
  tags: Record<string, number>;
  isFragile: boolean;
  createdByCharacterId?: string;
}

export type Severity = "Mild" | "Moderate" | "Severe";
export type StressTrackKind = "Physical" | "Mental";

export interface Consequence {
  id: string;
  severity: Severity;
  text: string;
  track: StressTrackKind;
  tags: Record<string, number>;
}

export interface StressTrack {
  boxCount: number;
  filled: boolean[];
}

/** Stress that overflowed a track and waits for Consequences. */
export interface PendingStress {
  id: string;
  track: StressTrackKind;
  amount: number;
  fromEntityId: string | null;
}

/** Maximum entities per zone — mirrors CombatSession.MaxEntitiesPerZone (C#). */
export const MAX_ENTITIES_PER_ZONE = 16;

export interface CombatEntity {
  id: string;
  characterId: string;
  name: string;
  initiativeScore: number;
  athleticsTiebreak: number;
  hasActedThisRound: boolean;
  isTakenOut: boolean;
  fatePoints: number;
  consequences: Consequence[];
  characterAspectTexts: string[];
  usedCharacterAspects: string[];
  temporaryAspects: CombatAspect[];
  physicalStress: StressTrack;
  mentalStress: StressTrack;
  pendingStress: PendingStress[];
  isFullDefense: boolean;
  chakraMax: number;
  chakraCurrent: number;

  // Actions this round — pools refill at the end of each round (CombatModels.cs)
  actionsPerTurn: ActionPool;
  actionsLeft: ActionPool;
  /** This round's Standard was spent as a third Supplemental. */
  standardSwapped: boolean;

  // Movement this round: actions generate shifts, moving spends them
  quickSteps: number;
  sprints: SprintRoll[];
  movementAdjustment: number;
  movementSpent: number;
  movementFromActions: number;
  movementShifts: number;
  movementRemaining: number;
}

export type ActionKind = "Standard" | "Supplemental";

/** Reflexive actions aren't a pool — they're these, spent off-turn. */
export interface ActionPool {
  standard: number;
  supplemental: number;
}

/** One Sprint roll: Athletics + 4dF (−3/0/+3) + modifier (−3 per earlier
 *  quick step) vs TN 0, ÷10 rounded down. `shifts` is before the quick-step
 *  reduction (1 shift off each Sprint per quick step). */
export interface SprintRoll {
  dice: number[];
  athletics: number;
  modifier: number;
  total: number;
  sdc: number;
  shifts: number;
}

export interface CombatZone {
  id: string;
  label: string;
  position: { x: number; y: number };
  borderNorth: number;
  borderSouth: number;
  borderEast: number;
  borderWest: number;
  entityIds: string[];
  zoneAspects: CombatAspect[];
}

export interface InitiativeEntry {
  entityId: string;
  name: string;
  score: number;
  athleticsTiebreak: number;
}

export type CombatPhase = "Setup" | "Active" | "Ended";

export interface CombatSession {
  id: string;
  name: string;
  isCanonical: boolean;
  phase: CombatPhase;
  round: number;
  initiativeOrder: InitiativeEntry[];
  currentInitiativeIndex: number;
  zones: CombatZone[];
  entities: Record<string, CombatEntity>;
  sceneAspects: CombatAspect[];
}

export type CardinalDir = "N" | "S" | "E" | "W";

export type PanelKind =
  | { kind: "zone";   zone: CombatZone;     x: number; y: number }
  | { kind: "entity"; entity: CombatEntity; x: number; y: number }
  | { kind: "picker"; zone: CombatZone; entities: CombatEntity[]; x: number; y: number };

/** Row from GET /api/characters (CharacterSummary). */
export interface CharacterSummary {
  id: string;
  ownerId: string;
  name: string;
  isNpc: boolean;
}

// ── Abilities (GET /api/combat/{id}/entities/{entityId}/abilities) ──────────

export type JutsuTypeName = "Attack" | "Block" | "Sprint" | "Maneuver" | "Utility";

/** What can be rolled against what — mirrors AttackKind in CombatProfiles.cs. */
export type AttackKind =
  | "Melee" | "Ranged" | "Area" | "Mental" | "Genjutsu" | "Ambush"
  | "Deceive" | "Assess" | "Threaten" | "TakeCharge" | "ChitChat";

/** How a skill or jutsu works in combat (CombatProfiles.cs). */
export interface AbilityProfile {
  kind: "skill" | "jutsu";
  name: string;
  jutsuId: number | null;
  /** Rolled value: skill rank or jutsu level. */
  rank: number;
  /** Zones at Effect 1: −2 self, −1 melee, 0 same zone, n zones, 99 anywhere. */
  range: number;
  rangeByEffect: number[] | null;
  attackKinds: AttackKind[];
  defendsAgainst: AttackKind[];
  weapon: number;
  counters: boolean;
  noCounter: boolean;
  combat: boolean;
  canAttack: boolean;
  canManeuver: boolean;
  action: ActionKind;
  jutsuType: JutsuTypeName | null;
  maxEffect: number;
  cpPerEffect: number[];
}

export interface AbilitySkill {
  name: string;
  rank: number;
  specialization: string | null;
  category: string;
  tags: string[];
  profile: AbilityProfile;
}

export interface AbilityJutsu {
  jutsuId: number;
  name: string;
  type: JutsuTypeName;
  element: string;
  level: number;
  tags: string[];
  /** CP at Effect 1. */
  chakraCost: number | null;
  hasSkillBonus: boolean;
  description: string | null;
  profile: AbilityProfile;
}

/** Identifies one of a unit's abilities in requests. */
export interface AbilityRef {
  kind: "skill" | "jutsu";
  name?: string;
  jutsuId?: number;
}

export interface RollDetail {
  name: string;
  rank: number;
  dice: number[];
  modifier: number;
  total: number;
  /** Invokes on this roll, e.g. "“Will of Fire” +3 (1 FP)" (already in modifier). */
  invokes: string[];
}

/** POST .../attack → result */
export interface AttackResult {
  attackerId: string;
  targetId: string;
  abilityName: string;
  maneuver: boolean;
  effect: number | null;
  distance: number;
  attacker: RollDetail;
  defender: RollDetail | null;
  hit: boolean;
  shifts: number;
  weapon: number;
  track: StressTrackKind;
  chakraSpent: number;
  stressToTarget: number;
  targetBox: number | null;
  targetOverflow: boolean;
  stressToAttacker: number;
  attackerBox: number | null;
  attackerOverflow: boolean;
  aspect: CombatAspect | null;
  summary: string;
}

export interface EntityAbilities {
  entityId: string;
  characterId: string;
  skills: AbilitySkill[];
  jutsu: AbilityJutsu[];
}

// ── End-of-fight summary (GET /api/combat/{id}/summary) ─────────────────────
// Mirrors CombatSummaryEntity & co. in Controllers/CombatController.cs.

export interface CombatSummarySkill {
  name: string;
  rank: number;
}

export interface CombatSummaryConsequence {
  severity: string;
  track: string;
  text: string;
}

export interface CombatSummaryEntity {
  id: string;
  characterId: string;
  name: string;
  /** True when the signed-in user owns this character's sheet. */
  isYours: boolean;
  isTakenOut: boolean;
  physicalStress: boolean[];
  mentalStress: boolean[];
  pendingStress: number;
  consequences: CombatSummaryConsequence[];
  chakraCurrent: number;
  chakraMax: number;
  fatePoints: number;
  skills: CombatSummarySkill[];
}

export interface CombatSummary {
  id: string;
  name: string;
  phase: CombatPhase;
  round: number;
  isCanonical: boolean;
  resultsCommitted: boolean;
  logEntries: number;
  combatants: CombatSummaryEntity[];
}
