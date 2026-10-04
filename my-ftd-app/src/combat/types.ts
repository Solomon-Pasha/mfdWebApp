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

export interface Consequence {
  id: string;
  severity: "Mild" | "Moderate" | "Severe";
  text: string;
  tags: Record<string, number>;
}

export interface CombatEntity {
  id: string;
  characterId: string;
  name: string;
  isTakenOut: boolean;
  fatePoints: number;
  consequences: Consequence[];
  characterAspectTexts: string[];
  usedCharacterAspects: string[];
  temporaryAspects: CombatAspect[];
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

export interface CombatSession {
  id: string;
  name: string;
  isCanonical: boolean;
  phase: string;
  round: number;
  zones: CombatZone[];
  entities: Record<string, CombatEntity>;
  sceneAspects: CombatAspect[];
}

export type CardinalDir = "N" | "S" | "E" | "W";

export type PanelKind =
  | { kind: "zone";   zone: CombatZone;   x: number; y: number }
  | { kind: "entity"; entity: CombatEntity; x: number; y: number };
