// ---------------------------------------------------------------------------
// characterVersions.ts
// Types and fetch helpers for character version history (git-style saves
// with branches). Mirrors Controllers/CharacterVersionsController.cs.
//
// The live sheet is always the head of the active branch; checking out a
// branch makes it the sheet combat uses. Rule refusals come back as 409
// { reason, message } and surface as ApiError with isRule = true so the UI
// can show them as amber warnings rather than red errors.
// ---------------------------------------------------------------------------

import { api } from "../../../shared/api";

export interface VersionSummary {
  id: string;
  number: number;
  branchName: string;
  parentVersionId: string | null;
  message: string | null;
  authorId: string;
  authorName: string | null;
  createdAt: string;
}

export interface BranchInfo {
  name: string;
  headVersionId: string;
  baseVersionId: string | null;
  createdAt: string;
}

export interface VersionLog {
  activeBranch: string;
  branches: BranchInfo[];
  versions: VersionSummary[]; // newest first
}

/** An unhealed injury on the sheet, put there by committing a fight. */
export interface SheetConsequence {
  id: string;
  severity: "Mild" | "Moderate" | "Severe";
  trackType: "Physical" | "Mental";
  text?: string | null;
  /** When it was taken (the server stamps it on commit); absent in older sheets. */
  appliedAt?: string | null;
}

/** The sheet as stored in a version (camelCase Character model). */
export interface SnapshotSheet {
  name: string;
  isNpc?: boolean;
  isCivilian?: boolean;
  fatePoints?: number;
  skills?: Record<string, { skill: string; rank: number; specialization?: string }>;
  aspects?: { id: string; name: string }[];
  physicalStress?: { boxes?: boolean[] };
  mentalStress?: { boxes?: boolean[] };
  physicalConsequences?: { active?: SheetConsequence[] };
  mentalConsequences?: { active?: SheetConsequence[] };
  chakra?: { maxChakra: number; currentChakra: number } | null;
  /** Stunts and bloodlines (absent in versions saved before stunts existed). */
  stunts?: { stuntId: number; name: string; xpCost: number; note?: string | null }[];
  /** Items carried (absent when there are none). */
  inventory?: { itemId: number; name: string; quantity: number; note?: string | null; worn?: boolean }[] | null;
}

/** Every unhealed Consequence on a sheet, physical first. */
export function consequencesOf(sheet: SnapshotSheet): SheetConsequence[] {
  return [...(sheet.physicalConsequences?.active ?? []), ...(sheet.mentalConsequences?.active ?? [])];
}

export interface SnapshotJutsu {
  jutsuId: number;
  name: string;
  element: string;
  type: string;
  level: number;
}

export interface CharacterSnapshot {
  format: number;
  sheet: SnapshotSheet;
  jutsu: SnapshotJutsu[];
}

export interface VersionDetail {
  version: VersionSummary;
  snapshot: CharacterSnapshot;
}

export { ApiError } from "../../../shared/api";

function call<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  return api<T>(url, { method, body });
}

export function makeVersionApi(apiBaseUrl: string, characterId: string) {
  const base = `${apiBaseUrl}/characters/${characterId}`;
  const enc = encodeURIComponent;
  return {
    log: () => call<VersionLog>(`${base}/versions`),
    get: (versionId: string) => call<VersionDetail>(`${base}/versions/${enc(versionId)}`),
    commit: (message: string | null, branch?: string) =>
      call<{ versionId: string; number: number; unchanged: boolean }>(`${base}/versions`, "POST", { message, branch }),
    restore: (versionId: string) =>
      call<{ versionId: string; number: number }>(`${base}/versions/${enc(versionId)}/restore`, "POST", {}),
    createBranch: (name: string, fromVersionId: string, checkout = true) =>
      call<VersionLog>(`${base}/branches`, "POST", { name, fromVersionId, checkout }),
    checkout: (name: string) => call<VersionLog>(`${base}/branches/${enc(name)}/checkout`, "POST"),
    deleteBranch: (name: string) => call<VersionLog>(`${base}/branches/${enc(name)}`, "DELETE"),
  };
}

/** Skill ranks of a snapshot (name -> rank). */
export function snapshotSkillRanks(s: CharacterSnapshot): Record<string, number> {
  const ranks: Record<string, number> = {};
  for (const [k, v] of Object.entries(s.sheet.skills ?? {})) ranks[k] = v?.rank ?? 0;
  return ranks;
}

/** Jutsu levels of a snapshot (id -> level). */
export function snapshotJutsuLevels(s: CharacterSnapshot): Record<number, number> {
  const levels: Record<number, number> = {};
  for (const j of s.jutsu ?? []) levels[j.jutsuId] = j.level;
  return levels;
}
