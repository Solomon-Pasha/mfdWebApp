// ---------------------------------------------------------------------------
// tags.ts
// Predefined tags for skills, jutsu and stunts.
//
// SKILL TAGS: one tag per canonical skill name. Used to express which skills
// a jutsu or custom skill interacts with — e.g. "rollable alongside
// Athletics and Physique but not Stealth or Survival".
//
// ELEMENT TAGS (jutsu only): the jutsu's elemental nature.
//
// ROLE TAGS (skills and jutsu): what the ability is for in a fight. The
// combat board sorts a unit's abilities by these — see features/combat/lib/abilities.ts.
//
// COMBAT TAGS (skills and jutsu) — read by the server (CombatProfiles.cs):
//   atk:*     kind of attack — decides what the target may roll against it
//   def:*     kinds of attack it can be rolled to defend against
//   range:*   how far its targets can be
//   weapon:*  Weapon rating (extra shifts on a hit)
//   trait:*   counterattack behaviour; Energy / ArmorPiercing vs armor
// Abilities with no combat attack/defence kind (social, knowledge…) are left
// off the combat board.
//
// STUNT TAGS: kinds of stunt (Models/Stunts.cs StuntTags). Bloodlines are
// stunts tagged stunt:Bloodline; stunt:Action marks a stunt's action jutsu.
//
// Canonical skills get their tags from SkillSeeder.cs.
// This is the only tag list: every picker and the combat board read it.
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
  { id: "skill:Athletics",       label: "Athletics",       group: "Skill — Combat",   description: "Relevant to running, jumping, climbing, acrobatics.",       appliesTo: ["skill", "jutsu"] },

  // ── Skill: Physical ───────────────────────────────────────────────────────
  { id: "skill:Physique",        label: "Physique",        group: "Skill — Physical", description: "Relevant to raw toughness and physical resilience.",        appliesTo: ["skill", "jutsu"] },
  { id: "skill:Stealth",         label: "Stealth",         group: "Skill — Physical", description: "Relevant to moving unseen and unheard.",                   appliesTo: ["skill", "jutsu"] },
  { id: "skill:Survival",        label: "Survival",        group: "Skill — Physical", description: "Relevant to living off the land and enduring conditions.",  appliesTo: ["skill", "jutsu"] },
  { id: "skill:Cracking",        label: "Cracking",        group: "Skill — Physical", description: "Relevant to bypassing locks, traps, and security.",       appliesTo: ["skill", "jutsu"] },
  { id: "skill:Craftsmanship",   label: "Craftsmanship",   group: "Skill — Physical", description: "Relevant to a chosen craft or trade.",                   appliesTo: ["skill", "jutsu"] },
  { id: "skill:Examination",     label: "Examination",     group: "Skill — Physical", description: "Relevant to investigation and forensic observation.",     appliesTo: ["skill", "jutsu"] },

  // ── Skill: Social ─────────────────────────────────────────────────────────
  { id: "skill:Deceit",          label: "Deceit",          group: "Skill — Social",   description: "Relevant to lying and misdirection.",                       appliesTo: ["skill", "jutsu"] },
  { id: "skill:Empathy",         label: "Empathy",         group: "Skill — Social",   description: "Relevant to reading people's feelings and intentions.",     appliesTo: ["skill", "jutsu"] },
  { id: "skill:Intimidation",    label: "Intimidation",    group: "Skill — Social",   description: "Relevant to coercion through fear.",                        appliesTo: ["skill", "jutsu"] },
  { id: "skill:Performance",     label: "Performance",     group: "Skill — Social",   description: "Relevant to entertainment and persuasion through showmanship.", appliesTo: ["skill", "jutsu"] },
  { id: "skill:Presence",        label: "Presence",        group: "Skill — Social",   description: "Relevant to force of personality and charisma.",            appliesTo: ["skill", "jutsu"] },
  { id: "skill:Rapport",         label: "Rapport",         group: "Skill — Social",   description: "Relevant to building genuine connection and trust.",        appliesTo: ["skill", "jutsu"] },
  { id: "skill:Resolve",         label: "Resolve",         group: "Skill — Social",   description: "Relevant to mental fortitude and resisting pressure.",      appliesTo: ["skill", "jutsu"] },

  // ── Skill: Knowledge ──────────────────────────────────────────────────────
  { id: "skill:Cryptography",    label: "Cryptography",    group: "Skill — Knowledge", description: "Relevant to codes, ciphers, and hidden messages.",        appliesTo: ["skill", "jutsu"] },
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
  { id: "elem:Shadow",    label: "Shadow",    group: "Element", description: "Shadow technique (Nara clan).", appliesTo: ["jutsu"] },

  // ── Functional roles (skills and jutsu) ──────────────────────────────────
  // The combat board's skills panel groups a unit's abilities by these:
  //   role:Combat → Attack · role:Movement → Sprint · role:Buff → Buff
  //   role:Defensive → Defence · anything else → Other · role:Passive → hidden
  { id: "role:Combat",     label: "Attack",     group: "Role", description: "Used to make attacks. Listed under Attack in combat.",                   appliesTo: ["skill", "jutsu"] },
  { id: "role:Defensive",  label: "Defensive",  group: "Role", description: "Blocks, dodges, absorbs, or mitigates harm. Listed under Defence in combat.", appliesTo: ["skill", "jutsu"] },
  { id: "role:Movement",   label: "Movement",   group: "Role", description: "Moves you between zones. Listed under Sprint in combat.",               appliesTo: ["skill", "jutsu"] },
  { id: "role:Maneuver",   label: "Maneuver",   group: "Role", description: "Places aspects on people or the scene. Listed under Maneuver in combat.", appliesTo: ["skill", "jutsu"] },
  { id: "role:Buff",       label: "Buff",       group: "Role", description: "Grants bonuses, heals, or otherwise strengthens yourself or allies. Listed under Buff in combat.", appliesTo: ["skill", "jutsu"] },
  { id: "role:Persistent", label: "Persistent", group: "Role", description: "Creates lasting effects, structures, or aspects.",                        appliesTo: ["jutsu"] },
  { id: "role:Utility",    label: "Utility",    group: "Role", description: "General-purpose or non-combat use.",                                      appliesTo: ["skill", "jutsu"] },
  { id: "role:Stealth",    label: "Stealth (role)", group: "Role", description: "Aids hiding, concealment, or infiltration.",                         appliesTo: ["skill", "jutsu"] },
  { id: "role:Passive",    label: "Passive",    group: "Role", description: "Not rolled directly — sets a pool or track (e.g. Chakra Reserves). Hidden from the combat skills panel.", appliesTo: ["skill"] },

  // ── Attack kind (skills and jutsu) ────────────────────────────────────────
  // What kind of attack the ability makes. Decides what the target may roll
  // against it — see def:* below and combat/CombatProfiles.cs.
  // Untagged Attack/Maneuver jutsu default to Melee (range ≤ melee), Area
  // (zone-wide AOE) or Ranged.
  { id: "atk:Melee",      label: "Melee attack",    group: "Attack kind", description: "Rolled against Athletics (dodge) or a melee combat skill. A winning melee defence counterattacks.", appliesTo: ["skill", "jutsu"] },
  { id: "atk:Ranged",     label: "Ranged attack",   group: "Attack kind", description: "Rolled against Athletics or a barrier. A target in the same zone may defend with a melee skill instead.", appliesTo: ["skill", "jutsu"] },
  { id: "atk:Area",       label: "Area attack",     group: "Attack kind", description: "Hits a whole zone or area — targets can only dodge (Athletics).", appliesTo: ["skill", "jutsu"] },
  { id: "atk:Mental",     label: "Mental attack",   group: "Attack kind", description: "Mind techniques (e.g. Yamanaka). Rolled against Resolve; causes mental stress.", appliesTo: ["skill", "jutsu"] },
  { id: "atk:Genjutsu",   label: "Genjutsu",        group: "Attack kind", description: "Illusion / mind control. Resisted with Alertness; places an aspect rather than stress.", appliesTo: ["skill", "jutsu"] },
  { id: "atk:Ambush",     label: "Ambush",          group: "Attack kind", description: "Stealth vs Alertness. On success the target becomes Flat-Footed.", appliesTo: ["skill", "jutsu"] },
  { id: "atk:Deceive",    label: "Social: Deceive", group: "Attack kind", description: "Social attack (Deceit) — defended by Deceit or Empathy.", appliesTo: ["skill", "jutsu"] },
  { id: "atk:Assess",     label: "Social: Assess",  group: "Attack kind", description: "Social attack (Empathy) — defended by Deceit or Rapport.", appliesTo: ["skill", "jutsu"] },
  { id: "atk:Threaten",   label: "Social: Threaten", group: "Attack kind", description: "Social attack (Intimidation) — defended by Resolve.", appliesTo: ["skill", "jutsu"] },
  { id: "atk:TakeCharge", label: "Social: Take Charge", group: "Attack kind", description: "Social attack (Presence) — defended by Presence or Resolve.", appliesTo: ["skill", "jutsu"] },
  { id: "atk:ChitChat",   label: "Social: Chit-Chat", group: "Attack kind", description: "Social attack (Rapport) — defended by Empathy or Presence.", appliesTo: ["skill", "jutsu"] },

  // ── Defends against (skills and jutsu) ────────────────────────────────────
  { id: "def:Melee",      label: "vs Melee",        group: "Defends against", description: "Can be rolled against melee attacks (and same-zone ranged attacks).", appliesTo: ["skill", "jutsu"] },
  { id: "def:Ranged",     label: "vs Ranged",       group: "Defends against", description: "Can be rolled against ranged attacks (dodges, barriers like MEW).", appliesTo: ["skill", "jutsu"] },
  { id: "def:Area",       label: "vs Area",         group: "Defends against", description: "Can be rolled to dodge area attacks.", appliesTo: ["skill", "jutsu"] },
  { id: "def:Mental",     label: "vs Mental",       group: "Defends against", description: "Can be rolled against mind attacks.", appliesTo: ["skill", "jutsu"] },
  { id: "def:Genjutsu",   label: "vs Genjutsu",     group: "Defends against", description: "Can be rolled to resist or break genjutsu.", appliesTo: ["skill", "jutsu"] },
  { id: "def:Ambush",     label: "vs Ambush",       group: "Defends against", description: "Can be rolled to spot an ambush.", appliesTo: ["skill", "jutsu"] },
  { id: "def:Deceive",    label: "vs Deceive",      group: "Defends against", description: "Social defence against Deceit.", appliesTo: ["skill", "jutsu"] },
  { id: "def:Assess",     label: "vs Assess",       group: "Defends against", description: "Social defence against Empathy.", appliesTo: ["skill", "jutsu"] },
  { id: "def:Threaten",   label: "vs Threaten",     group: "Defends against", description: "Social defence against Intimidation.", appliesTo: ["skill", "jutsu"] },
  { id: "def:TakeCharge", label: "vs Take Charge",  group: "Defends against", description: "Social defence against Presence.", appliesTo: ["skill", "jutsu"] },
  { id: "def:ChitChat",   label: "vs Chit-Chat",    group: "Defends against", description: "Social defence against Rapport.", appliesTo: ["skill", "jutsu"] },

  // ── Range (skills and jutsu) ──────────────────────────────────────────────
  // How far away a target may be. Jutsu without one use their spec sheet's
  // Range row; skills without one use their attack kind (melee → Melee,
  // ranged → 2 zones, as thrown weapons).
  { id: "range:Personal", label: "Personal",        group: "Range", description: "Only affects the user.",                               appliesTo: ["skill", "jutsu"] },
  { id: "range:Melee",    label: "Melee",           group: "Range", description: "A target in melee — same zone, arm's reach.",          appliesTo: ["skill", "jutsu"] },
  { id: "range:Zone",     label: "Same zone",       group: "Range", description: "Any target in the user's zone.",                       appliesTo: ["skill", "jutsu"] },
  { id: "range:1",        label: "1 zone",          group: "Range", description: "A target up to 1 zone away.",                          appliesTo: ["skill", "jutsu"] },
  { id: "range:2",        label: "2 zones",         group: "Range", description: "A target up to 2 zones away (thrown weapons).",        appliesTo: ["skill", "jutsu"] },
  { id: "range:3",        label: "3 zones",         group: "Range", description: "A target up to 3 zones away.",                         appliesTo: ["skill", "jutsu"] },
  { id: "range:4",        label: "4 zones",         group: "Range", description: "A target up to 4 zones away.",                         appliesTo: ["skill", "jutsu"] },
  { id: "range:Any",      label: "Any distance",    group: "Range", description: "Anyone on the board.",                                 appliesTo: ["skill", "jutsu"] },

  // ── Weapon rating ─────────────────────────────────────────────────────────
  { id: "weapon:1",       label: "Weapon:1",        group: "Weapon", description: "+1 shift on a hit — Taijutsu (Ninja Hands), kunai.",  appliesTo: ["skill", "jutsu"] },
  { id: "weapon:2",       label: "Weapon:2",        group: "Weapon", description: "+2 shifts on a hit — most melee weapons.",            appliesTo: ["skill", "jutsu"] },
  { id: "weapon:3",       label: "Weapon:3",        group: "Weapon", description: "+3 shifts on a hit — very large or special weapons.", appliesTo: ["skill", "jutsu"] },
  { id: "weapon:4",       label: "Weapon:4",        group: "Weapon", description: "+4 shifts on a hit — most explosives.",               appliesTo: ["skill", "jutsu"] },

  // ── Traits ────────────────────────────────────────────────────────────────
  { id: "trait:Counter",   label: "Counterattacks", group: "Trait", description: "Defending with this in melee damages an attacker who rolls lower.", appliesTo: ["skill", "jutsu"] },
  { id: "trait:NoCounter", label: "No counterattack", group: "Trait", description: "Attacks with this can't be counterattacked (e.g. Water Whip).", appliesTo: ["skill", "jutsu"] },
  { id: "trait:Energy",    label: "Energy attack", group: "Trait", description: "Physical armor doesn't stop it (Fire jutsu count automatically). Only Armor(Energy) helps.", appliesTo: ["skill", "jutsu"] },
  { id: "trait:ArmorPiercing", label: "Armor-piercing", group: "Trait", description: "Halves the target's armor (Lightning jutsu count automatically).", appliesTo: ["skill", "jutsu"] },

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
  "Attack kind",
  "Defends against",
  "Range",
  "Weapon",
  "Trait",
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

/** Reads a stored TagsJson string; anything unreadable is no tags. */
export function parseTags(json: string | null | undefined): string[] {
  try { const v = JSON.parse(json ?? "[]"); return Array.isArray(v) ? v.filter((t) => typeof t === "string") : []; } catch { return []; }
}
