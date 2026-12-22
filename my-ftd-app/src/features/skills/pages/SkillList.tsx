// ---------------------------------------------------------------------------
// SkillList.tsx
// Displays all skills grouped by category with links to the skill editor.
// Lives inside the Skills tab of MainScreen; the page itself is the shared
// RegistryList. Canonical skills are read-only (no link, no delete).
// Rows show a badge for stunts that need / unlock the skill.
// ---------------------------------------------------------------------------

import RegistryList, { RowTag, rs, useRegistry, type RegistryGroup } from "../../../shared/registry/RegistryList";
import { parseTags } from "../../../shared/tags";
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
  const { stunts } = useStunts(apiBaseUrl); // for the per-row stunt badges
  const reg = useRegistry<SkillEntry>(`${apiBaseUrl}/skills`, refreshKey, "skill");

  // Skills with unknown categories (e.g. custom categories added later) go last.
  const known = new Set<string>(SKILL_CATEGORIES.map((c) => c.id));
  const groups: RegistryGroup<SkillEntry>[] = [
    ...SKILL_CATEGORIES.map(({ id, label }) => ({ key: id, label, items: reg.items.filter((s) => s.category === id) })),
    { key: "_other", label: "Other", items: reg.items.filter((s) => !known.has(s.category)) },
  ];

  return (
    <RegistryList
      eyebrow="Skill registry" title="All skills" newLabel="+ New skill" newTo="/skills/new"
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
      canDelete={(s) => !s.isCanonical}
      deleting={reg.deleting}
      onDelete={reg.remove}
    />
  );
}
