// ---------------------------------------------------------------------------
// useSkills.ts
// React hook that loads skill definitions from GET /api/skills and groups
// them by category, matching the shape CharacterCreator expects. Falls
// back to the hardcoded SKILLS list from skillData.ts if the API is
// unreachable (local dev with backend down, etc.) so the builder is still
// usable offline.
//
// Why fetch from the API at all, if skillData.ts already has the list?
// Skills now live in the Skills table on the backend, and the join table
// uses Skill.Id (integer) — so the canonical list is the database, not
// the frontend file. Fetching from /api/skills means:
//   a) Adding a homebrew skill to the DB seed is reflected in the UI
//      without a frontend deploy.
//   b) The frontend and backend can never disagree on what skills exist,
//      since they're reading from the same source.
//
// Canonical skills are listed on every sheet; custom ones (isCanonical
// false — homebrew, or bloodline skills like Vampiric Dew) are added to a
// sheet one at a time, like jutsu, and may carry requirements.
// ---------------------------------------------------------------------------

import { useEffect, useState } from "react";
import {
  SKILL_CATEGORIES,
  SKILLS,
  type SkillDefinition,
  type SkillCategory,
} from "./skillData";
import { parsePrerequisites } from "../../stunts/lib/stunts";

export interface SkillsState {
  skills: SkillDefinition[];
  byCategory: Record<SkillCategory, SkillDefinition[]>;
  loading: boolean;
  error: string | null;
}

/** Shape returned by GET /api/skills (matches SkillEntity's JSON serialization). */
interface ApiSkill {
  id: number;
  name: string;
  category: string;
  costMultiplier: number;
  requiresSpecialization: boolean;
  description: string;
  isCanonical: boolean;
  /** Requirements, stunt requirements shape ("{}" = none). */
  prerequisitesJson?: string | null;
}

function groupByCategory(skills: SkillDefinition[]): Record<SkillCategory, SkillDefinition[]> {
  return SKILL_CATEGORIES.reduce(
    (acc, { id }) => {
      acc[id] = skills.filter((s) => s.category === id);
      return acc;
    },
    {} as Record<SkillCategory, SkillDefinition[]>
  );
}

/**
 * Fetches the skill list from /api/skills. Pass a `refreshKey` that
 * increments whenever a new skill is created — the hook re-fetches
 * automatically when the key changes, so the character editor's skill
 * dropdown and the SkillAdder panel both reflect the new skill
 * immediately without requiring a page reload.
 */
export function useSkills(apiBaseUrl = "/api", refreshKey = 0): SkillsState {
  const [state, setState] = useState<SkillsState>({
    skills: SKILLS,
    byCategory: groupByCategory(SKILLS),
    loading: true,
    error: null,
  });

  useEffect(() => {
    let cancelled = false;

    fetch(`${apiBaseUrl}/skills`)
      .then(async (response) => {
        if (!response.ok) throw new Error(`Skills API responded with ${response.status}`);
        return response.json() as Promise<ApiSkill[]>;
      })
      .then((apiSkills) => {
        if (cancelled) return;

        // Map the API shape to SkillDefinition, filtering to known
        // categories only (guards against future categories the frontend
        // doesn't know about yet).
        const knownCategories = new Set(SKILL_CATEGORIES.map((c) => c.id));
        const skills: SkillDefinition[] = apiSkills
          .filter((s) => knownCategories.has(s.category as SkillCategory))
          .map((s) => ({
            name: s.name,
            category: s.category as SkillCategory,
            costMultiplier: s.costMultiplier,
            requiresSpecialization: s.requiresSpecialization,
            description: s.description,
            id: s.id,
            isCanonical: s.isCanonical,
            prerequisites: parsePrerequisites(s.prerequisitesJson),
          }));

        setState({
          skills,
          byCategory: groupByCategory(skills),
          loading: false,
          error: null,
        });
      })
      .catch((err) => {
        if (cancelled) return;
        // Fall back to hardcoded list — builder still works.
        console.warn("Could not load skills from API, using built-in list:", err);
        setState({
          skills: SKILLS,
          byCategory: groupByCategory(SKILLS),
          loading: false,
          error: err instanceof Error ? err.message : "Failed to load skills from API",
        });
      });

    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl, refreshKey]);

  return state;
}
