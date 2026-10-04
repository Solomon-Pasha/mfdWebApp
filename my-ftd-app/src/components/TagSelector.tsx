// ---------------------------------------------------------------------------
// TagSelector.tsx
// Grouped, collapsible tag picker. Tags are organised into groups
// (Skill — Combat, Skill — Physical, etc.) each hidden behind an expand
// toggle so the full list of ~35 tags doesn't dominate the form.
// Groups containing at least one selected tag start expanded.
// ---------------------------------------------------------------------------

import { useState } from "react";
import { groupTags, TAG_GROUPS, type TagDefinition } from "../lib/tags";

interface TagSelectorProps {
  available: TagDefinition[];
  selected: string[];
  onChange: (tags: string[]) => void;
  label?: string;
}

export default function TagSelector({
  available,
  selected,
  onChange,
  label = "Tags",
}: TagSelectorProps) {
  const grouped = groupTags(available);

  // Groups that have at least one selected tag start open.
  const initialOpen = Object.fromEntries(
    TAG_GROUPS.map(g => [
      g,
      (grouped[g] ?? []).some(t => selected.includes(t.id)),
    ])
  );
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(initialOpen);

  function toggle(id: string) {
    onChange(
      selected.includes(id)
        ? selected.filter(t => t !== id)
        : [...selected, id]
    );
  }

  function toggleGroup(group: string) {
    setOpenGroups(prev => ({ ...prev, [group]: !prev[group] }));
  }

  const selectedCount = selected.length;

  return (
    <div style={s.wrapper}>
      <div style={s.header}>
        <span style={s.label}>{label}</span>
        {selectedCount > 0 && (
          <span style={s.countBadge}>{selectedCount} selected</span>
        )}
      </div>

      <div style={s.groups}>
        {TAG_GROUPS.filter(g => grouped[g]?.length).map(group => {
          const groupTags = grouped[group] ?? [];
          const isOpen = openGroups[group] ?? false;
          const activeInGroup = groupTags.filter(t => selected.includes(t.id)).length;

          return (
            <div key={group} style={s.group}>
              <button
                type="button"
                style={s.groupHeader}
                onClick={() => toggleGroup(group)}
                aria-expanded={isOpen}
              >
                <span style={s.groupChevron}>{isOpen ? "▾" : "▸"}</span>
                <span style={s.groupLabel}>{group}</span>
                {activeInGroup > 0 && (
                  <span style={s.groupBadge}>{activeInGroup}</span>
                )}
              </button>

              {isOpen && (
                <div style={s.chipRow}>
                  {groupTags.map(tag => {
                    const active = selected.includes(tag.id);
                    return (
                      <button
                        key={tag.id}
                        type="button"
                        title={tag.description}
                        style={{
                          ...s.chip,
                          ...(active ? s.chipActive : s.chipInactive),
                        }}
                        onClick={() => toggle(tag.id)}
                        aria-pressed={active}
                      >
                        {tag.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {selectedCount === 0 && (
        <p style={s.hint}>No tags selected. Expand a group above to add tags.</p>
      )}

      {selectedCount > 0 && (
        <div style={s.selectedSummary}>
          {selected.map(id => {
            const def = available.find(t => t.id === id);
            return def ? (
              <span key={id} style={s.selectedChip}>
                {def.label}
                <button
                  type="button"
                  style={s.removeBtn}
                  onClick={() => toggle(id)}
                  aria-label={`Remove ${def.label}`}
                >×</button>
              </span>
            ) : null;
          })}
        </div>
      )}
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  wrapper: {
    display: "flex",
    flexDirection: "column",
    gap: "0.35rem",
  },
  header: {
    display: "flex",
    alignItems: "center",
    gap: "0.5rem",
  },
  label: {
    fontSize: "11px",
    letterSpacing: "0.04em",
    textTransform: "uppercase",
    color: "#8C8A7E",
    fontFamily: "'Barlow Condensed', sans-serif",
  },
  countBadge: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "10px",
    color: "#5C7A6E",
    border: "1px solid #2A3A34",
    borderRadius: "3px",
    padding: "1px 5px",
    background: "#1A2820",
  },
  groups: {
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    border: "1px solid #2A2A30",
    borderRadius: "4px",
    overflow: "hidden",
  },
  group: {
    borderBottom: "1px solid #2A2A30",
    // Last child: remove bottom border via inline override per-render
  },
  groupHeader: {
    display: "flex",
    alignItems: "center",
    gap: "0.4rem",
    width: "100%",
    background: "#1C1C22",
    border: "none",
    padding: "0.45rem 0.75rem",
    cursor: "pointer",
    textAlign: "left",
  },
  groupChevron: {
    fontSize: "11px",
    color: "#5C5A50",
    width: "10px",
    flexShrink: 0,
  },
  groupLabel: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "13px",
    letterSpacing: "0.03em",
    color: "#8C8A7E",
    flex: 1,
  },
  groupBadge: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "10px",
    color: "#5C7A6E",
    border: "1px solid #2A3A34",
    borderRadius: "10px",
    padding: "0px 5px",
    background: "#1A2820",
  },
  chipRow: {
    display: "flex",
    flexWrap: "wrap",
    gap: "0.35rem",
    padding: "0.5rem 0.75rem",
    background: "#15151A",
  },
  chip: {
    border: "1px solid",
    borderRadius: "3px",
    padding: "2px 8px",
    fontSize: "12px",
    fontFamily: "'IBM Plex Mono', monospace",
    cursor: "pointer",
    transition: "background 0.1s, color 0.1s",
  },
  chipActive: {
    background: "#2A3A34",
    borderColor: "#5C7A6E",
    color: "#A8D4C4",
  },
  chipInactive: {
    background: "transparent",
    borderColor: "#3A3A40",
    color: "#5C5A50",
  },
  hint: {
    fontSize: "11px",
    color: "#4A4840",
    margin: "2px 0 0",
  },
  selectedSummary: {
    display: "flex",
    flexWrap: "wrap",
    gap: "0.3rem",
    marginTop: "0.25rem",
  },
  selectedChip: {
    display: "inline-flex",
    alignItems: "center",
    gap: "3px",
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "11px",
    color: "#A8D4C4",
    background: "#1A2820",
    border: "1px solid #2A3A34",
    borderRadius: "3px",
    padding: "1px 4px 1px 6px",
  },
  removeBtn: {
    background: "transparent",
    border: "none",
    color: "#5C7A6E",
    cursor: "pointer",
    fontSize: "13px",
    padding: "0 1px",
    lineHeight: 1,
  },
};
