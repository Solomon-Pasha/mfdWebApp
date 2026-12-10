// ---------------------------------------------------------------------------
// tags.ts
// Predefined tags for skills and jutsu.
//
// SKILL TAGS: one tag per canonical skill name. Used to express which skills
// a jutsu or custom skill interacts with — e.g. "rollable alongside
// Athletics and Physique but not Stealth or Survival".
//
// STUNT TAGS: kinds of stunt (Models/Stunts.cs StuntTags). Bloodlines are
// stunts tagged stunt:Bloodline.
//
// JUTSU-ONLY TAGS: functional and elemental tags that describe what a jutsu
// does without mapping to a specific skill.
//
// Tags are stored as string[] in TagsJson on SkillEntity and JutsuEntity.
// The id is the stable stored value; label is display only.
// ---------------------------------------------------------------------------

export interface TagDefinition {
  id: string;
  label: string;
  description: string;
  appliesTo: ("skill" | "jutsu" | "stunt")[];
  group: string;
}

export const ALL_TAGS: TagDefinition[] = [
  // ── Skill: Combat ─────────────────────────────────────────────────────────
  { id: "skill:Taijutsu",        label: "Taijutsu",        group: "Skill — Combat",   description: "Relevant to unarmed and hand-to-hand combat.",              appliesTo: ["skill", "jutsu"] },
  { id: "skill:Melee Weapons",   label: "Melee Weapons",   group: "Skill — Combat",   description: "Relevant to fighting with handheld weapons.",               appliesTo: ["skill", "jutsu"] },
  { id: "skill:Ranged Weapons",  label: "Ranged Weapons",  group: "Skill — Combat",   description: "Relevant to bows, thrown weapons, ranged attacks.",         appliesTo: ["skill", "jutsu"] },
  { id: "skill:Alertness",       label: "Alertness",       group: "Skill — Combat",   description: "Relevant to noticing danger and acting first.",             appliesTo: ["skill", "jutsu"] },

  // ── Skill: Physical ───────────────────────────────────────────────────────
  { id: "skill:Athletics",       label: "Athletics",       group: "Skill — Physical", description: "Relevant to running, jumping, climbing, acrobatics.",       appliesTo: ["skill", "jutsu"] },
  { id: "skill:Physique",        label: "Physique",        group: "Skill — Physical", description: "Relevant to raw toughness and physical resilience.",        appliesTo: ["skill", "jutsu"] },
  { id: "skill:Stealth",         label: "Stealth",         group: "Skill — Physical", description: "Relevant to moving unseen and unheard.",                   appliesTo: ["skill", "jutsu"] },
  { id: "skill:Survival",        label: "Survival",        group: "Skill — Physical", description: "Relevant to living off the land and enduring conditions.",  appliesTo: ["skill", "jutsu"] },

  // ── Skill: Social ─────────────────────────────────────────────────────────
  { id: "skill:Deceit",          label: "Deceit",          group: "Skill — Social",   description: "Relevant to lying and misdirection.",                       appliesTo: ["skill", "jutsu"] },
  { id: "skill:Empathy",         label: "Empathy",         group: "Skill — Social",   description: "Relevant to reading people's feelings and intentions.",     appliesTo: ["skill", "jutsu"] },
  { id: "skill:Intimidation",    label: "Intimidation",    group: "Skill — Social",   description: "Relevant to coercion through fear.",                        appliesTo: ["skill", "jutsu"] },
  { id: "skill:Performance",     label: "Performance",     group: "Skill — Social",   description: "Relevant to entertainment and persuasion through showmanship.", appliesTo: ["skill", "jutsu"] },
  { id: "skill:Presence",        label: "Presence",        group: "Skill — Social",   description: "Relevant to force of personality and charisma.",            appliesTo: ["skill", "jutsu"] },
  { id: "skill:Rapport",         label: "Rapport",         group: "Skill — Social",   description: "Relevant to building genuine connection and trust.",        appliesTo: ["skill", "jutsu"] },
  { id: "skill:Resolve",         label: "Resolve",         group: "Skill — Social",   description: "Relevant to mental fortitude and resisting pressure.",      appliesTo: ["skill", "jutsu"] },

  // ── Skill: Knowledge ──────────────────────────────────────────────────────
  { id: "skill:Cracking",        label: "Cracking",        group: "Skill — Knowledge", description: "Relevant to bypassing locks, traps, and security.",       appliesTo: ["skill", "jutsu"] },
  { id: "skill:Cryptography",    label: "Cryptography",    group: "Skill — Knowledge", description: "Relevant to codes, ciphers, and hidden messages.",        appliesTo: ["skill", "jutsu"] },
  { id: "skill:Craftsmanship",   label: "Craftsmanship",   group: "Skill — Knowledge", description: "Relevant to a chosen craft or trade.",                   appliesTo: ["skill", "jutsu"] },
  { id: "skill:Examination",     label: "Examination",     group: "Skill — Knowledge", description: "Relevant to investigation and forensic observation.",     appliesTo: ["skill", "jutsu"] },
  { id: "skill:Medical Knowledge", label: "Medical Knowledge", group: "Skill — Knowledge", description: "Relevant to diagnosis, treatment, and anatomy.",     appliesTo: ["skill", "jutsu"] },

  // ── Skill: Ninjutsu ───────────────────────────────────────────────────────
  { id: "skill:Chakra Reserves", label: "Chakra Reserves", group: "Skill — Ninjutsu", description: "Relevant to total chakra capacity.",                       appliesTo: ["skill", "jutsu"] },
  { id: "skill:Medical Ninjutsu", label: "Medical Ninjutsu", group: "Skill — Ninjutsu", description: "Relevant to chakra-based healing techniques.",          appliesTo: ["skill", "jutsu"] },
  { id: "skill:Sealing",         label: "Sealing",         group: "Skill — Ninjutsu", description: "Relevant to fuinjutsu and sealing arts.",                  appliesTo: ["skill", "jutsu"] },
  { id: "skill:Technique Hacking", label: "Technique Hacking", group: "Skill — Ninjutsu", description: "Relevant to reverse-engineering jutsu.",             appliesTo: ["skill", "jutsu"] },

  // ── Elements (jutsu only) ─────────────────────────────────────────────────
  { id: "elem:Fire",      label: "Fire",      group: "Element", description: "Fire-natured technique.",      appliesTo: ["jutsu"] },
  { id: "elem:Water",     label: "Water",     group: "Element", description: "Water-natured technique.",     appliesTo: ["jutsu"] },
  { id: "elem:Earth",     label: "Earth",     group: "Element", description: "Earth-natured technique.",     appliesTo: ["jutsu"] },
  { id: "elem:Wind",      label: "Wind",      group: "Element", description: "Wind-natured technique.",      appliesTo: ["jutsu"] },
  { id: "elem:Lightning", label: "Lightning", group: "Element", description: "Lightning-natured technique.", appliesTo: ["jutsu"] },

  // ── Functional roles (jutsu only) ─────────────────────────────────────────
  { id: "role:Combat",     label: "Combat",     group: "Role", description: "Used in or directly relevant to combat.",           appliesTo: ["jutsu"] },
  { id: "role:Defensive",  label: "Defensive",  group: "Role", description: "Primarily blocks, absorbs, or mitigates harm.",     appliesTo: ["jutsu"] },
  { id: "role:Movement",   label: "Movement",   group: "Role", description: "Affects or assists physical movement.",             appliesTo: ["jutsu"] },
  { id: "role:Persistent", label: "Persistent", group: "Role", description: "Creates lasting effects, structures, or aspects.",  appliesTo: ["jutsu"] },
  { id: "role:Utility",    label: "Utility",    group: "Role", description: "General-purpose or non-combat use.",                appliesTo: ["jutsu"] },
  { id: "role:Stealth",    label: "Stealth (role)", group: "Role", description: "Aids hiding, concealment, or infiltration.",   appliesTo: ["jutsu"] },

  // ── Stunt kinds (StuntTags in Models/Stunts.cs) ──────────────────────────
  { id: "stunt:Bloodline",      label: "Bloodline",         group: "Stunt", description: "An innate bloodline (0 XP). Other stunts can require it.", appliesTo: ["stunt"] },
  { id: "stunt:Combination",    label: "Combination",       group: "Stunt", description: "Lets two or three buffs stack on one roll (Buff Stacking).", appliesTo: ["stunt"] },
  { id: "stunt:MartialArt",     label: "Martial art style", group: "Stunt", description: "Martial Arts Style mechanics; only one per round.",          appliesTo: ["stunt"] },
  { id: "stunt:Repeatable",     label: "Repeatable",        group: "Stunt", description: "Can be bought more than once (e.g. per element).",          appliesTo: ["stunt"] },
  { id: "stunt:NotPurchasable", label: "Not for sale",      group: "Stunt", description: "Granted by the story, not bought with XP.",                 appliesTo: ["stunt"] },
  { id: "stunt:Draft",          label: "Draft / withdrawn", group: "Stunt", description: "Draft or withdrawn; kept for reference.",                    appliesTo: ["stunt"] },
  { id: "stunt:Action",         label: "Stunt action",      group: "Stunt", description: "A stunt's action as a jutsu (Kamui: Space Stretch): requires the stunt, costs no XP, level follows a skill.", appliesTo: ["jutsu"] },
];

export type TagGroup = string;

/** All unique group names in display order. */
export const TAG_GROUPS: TagGroup[] = [
  "Skill — Combat",
  "Skill — Physical",
  "Skill — Social",
  "Skill — Knowledge",
  "Skill — Ninjutsu",
  "Element",
  "Role",
  "Stunt",
];

/** Tags that apply to skills. */
export const SKILL_TAGS = ALL_TAGS.filter(t => t.appliesTo.includes("skill"));

/** Tags that apply to jutsu. */
export const JUTSU_TAGS = ALL_TAGS.filter(t => t.appliesTo.includes("jutsu"));

/** Tags that apply to stunts. */
export const STUNT_TAGS = ALL_TAGS.filter(t => t.appliesTo.includes("stunt"));

/** Look up a tag definition by id. Returns undefined if not found. */
export function getTag(id: string): TagDefinition | undefined {
  return ALL_TAGS.find(t => t.id === id);
}

/** Group a list of tags by their group field. */
export function groupTags(tags: TagDefinition[]): Record<TagGroup, TagDefinition[]> {
  const result: Record<string, TagDefinition[]> = {};
  for (const tag of tags) {
    if (!result[tag.group]) result[tag.group] = [];
    result[tag.group].push(tag);
  }
  return result;
}
