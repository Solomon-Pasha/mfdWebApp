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
  chakra?: { maxChakra: number; currentChakra: number } | null;
  /** Stunts and bloodlines (absent in versions saved before stunts existed). */
  stunts?: { stuntId: number; name: string; xpCost: number; note?: string | null }[];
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

export class ApiError extends Error {
  status: number;
  reason?: string;
  constructor(status: number, message: string, reason?: string) {
    super(message);
    this.status = status;
    this.reason = reason;
  }
  /** A rule-based refusal (409) — shown as a warning, not an error. */
  get isRule() {
    return this.status === 409;
  }
}

async function call<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) {
    const b = await r.json().catch(() => null);
    throw new ApiError(r.status, b?.message ?? `Server responded with ${r.status}`, b?.reason);
  }
  return r.json();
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
