// ---------------------------------------------------------------------------
// StuntList.tsx
// Stunt registry tab on the main screen (rules: Stunts). Bloodlines (stunts
// tagged stunt:Bloodline) are listed first, then stunts grouped by
// category, each row showing XP cost, tags and its requirements. A search
// box filters by name, description, category, requirement text and tags
// (id or label), see shared/registry/search.ts. Rows link to the stunt editor;
// canonical (seeded) stunts can be edited but not deleted, so they have no
// delete button. Rule refusals (409) show amber, other errors red.
// The page itself is the shared RegistryList.
// ---------------------------------------------------------------------------

import { useMemo, useState } from "react";
import RegistryList, { RowTag, rs, useRegistryDelete, type RegistryGroup } from "../../../shared/registry/RegistryList";
import { getTag } from "../../../shared/tags";
import { filterBySearch, tagFields } from "../../../shared/registry/search";
import { STUNT_CATEGORIES, describePrerequisites, isBloodline, useStunts, type Stunt } from "../lib/stunts";

interface StuntListProps {
  apiBaseUrl?: string;
}

export default function StuntList({ apiBaseUrl = "/api" }: StuntListProps) {
  const [refreshKey, setRefreshKey] = useState(0);
  const { stunts, loading, error } = useStunts(apiBaseUrl, refreshKey);
  const del = useRegistryDelete<Stunt>(`${apiBaseUrl}/stunts`, "stunt", () => setRefreshKey((k) => k + 1));
  const [query, setQuery] = useState("");

  const nameOf = useMemo(() => {
    const m = new Map(stunts.map((s) => [s.id, s.name] as const));
    return (id: number) => m.get(id);
  }, [stunts]);

  const filtered = useMemo(() => filterBySearch(stunts, query, (s) => [
    s.name, s.description, s.category, ...describePrerequisites(s.prerequisites, nameOf), ...tagFields(s.tags),
  ]), [stunts, query, nameOf]);

  const groups = useMemo(() => {
    const rest = filtered.filter((s) => !isBloodline(s));
    const out: RegistryGroup<Stunt>[] = [{ key: "_bloodlines", label: "Bloodlines", items: filtered.filter(isBloodline) }];
    for (const c of new Set([...STUNT_CATEGORIES, ...rest.map((s) => s.category)]))
      out.push({ key: c, label: c, items: rest.filter((s) => s.category === c) });
    return out;
  }, [filtered]);

  return (
    <RegistryList
      eyebrow="Stunt registry" title="Stunts & bloodlines" newLabel="+ New stunt" newTo="/stunts/new" newTone="green"
      maxWidth="820px"
      search={{ value: query, onChange: setQuery, label: "Search stunts", placeholder: "Search by name, category, requirement or tag…" }}
      registrySize={stunts.length}
      loadingText="Loading stunt registry…"
      emptyText="No stunts in the registry yet."
      loading={loading} error={error} notice={del.notice}
      groups={groups}
      linkTo={(s) => `/stunts/${s.id}`}
      renderName={(s) => (
        <>
          {s.name}
          {s.isCanonical && <RowTag>canonical</RowTag>}
          {s.tags.filter((t) => t !== "stunt:Bloodline").map((t) => (
            <RowTag key={t} tone="green">{getTag(t)?.label ?? t}</RowTag>
          ))}
        </>
      )}
      renderBody={(s) => {
        const reqs = describePrerequisites(s.prerequisites, nameOf);
        return (
          <>
            {s.description && <span style={rs.rowDesc}>{s.description}</span>}
            {reqs.length > 0 && <span style={rs.rowSub}>Requires: {reqs.join(" · ")}</span>}
          </>
        );
      }}
      renderMeta={(s) => <span style={{ color: "#B08D57" }}>{s.xpCost} xp</span>}
      canDelete={(s) => !s.isCanonical && !!s.canEdit}
      deleting={del.deleting}
      onDelete={del.remove}
    />
  );
}
