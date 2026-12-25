// ---------------------------------------------------------------------------
// features/combat/lib/types.ts
// Shared TypeScript interfaces mirroring the C# CombatModels.cs shapes.
// ---------------------------------------------------------------------------

export interface CombatAspect {
  id: string;
  text: string;
  multiTaggable: number;
  tags: Record<string, number>;
  isFragile: boolean;
  /** Set on an ambush's Flat-Footed: it goes when the unit gets its own turn (CombatModels.cs). */
  clearsOnOwnTurn: boolean;
  createdByCharacterId?: string;
  // Power-up aspects from jutsu (CombatModels.cs → CombatAspect)
  /** Rolls the aspect helps (skill names / group:* tokens); null = any. */
  tagSkills?: string[] | null;
  /** Free tags refilled to this count each round. */
  refreshTags?: number | null;
  expiresAfterRound?: number | null;
  sourceJutsuId?: number | null;
  /** Entity whose cast made it (dispel). */
  sourceCasterId?: string | null;
  /** Lost when its holder leaves this zone. */
  boundZoneId?: string | null;
  /** Tagging it its max (≥4) times on one roll costs 1 stress. */
  stressAtMax?: boolean;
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

/** A bonus or penalty from a jutsu on a unit — mirrors ActiveBuff
 *  (CombatModels.cs). Targets `skills` (names / group:* tokens) or `element`. */
/** One part of an owned combination stunt — mirrors ComboPart (Combat/BuffStacking.cs). */
export interface ComboPart {
  kind: string;
  jutsuId: number | null;
  element: string | null;
  label: string;
}

export interface ActiveBuff {
  id: string;
  sourceName: string;
  jutsuId: number | null;
  /** Elements of the source jutsu (Buff Stacking). */
  sourceElements: string[];
  casterId: string;
  skills: string[];
  element: string | null;
  /** Signed; negative = debuff. */
  bonus: number;
  altBonus: number | null;
  altLabel: string | null;
  useAlt: boolean;
  /** "Equal to current armor" buffs follow this armor × armorK. */
  linkedArmorId: string | null;
  armorK: number;
  effect: number;
  castOnRound: number;
  /** Last round it applies; null = the rest of the fight. */
  expiresAfterRound: number | null;
  /** Put on the jutsu's own user by a Skill Bonus / Penalty row. */
  onUser?: boolean;
  /** From a zone effect: held while inside its zones. */
  zoneEffectId?: string | null;
}

/** Armor from a jutsu — mirrors ActiveArmor (CombatModels.cs). */
export interface ActiveArmor {
  id: string;
  sourceName: string;
  jutsuId: number | null;
  rating: number;
  ablative: boolean;
  energy: boolean;
  expiresAfterRound: number | null;
  /** Who cast it (Breaks Painfully). */
  casterId?: string | null;
  /** Physical stress the caster takes if it breaks (Breaks Painfully). */
  breakStress?: number;
  /** The worn armour item this came from; only worn items cost mobility. */
  itemId?: number | null;
  /** False for energy-only armour (it doesn't stop physical attacks). */
  stopsPhysical?: boolean;
}

export interface InitiativeBonus {
  sourceName: string;
  jutsuId: number | null;
  bonus: number;
  casterId?: string | null;
}

/** Maximum entities per zone — mirrors CombatSession.MaxEntitiesPerZone (C#). */
export const MAX_ENTITIES_PER_ZONE = 16;

export interface CombatEntity {
  id: string;
  characterId: string;
  name: string;
  /** Kamui: uses left while open (0 = closed; lapses at the user's next turn). */
  kamuiUses?: number;
  /** Kamui: backlash stress on the physical track (Rapid Rejuvenation can't clear it). */
  kamuiBacklash?: number;
  /** Kamui: backlash that didn't fit on the track (ignored; the GM applies a −1). */
  kamuiIgnored?: number;
  initiativeScore: number;
  athleticsTiebreak: number;
  hasActedThisRound: boolean;
  isTakenOut: boolean;
  /** The melee weapon in hand (a melee attack puts it there; Drop empties it). */
  held?: { itemId: number; name: string } | null;
  fatePoints: number;
  consequences: Consequence[];
  characterAspectTexts: string[];
  usedCharacterAspects: string[];
  temporaryAspects: CombatAspect[];
  physicalStress: StressTrack;
  mentalStress: StressTrack;
  /** Mild Consequence slots per track, in total (base 1 + extra at key skill 60+). */
  physicalMildSlots: number;
  mentalMildSlots: number;
  pendingStress: PendingStress[];
  buffs: ActiveBuff[];
  /** Combination stunts the unit's character owns — mirrors CombatEntity.OwnedCombinations. */
  ownedCombinations: ComboPart[][];
  armors: ActiveArmor[];
  initiativeBonuses: InitiativeBonus[];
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
  /** Zone effects: borders into / out of it are at least this… */
  borderAtLeast?: number;
  /** …then this much higher. */
  borderAdd?: number;
  /** Kamui (known-stunts.md → Kamui): signed adjustment per side, kept in step
   *  with the zone on the other side. Effective = max(−1, base + adjustment);
   *  −1 = the two zones are one. Walls (base −1) are never adjusted. */
  adjustNorth?: number;
  adjustSouth?: number;
  adjustEast?: number;
  adjustWest?: number;
}

export interface InitiativeEntry {
  entityId: string;
  name: string;
  score: number;
  athleticsTiebreak: number;
}

export type CombatPhase = "Setup" | "Active" | "Ended";

/** One Kamui "Bend Space" use (Combat/CombatModels.cs KamuiEdge). */
export interface KamuiEdge {
  id: string;
  casterId: string;
  zoneAId: string;
  zoneBId: string;
  delta: number;
}

export interface AmbushRoll {
  entityId: string;
  name: string;
  skill: string;
  total: number;
  /** The itemised roll, as the combat log shows it. */
  breakdown: string;
}

/** The ambush contest of the last start (CombatModels.cs → AmbushOutcome). */
export interface AmbushOutcome {
  holds: boolean;
  cautious: boolean;
  stealth: AmbushRoll;
  spotting: AmbushRoll;
  leadEntityId: string | null;
}

export interface CombatSession {
  id: string;
  name: string;
  /** The ambush contest of the last start; null when the fight started normally. */
  ambush?: AmbushOutcome | null;
  /** Kamui border changes in force (known-stunts.md → Kamui). */
  kamuiEdges?: KamuiEdge[];
  isCanonical: boolean;
  phase: CombatPhase;
  round: number;
  initiativeOrder: InitiativeEntry[];
  currentInitiativeIndex: number;
  zones: CombatZone[];
  entities: Record<string, CombatEntity>;
  sceneAspects: CombatAspect[];
  /** Units in melee with each other (cleared at end of round). */
  meleePairs?: { entityIdA: string; entityIdB: string }[];
  zoneEffects?: ActiveZoneEffect[];
  constructs?: ActiveConstruct[];
}

/** A cast zone effect — mirrors ActiveZoneEffect (CombatModels.cs). */
export interface ActiveZoneEffect {
  id: string;
  name: string;
  jutsuId: number | null;
  casterId: string;
  zoneIds: string[];
  zoneLabel: string;
  aspectIds: string[];
  borderAtLeast: number;
  borderAdd: number;
  buffs: { skills: string[]; element: string | null; bonus: number }[];
  sparesCaster: boolean;
  hazardStress: number;
  hazardAttack: number | null;
  hazardDefence: string | null;
  effect: number;
  castOnRound: number;
  expiresAfterRound: number | null;
}

/** A barrier, persistent jutsu, or scene object (no caster) — mirrors ActiveConstruct. */
export interface ActiveConstruct {
  id: string;
  name: string;
  jutsuId: number | null;
  /** Null for a scene object the GM placed. */
  casterId: string | null;
  zoneId: string;
  kind: "barrier" | "persistent" | "object";
  durability: number;
  /** TN a roll must beat: 10 × Durability for barriers, Durability for objects. */
  tn: number;
  boxes: boolean[];
  protectedIds: string[];
  trappedIds: string[];
  expiresAfterRound: number | null;
}

export type CardinalDir = "N" | "S" | "E" | "W";

export type PanelKind =
  | { kind: "zone";   zone: CombatZone;     x: number; y: number }
  | { kind: "picker"; zone: CombatZone; entities: CombatEntity[]; x: number; y: number };

/** Row from GET /api/characters (CharacterSummary). */
export interface CharacterSummary {
  id: string;
  ownerId: string;
  name: string;
  isNpc: boolean;
}

// ── Abilities (GET /api/combat/{id}/entities/{entityId}/abilities) ──────────

export type JutsuTypeName = "Attack" | "Block" | "Sprint" | "Maneuver" | "Utility" | "Buff";

/** Who an area attack hits — mirrors AreaSpec (CombatProfiles.cs). */
export interface AreaSpec {
  /** zone: everyone in a zone in range · zones: up to Effect contiguous zones, picked (Bleeding River) ·
   *  melee: a target + its melee partners · targets: up to N in range */
  mode: "zone" | "zones" | "melee" | "targets";
  maxTargets: number | null;
  /** Per Effect, index 0 = minEffect. */
  maxTargetsByEffect: number[] | null;
  /** "Excludes user + melee": the caster's melee partners aren't caught. */
  excludeMelee?: boolean;
  /** "Selective": units in the area may be left out. */
  selective?: boolean;
}

/** A ± to a roll from an adv/dis row — mirrors RollMod (JutsuAdvantages.cs). */
export interface RollMod {
  label: string;
  formula: EffectFormula;
  negative: boolean;
  /** Only when the GM ticks "condition met". */
  conditional: boolean;
}

/** What a jutsu's Advantage / Disadvantage rows do — mirrors
 *  JutsuAdvantages (Combat/JutsuAdvantages.cs). */
export interface JutsuAdvantages {
  reflexive: boolean;
  noCounter: boolean;
  attackMods: RollMod[];
  defenceMods: RollMod[];
  armorPiercing: boolean;
  noStress: boolean;
  staticEffect: boolean;
  breaksPainfully: boolean;
  elementalRequirement: boolean;
  path: "clear" | "straight" | null;
  multiTag: number;
  stressAtMax: boolean;
  affectsInitiative: boolean;
  nonAblative: boolean;
  excludeMelee: boolean;
  selective: boolean;
  createsAspect: boolean;
  targetBuffs: BuffDef[];
  casterBuffs: BuffDef[];
  /** Row labels that do something in combat. */
  recognised: string[];
}

/** POST .../area-attack → result.targets[] */
export interface AreaTargetResult {
  targetId: string;
  defender: RollDetail | null;
  hit: boolean;
  shifts: number;
  stressToTarget: number;
  targetBox: number | null;
  targetOverflow: boolean;
  armorBlocked: number;
  armorName: string | null;
  aspect: CombatAspect | null;
  summary: string;
}

export interface AreaAttackResult {
  attackerId: string;
  abilityName: string;
  maneuver: boolean;
  effect: number | null;
  zoneId: string | null;
  /** Zones attack: the zones picked, and what they became (for the log). */
  zoneIds?: string[] | null;
  zoneNote?: string | null;
  attacker: RollDetail;
  weapon: number;
  track: StressTrackKind;
  chakraSpent: number;
  targets: AreaTargetResult[];
  summary: string;
}

/** An amount worked out at cast time — mirrors EffectFormula (JutsuEffects.cs). */
export interface EffectFormula {
  /** effect: k×Effect · level: level÷k · ab: k×AB · flat: k · armor: k×current armor */
  kind: "effect" | "level" | "ab" | "flat" | "armor";
  k: number;
  round: "up" | "down";
}

export interface BuffDef {
  skills: string[];
  element: string | null;
  formula: EffectFormula;
  negative: boolean;
  alt: EffectFormula | null;
  altLabel: string | null;
  who: "target" | "zone";
}

export interface PowerUpDef {
  aspect: string;
  tags: EffectFormula;
  maxPerRoll: number;
  skills: string[];
  refresh: "round" | "once";
  share: "self" | "zone";
  zoneBound: boolean;
}

export interface ArmorDef {
  rating: EffectFormula;
  ablative: boolean;
  energy: boolean;
}

/** What casting a jutsu does to units — mirrors CombatEffectsSpec. */
/** Movement from a jutsu — mirrors MovementDef (JutsuEffects.cs). */
export interface MovementDef {
  /** self: casting moves the user · target: a hit pushes the target */
  who: "self" | "target";
  zones: EffectFormula;
  ignoreBorder: EffectFormula | null;
  straight: boolean;
  /** Substitution: across a Border above 0, a scaled-down check must reach it (mirrors MovementDef.BorderCheck). */
  borderCheck?: boolean;
  /** −N to every roll until the user's next turn after a use (mirrors MovementDef.OffBalance; 0 = none). */
  offBalance?: number;
}

/** A zone effect — mirrors ZoneEffectDef. */
export interface ZoneEffectDef {
  zones: EffectFormula;
  aspect: string | null;
  tags: EffectFormula;
  refresh: "round" | "once";
  border: EffectFormula | null;
  borderMode: "atLeast" | "add";
  borderCap: number | null;
  buffs: BuffDef[];
  sparesCaster: boolean;
  hazardStress: EffectFormula | null;
  hazardAttack: EffectFormula | null;
  hazardDefence: string | null;
  /** Fires with the jutsu's area attack, not a cast (Bleeding River). */
  onAttack?: boolean;
}

/** A lasting construct — mirrors ConstructDef. */
export interface ConstructDef {
  kind: "barrier" | "persistent";
  name: string | null;
  /** Legacy: durability now lives on the jutsu's Durability row. Only read
   *  (and moved onto the row by the jutsu creator) for older sheets. */
  durability?: EffectFormula | null;
  protectsCaster: boolean;
  trapsTarget: boolean;
}

export interface CombatEffectsSpec {
  buffs: BuffDef[];
  powerUp: PowerUpDef | null;
  armor: ArmorDef | null;
  initiative: EffectFormula | null;
  movement?: MovementDef | null;
  zone?: ZoneEffectDef | null;
  construct?: ConstructDef | null;
  /** Rapid Rejuvenation: a heal on an ally (POST .../rejuvenate), not a cast. */
  rejuvenate?: { minLevel: number } | null;
  /** Kamui "Bend Space": opened with POST .../kamui/open, not cast. */
  bendSpace?: { uses: number } | null;
  /** Server-computed: casting it does something (vs push / persistent only). */
  cast?: boolean;
  /** Server-computed: what the cast targets. */
  castTarget?: "unit" | "zone" | "move";
}

/** What can be rolled against what — mirrors AttackKind in CombatProfiles.cs. */
export type AttackKind =
  | "Melee" | "Ranged" | "Area" | "Mental" | "Genjutsu" | "Ambush"
  | "Deceive" | "Assess" | "Threaten" | "TakeCharge" | "ChitChat";

/** How a skill or jutsu works in combat (CombatProfiles.cs). */
/** A carried item a weapon skill can attack with (Models/Items.cs). */
export interface WeaponOption { itemId: number; name: string; rating: number; range: number }

export interface AbilityProfile {
  kind: "skill" | "jutsu";
  name: string;
  jutsuId: number | null;
  /** Rolled value: skill rank or jutsu level. */
  rank: number;
  /** Zones at Effect 1: −2 self, −1 melee, 0 same zone, n zones, 99 anywhere. */
  range: number;
  /** Needs handseals: refused while the user holds a melee weapon (rules: Weapons and Ninja Hands). */
  needsHandseals?: boolean;
  rangeByEffect: number[] | null;
  attackKinds: AttackKind[];
  defendsAgainst: AttackKind[];
  weapon: number;
  /** Melee / Ranged Weapons: attacking takes one of `weapons` (carried items,
   *  best first). Until one is picked, weapon / range are the best of them. */
  needsWeapon?: boolean;
  weapons?: WeaponOption[];
  counters: boolean;
  noCounter: boolean;
  /** Stunt-action jutsu: the skill whose rank is its level (armour's mobility cost follows it). */
  levelSkill?: string | null;
  combat: boolean;
  canAttack: boolean;
  canManeuver: boolean;
  action: ActionKind;
  /** Passive stunt bonus to rolls of this skill (StuntBonusCalc, Models/Stunts.cs);
   *  its own line in the roll log, AB unchanged. */
  stuntBonus?: number;
  stuntLabel?: string | null;
  jutsuType: JutsuTypeName | null;
  maxEffect: number;
  /** Lowest castable Effect (0 on "0 to AB" sheets). Lists start here. */
  minEffect: number;
  cpPerEffect: number[];
  weaponByEffect: number[] | null;
  /** Durability from the jutsu's Durability row (mirrors AbilityProfile.DurabilityAt):
   *  formula, else per-Effect table, else fixed boxes; at least 1. */
  durabilityFormula: EffectFormula | null;
  durabilityByEffect: number[] | null;
  durability: number;
  /** Energy attack (Fire / trait:Energy) — physical armor doesn't stop it. */
  energy: boolean;
  /** Halves armor (Lightning / trait:ArmorPiercing). */
  armorPiercing: boolean;
  /** Elements this ability belongs to (elem:* tags, jutsu element). */
  elements: string[];
  /** What casting it does to units; null if it's only rolled. */
  effects: CombatEffectsSpec | null;
  /** Who an area attack hits (AOE row); null = one target. */
  area: AreaSpec | null;
  /** Turns the Duration row lasts (1 turn = 3 s); null if unknown. */
  durationTurns: number | null;
  /** Strain per Effect (index 0 = minEffect), for time-of-use discounts. */
  strainPerEffect?: number[];
  /** Adv/dis row mechanics (jutsu only). */
  adv?: JutsuAdvantages | null;
  /** A source of its element nearby gives −10 strain (server: SourceDiscount). */
  sourceDiscount?: boolean;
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
  /** The buff that applied, e.g. "Flame Aura +4" (already in modifier). */
  buff: string | null;
  /** Itemised total as logged, e.g. "20 (Taijutsu) + 0 (dice 0 0 0 0) + 6 (2AB; Invokes) = 26". */
  breakdown?: string | null;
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
  /** Item attacked with (Melee / Ranged Weapons only). */
  weaponName?: string | null;
  track: StressTrackKind;
  chakraSpent: number;
  stressToTarget: number;
  targetBox: number | null;
  targetOverflow: boolean;
  stressToAttacker: number;
  attackerBox: number | null;
  attackerOverflow: boolean;
  aspect: CombatAspect | null;
  /** Stress taken off by armor (target's on a hit, attacker's on a counter). */
  armorBlocked: number;
  armorName: string | null;
  /** The attack hit a barrier instead: what happened to it. */
  barrier?: string | null;
  /** Zone the target was pushed to. */
  pushedTo?: string | null;
  summary: string;
}

export interface EntityAbilities {
  entityId: string;
  characterId: string;
  skills: AbilitySkill[];
  jutsu: AbilityJutsu[];
}

// ── End-of-fight summary (GET /api/combat/{id}/summary) ─────────────────────
// Mirrors CombatSummaryEntity & co. in Controllers/CombatDtos.cs.

export interface CombatSummarySkill {
  name: string;
  rank: number;
}

export interface CombatSummaryConsequence {
  severity: string;
  track: string;
  text: string;
  /** Already on the sheet when the unit joined: doesn't earn Fate Points. */
  fromSheet: boolean;
  /** Added when the fight ended (Borrowed Energy): doesn't earn Fate Points either. */
  afterFight?: boolean;
}

export interface CombatSummaryEntity {
  id: string;
  characterId: string;
  name: string;
  /** True when the signed-in user owns this character's sheet. */
  isYours: boolean;
  /** NPC sheets are templates: never saved, never earn Fate Points. */
  isNpc: boolean;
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

/** POST /api/combat/{id}/commit; the lists are absent if it was already done. */
export interface CommitResult {
  message: string;
  applied?: {
    name: string;
    /** Fate Points earned from the fight (0 without meaningful stakes). */
    fatePointsAwarded?: number;
    /** The sheet's Fate Points after the save. */
    fatePoints?: number;
  }[];
  skipped?: { name: string; reason: string }[];
}
