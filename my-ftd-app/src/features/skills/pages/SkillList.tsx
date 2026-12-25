// ---------------------------------------------------------------------------
// SkillList.tsx
// Displays all skills grouped by category with links to the skill editor.
// Lives inside the Skills tab of MainScreen; the page itself is the shared
// RegistryList. Canonical skills are read-only (no link, no delete). A search
// box filters by name, description, category and tags (shared/registry/search.ts).
// Rows show a badge for stunts that need / unlock the skill.
// ---------------------------------------------------------------------------

import { useMemo, useState } from "react";
import RegistryList, { RowTag, rs, useRegistry, type RegistryGroup } from "../../../shared/registry/RegistryList";
import { filterBySearch, tagFields } from "../../../shared/registry/search";
import { parseTags } from "../../../shared/tags";
import { canEdit } from "../../../shared/EditGuard";
import { useAuth } from "../../auth/AuthContext";
import { StuntBadge } from "../../stunts/components/StuntLinks";
import { stuntsForSkill, useStunts } from "../../stunts/lib/stunts";
import { SKILL_CATEGORIES, formatMultiplier } from "../lib/skillData";

interface SkillEntry {
  id: number;
  name: string;
  category: string;
  costMultiplier: number;
  requiresSpecialization: boolean;
  description: string;
  isCanonical: boolean;
  creatorId?: string | null;
  tagsJson?: string | null;
}

interface SkillListProps {
  apiBaseUrl?: string;
  refreshKey?: number;
}

export default function SkillList({ apiBaseUrl = "/api", refreshKey = 0 }: SkillListProps) {
  const { user } = useAuth();
  const { stunts } = useStunts(apiBaseUrl); // for the per-row stunt badges
  const reg = useRegistry<SkillEntry>(`${apiBaseUrl}/skills`, refreshKey, "skill");
  const [query, setQuery] = useState("");
  const shown = useMemo(() => filterBySearch(reg.items, query, (s) => {
    const cat = SKILL_CATEGORIES.find((c) => c.id === s.category);
    return [s.name, s.description, s.category, cat?.label, ...tagFields(parseTags(s.tagsJson))];
  }), [reg.items, query]);

  // Skills with unknown categories (e.g. custom categories added later) go last.
  const known = new Set<string>(SKILL_CATEGORIES.map((c) => c.id));
  const groups: RegistryGroup<SkillEntry>[] = [
    ...SKILL_CATEGORIES.map(({ id, label }) => ({ key: id, label, items: shown.filter((s) => s.category === id) })),
    { key: "_other", label: "Other", items: shown.filter((s) => !known.has(s.category)) },
  ];

  return (
    <RegistryList
      eyebrow="Skill registry" title="All skills" newLabel="+ New skill" newTo="/skills/new"
      search={{ value: query, onChange: setQuery, label: "Search skills", placeholder: "Search skills by name, category or tag…" }}
      registrySize={reg.items.length}
      loadingText="Loading skill registry…" emptyText="No skills in the registry yet."
      loading={reg.loading} error={reg.error} notice={reg.notice}
      groups={groups}
      linkTo={(s) => (s.isCanonical ? null : `/skills/${s.id}`)}
      renderName={(s) => (
        <>
          {s.name}
          {s.costMultiplier !== 1 && <RowTag tone="red">{formatMultiplier(s.costMultiplier)}× xp</RowTag>}
          {!!s.requiresSpecialization && <RowTag tone="grey">spec</RowTag>}
          {!!s.isCanonical && <RowTag>canonical</RowTag>}
          <StuntBadge links={stuntsForSkill(s.name, stunts, { category: s.category, tags: parseTags(s.tagsJson) })} />
        </>
      )}
      renderBody={(s) => s.description && <span style={rs.rowDesc}>{s.description}</span>}
      canDelete={(s) => !s.isCanonical && canEdit(user, s.creatorId)}
      deleting={reg.deleting}
      onDelete={reg.remove}
    />
  );
}
