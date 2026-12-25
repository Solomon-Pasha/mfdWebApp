// ---------------------------------------------------------------------------
// CombatModels.cs
// In-memory data model for the MfD combat simulator.
// Sessions are held in CombatSessionStore (singleton) and are lost on
// server restart — no database persistence.
//
// Rules references (MfD_Rules__Fated_to_Die.docx):
//   Zones / borders      p.43  "Locations are divided into zones..."
//   Melee                p.38  "Being at melee range means..."
//   Aspects / fragile    p.9   "Some aspects are 'fragile', meaning they
//                               disappear very quickly."
//   Scene aspects        p.43  "Throw down a smoke bomb to create the
//                               'Burst of Smoke' Aspect on the scene."
//   Character aspects    p.37  "You may invoke/tag each Aspect on your
//                               character sheet at most once per combat."
//   Melee pairs          p.38  "It is assumed that people will back out of
//                               melee range between rolls unless they
//                               explicitly engage in melee."
//   Initiative           p.37  "Once the initiative order is determined,
//                               the same initiative order is used for all
//                               subsequent rounds."
//   Stress / consequences p.35 "Consequences are injuries..."
//   Chakra boost         p.37  "At the start of each combat round..."
// ---------------------------------------------------------------------------

using System.Collections.Concurrent;

namespace FatedToDie.Combat;

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

/// <summary>Lifecycle state of a combat session.</summary>
public enum CombatPhase
{
    /// <summary>Scene is being set up — zones, entities, and aspects can be
    /// freely added before initiative is rolled.</summary>
    Setup,

    /// <summary>Initiative has been determined and rounds are running.</summary>
    Active,

    /// <summary>Combat is over; the session is read-only.</summary>
    Ended,
}

public enum ConsequenceSeverity { Mild, Moderate, Severe }

// ---------------------------------------------------------------------------
// Aspect
// ---------------------------------------------------------------------------

/// <summary>
/// A narrative aspect that can be invoked for bonuses or compelled for
/// complications. Aspects exist on zones, on the scene, or on characters.
///
/// Tag model:
///   MultiTaggable — the maximum number of times this aspect can be tagged
///     on a single roll. Defaults to 1 (standard aspect). Aspects created
///     by jutsu with the Multi-Taggable advantage have higher values (2–5).
///     This is a design-time cap: it never changes after the aspect is created.
///
///   Tags — the current pool of free tags available on this aspect.
///     Tags are earned by:
///       - Creating an aspect via Maneuver (creator gets 1 tag)
///       - Consequences (attacker gets 1 tag when they inflict one)
///       - Jutsu effects that grant tags explicitly
///     Tags are spent by using them for a free invocation. Once the pool
///     reaches 0, further invocations cost a Fate Point.
///     Tags are kept separate from the MultiTaggable cap so that
///     effects that grant free tags (consequences, jutsu) can add to the
///     pool independently without conflating "how many times can this be
///     used per roll" with "how many free uses are currently available".
///
/// Rules references:
///   Multi-Taggable jutsu advantage (rules doc): +30/+60/+100/+150 strain
///     for 2×/3×/4×/5× taggable on the same roll.
///   Consequences: attacker always gets a free tag on infliction (p.35).
///   Aspect Tags (p.9): tag must be used by end of the turn after creation.
/// </summary>
public sealed record CombatAspect
{
    public required string Id { get; init; }
    public required string Text { get; set; }

    /// <summary>
    /// Maximum times this aspect can be tagged on a single roll.
    /// 1 = standard. 2–5 for Multi-Taggable jutsu aspects.
    /// </summary>
    public int MultiTaggable { get; set; } = 1;

    /// <summary>
    /// Per-character pool of free tags. Key = entity id, value = number of
    /// free tags that character currently holds on this aspect.
    ///
    /// Characters absent from the map have zero free tags and must spend a
    /// Fate Point to invoke. This matters in multi-party fights: the inflictor
    /// of a consequence gets a free tag; their opponent does not, so they
    /// cannot freely invoke the injury they didn't cause.
    ///
    /// Examples:
    ///   Aspect placed by Maneuver:  { "entity-alice": 1 }
    ///   Consequence inflicted by A on B, A passes tag to ally C:
    ///     after infliction: { "entity-alice": 1 }
    ///     after pass:       { "entity-charlie": 1 }  (Alice's tag moved)
    ///   Multi-Taggable aspect (2×) created by Alice, both tags kept:
    ///     { "entity-alice": 2 }
    ///   Jutsu grants a tag to every ally in the zone:
    ///     { "entity-alice": 1, "entity-bob": 1, "entity-charlie": 1 }
    /// </summary>
    public Dictionary<string, int> Tags { get; set; } = new();

    /// <summary>Whether this aspect disappears automatically at the end of
    /// the current round (e.g. "Flat-Footed").</summary>
    public bool IsFragile { get; set; }

    /// <summary>The aspect's free tags are one pool shared by all holders:
    /// the first tag spent by anyone removes the aspect (Flat-Footed).</summary>
    public bool SingleUseTag { get; set; }

    /// <summary>Set on the aspect a successful ambush places (Flat-Footed).
    /// It goes when the unit it sits on gets its own turn (rules: Ambushes),
    /// whatever it is called, so a renamed one still clears. Separate from
    /// IsFragile, which still clears at end of round.</summary>
    public bool ClearsOnOwnTurn { get; set; }

    /// <summary>CharacterId of the entity that created this aspect via a
    /// Maneuver, or null if placed at scene setup by the GM.</summary>
    public string? CreatedByCharacterId { get; set; }

    /// <summary>Round on which this aspect was created.</summary>
    public int CreatedOnRound { get; set; }

    // ---- Power-up aspects from jutsu (B1/B2) ------------------------------

    /// <summary>Rolls the free tags work on (skill names / group:* tokens);
    /// null = any roll.</summary>
    public List<string>? TagSkills { get; set; }

    /// <summary>Free tags refilled to this count each round; null = no refill.</summary>
    public int? RefreshTags { get; set; }

    /// <summary>Last round it lasts; null = until removed.</summary>
    public int? ExpiresAfterRound { get; set; }

    public int? SourceJutsuId { get; set; }
    /// <summary>Entity that cast the jutsu that made it (so the caster can dispel it).</summary>
    public string? SourceCasterId { get; set; }

    /// <summary>Lost when its holder leaves this zone (Defend the Log).</summary>
    public string? BoundZoneId { get; set; }

    /// <summary>Tagging it MultiTaggable (≥4) times on one roll costs the
    /// roller 1 physical stress (Multi-Taggable 4× rule).</summary>
    public bool StressAtMax { get; set; }
}

// ---------------------------------------------------------------------------
// Stress and Consequences
// ---------------------------------------------------------------------------

/// <summary>
/// A stress track (physical or mental). Length is set by the character's
/// Physique (physical) or Resolve (mental) at combat start.
///
/// Filled boxes cannot be used for absorbing stress until cleared.
/// Characters are Taken Out when all boxes are filled and a Consequence
/// cannot absorb the remaining stress.
/// </summary>
public sealed class StressTrack
{
    public required int BoxCount { get; set; }

    /// <summary>Which boxes are filled. Index 0 = box 1 (1-stress box).</summary>
    public required bool[] Filled { get; set; }

    /// <summary>Returns the lowest available box that can absorb the given
    /// number of stress shifts, or -1 if none is available.</summary>
    public int FirstAvailableBox(int shifts)
    {
        if (shifts < 1) return -1;
        for (int i = shifts - 1; i < Filled.Length; i++)
            if (!Filled[i]) return i;
        return -1;
    }

    /// <summary>
    /// Marks stress per the rules' "high lethality" rule: fill the box for
    /// that much stress (or the next empty one to its right), then every
    /// empty box to its left. Returns the box number marked (1-based), or
    /// null if the stress doesn't fit and needs Consequences.
    /// </summary>
    public int? TryAbsorb(int stress)
    {
        if (stress <= 0) return 0;
        var box = FirstAvailableBox(stress);
        if (box < 0) return null;
        for (int i = 0; i <= box; i++) Filled[i] = true;
        return box + 1;
    }
}

/// <summary>Stress that didn't fit on a track and is waiting for the
/// entity to take Consequences (or be Taken Out).</summary>
public sealed record PendingStress
{
    public required string Id { get; init; }
    public StressTrackKind Track { get; init; }
    public int Amount { get; init; }
    /// <summary>Entity that caused it — gets a free tag on any Consequence.</summary>
    public string? FromEntityId { get; init; }
}

/// <summary>
/// A consequence taken when a stress track is overflowed.
/// Each consequence is itself an Aspect — the attacker who inflicted it
/// gets a free tag immediately. Uses the same Tags model as CombatAspect.
///
/// Penalty = Aspect bonus on relevant skill × severity multiplier:
///   Mild     = -0.5 × AB  (rounds to nearest int)
///   Moderate = -1   × AB
///   Severe   = -2   × AB
/// </summary>
public sealed class Consequence
{
    public required string Id { get; init; }
    public required ConsequenceSeverity Severity { get; set; }
    public required string Text { get; set; }

    /// <summary>Which track this consequence was taken on — each track has
    /// its own Mild / Moderate / Severe slots.</summary>
    public StressTrackKind Track { get; set; } = StressTrackKind.Physical;

    /// <summary>
    /// Per-character pool of free tags on this consequence.
    /// Key = entity id of the character who holds the tag.
    /// Follows the same model as CombatAspect.Tags — the attacker who
    /// inflicted this consequence gets 1 tag; other characters have none
    /// and must spend a Fate Point to invoke.
    /// </summary>
    public Dictionary<string, int> Tags { get; set; } = new();

    /// <summary>Already on the character's sheet when it joined the fight, so
    /// committing doesn't add it again (nor bring it back if it was healed
    /// on the sheet meanwhile).</summary>
    public bool FromSheet { get; init; }

    /// <summary>Added when the fight ended, not taken in it (Rapid
    /// Rejuvenation's Borrowed Energy). Kept out of Fate Points: it came
    /// after the conflict.</summary>
    public bool AfterFight { get; init; }

    /// <summary>Round on which this consequence clears (null = not yet
    /// assigned a recovery timeline).</summary>
    public int? ClearsOnRound { get; set; }
}

// ---------------------------------------------------------------------------
// Combat Entity (a character participating in the combat)
// ---------------------------------------------------------------------------

/// <summary>
/// Represents one character in the combat. Wraps the persistent character
/// record with in-combat transient state. Multiple entities from different
/// characters can exist in the same session (e.g. summons, clones).
/// </summary>
/// <summary>What a unit holds in its hand: the melee weapon it last attacked with
/// (rules: Weapons and Ninja Hands). Nothing is held when a fight starts.</summary>
public sealed record HeldWeapon(int ItemId, string Name);

/// <summary>
/// A bonus or penalty from a jutsu sitting on a unit (rules: Ninjutsu →
/// Skill Bonus / Skill Penalty; Buff Stacking). It adds to the roll's total,
/// never to the rank, so the Aspect Bonus still comes from the unmodified
/// rank. It targets skills (names or group:* tokens, see SkillMatch) or
/// every ability of one element.
/// </summary>
public sealed class ActiveBuff
{
    public required string Id { get; init; }
    public required string SourceName { get; init; }   // the jutsu that made it
    public int? JutsuId { get; init; }
    /// <summary>Elements of the source jutsu (Buff Stacking: combination
    /// stunts and the one-element-per-roll limit).</summary>
    public List<string> SourceElements { get; init; } = new();
    public required string CasterId { get; init; }
    public List<string> Skills { get; init; } = new();
    public string? Element { get; init; }
    /// <summary>Signed amount; negative = debuff.</summary>
    public int Bonus { get; set; }
    /// <summary>Second value the GM can switch to (C4), e.g. while moving.</summary>
    public int? AltBonus { get; init; }
    public string? AltLabel { get; init; }
    public bool UseAlt { get; set; }
    /// <summary>Signed number of Aspect Bonuses the amount is, when its
    /// formula was k×AB (for the itemised roll log); null otherwise.</summary>
    public double? AbK { get; init; }
    public double? AltAbK { get; init; }
    /// <summary>"Equal to current armor" buffs follow this armor's rating × ArmorK.</summary>
    public string? LinkedArmorId { get; init; }
    public double ArmorK { get; init; } = 1;
    public int Effect { get; init; }
    public int CastOnRound { get; init; }
    /// <summary>Ends when its caster's next turn starts (Substitution's off
    /// balance). Cleared in BeginTurnOf, not with the unit's own aspects.</summary>
    public bool UntilCasterTurn { get; init; }
    /// <summary>Last round it applies; null = the rest of the fight.</summary>
    public int? ExpiresAfterRound { get; init; }
    /// <summary>Put on the jutsu's own user by a Skill Bonus / Penalty row
    /// ("on the caster"), not on whoever it was cast at.</summary>
    public bool OnUser { get; init; }
    /// <summary>From a zone effect: held only while inside its zones
    /// (re-stamped by <see cref="CombatSession.RefreshZoneEffects"/>).</summary>
    public string? ZoneEffectId { get; init; }

    public bool Applies(AbilityProfile ability) =>
        Element is not null
            ? ability.Elements.Contains(Element, StringComparer.OrdinalIgnoreCase)
            : SkillMatch.Matches(Skills, ability);

    /// <summary>The amount right now (alt value, or linked armor).</summary>
    public int Current(CombatEntity holder)
    {
        if (LinkedArmorId is not null)
        {
            var a = holder.Armors.FirstOrDefault(x => x.Id == LinkedArmorId);
            int v = a is null ? 0 : Amounts.Clamp(Math.Ceiling(a.Rating * ArmorK - 1e-9));
            return Bonus < 0 ? -v : v;
        }
        return UseAlt && AltBonus is int alt ? alt : Bonus;
    }

    public string TargetText => Element is not null ? $"{Element} rolls" : SkillMatch.Describe(Skills);

    /// <summary>AB multiple of <see cref="Current"/>, if it is AB-based.</summary>
    public double? CurrentAbK => LinkedArmorId is not null ? null : UseAlt && AltBonus is not null ? AltAbK : AbK;

    public string Describe(CombatEntity holder)
    {
        int v = Current(holder);
        return $"{SourceName} {(v >= 0 ? "+" : "")}{v}" + (UseAlt && AltLabel is not null ? $" ({AltLabel})" : "");
    }
}

/// <summary>
/// Armor from a jutsu (rules: Armor). Takes its rating off each hit's
/// physical stress. Ratings don't stack — the highest applicable one is
/// used. Ablative armor loses a point per shift it blocks and the jutsu
/// ends at 0. Physical armor doesn't stop energy attacks unless
/// <see cref="Energy"/>; armor-piercing attacks halve it (rounded down).
/// </summary>
public sealed class ActiveArmor
{
    public required string Id { get; init; }
    public required string SourceName { get; init; }
    public int? JutsuId { get; init; }
    public int Rating { get; set; }
    public bool Ablative { get; init; }
    public bool Energy { get; init; }
    public int? ExpiresAfterRound { get; init; }
    /// <summary>Who cast it (for Breaks Painfully).</summary>
    public string? CasterId { get; init; }
    /// <summary>Physical stress the caster takes if it is broken (Breaks
    /// Painfully; 0 = none).</summary>
    public int BreakStress { get; init; }
    /// <summary>The worn armour item this came from (null for jutsu armour).
    /// Only worn items cost mobility (<see cref="CombatEntity.ArmourPenalty"/>).</summary>
    public int? ItemId { get; init; }
    /// <summary>Stops physical attacks. False only for energy-only armour
    /// (rules: Armor(Energy) stops energy, not physical force).</summary>
    public bool StopsPhysical { get; init; } = true;

    public string Describe() =>
        $"{SourceName}: Armor {Rating}{(Ablative ? " (ablative)" : "")}{(Energy ? (StopsPhysical ? " vs energy too" : " vs energy only") : "")}";
}

/// <summary>A bonus to initiative from a jutsu cast before combat starts
/// (rules: Initiative; "Affects Initiative" advantage).</summary>
public sealed record InitiativeBonus(string SourceName, int? JutsuId, int Bonus, string? CasterId = null);

public sealed class CombatEntity
{
    public required string Id { get; init; }           // unique within session
    public required string CharacterId { get; set; }   // FK to CharacterEntity
    public required string Name { get; set; }

    // ---- Initiative -------------------------------------------------------

    /// <summary>Set from Alertness at combat start, then fixed for the
    /// session (per rules: "the same initiative order is used for all
    /// subsequent rounds").</summary>
    public int InitiativeScore { get; set; }

    /// <summary>Athletics rank — breaks initiative ties (rules: "resolve it
    /// based on Athletics, highest to lowest").</summary>
    public int AthleticsTiebreak { get; set; }

    /// <summary>Whether this entity has taken their action this round.</summary>
    public bool HasActedThisRound { get; set; }

    /// <summary>Someone's Rapid Rejuvenation lowered this unit's stress in
    /// the fight (Borrowed Energy follows when the fight ends).</summary>
    public bool ReceivedRejuvenation { get; set; }

    // ---- Kamui (known-stunts.md → Kamui; Controllers/CombatController.Kamui.cs) ----

    /// <summary>Uses left while Kamui (Bend Space) is open; 0 = closed. It
    /// closes at the start of this unit's next turn.</summary>
    public int KamuiUses { get; set; }
    /// <summary>Backlash stress that fit on the physical track. Rapid
    /// Rejuvenation never lowers the track below this (medical ninjutsu
    /// can't clear it).</summary>
    public int KamuiBacklash { get; set; }
    /// <summary>Backlash points that didn't fit: ignored (no Consequence),
    /// the GM applies a permanent −1 after recovery.</summary>
    public int KamuiIgnored { get; set; }

    // ---- Resources --------------------------------------------------------

    public required StressTrack PhysicalStress { get; set; }
    public required StressTrack MentalStress { get; set; }

    public int ChakraMax { get; set; }
    public int ChakraCurrent { get; set; }

    /// <summary>Fate points available to this character this session.</summary>
    public int FatePoints { get; set; }

    // ---- Consequences -----------------------------------------------------

    /// <summary>Consequences are aspects — opponents get a free tag on each
    /// when inflicted. Moderate and Severe are one each per track; Mild
    /// slots are counted per track (see <see cref="PhysicalMildSlots"/>).</summary>
    public List<Consequence> Consequences { get; set; } = new();

    /// <summary>Mild Consequence slots on the Physical track, in total: the
    /// base one plus the extra from Physique 60+ (rules: Stress Tracks table,
    /// <c>Consequences.ExtraMildSlots</c>). Set at placement; 1 for units
    /// without a sheet.</summary>
    public int PhysicalMildSlots { get; set; } = 1;

    /// <summary>As <see cref="PhysicalMildSlots"/>, for the Mental track
    /// (Resolve).</summary>
    public int MentalMildSlots { get; set; } = 1;

    public int MildSlotsOn(StressTrackKind track) =>
        track == StressTrackKind.Mental ? MentalMildSlots : PhysicalMildSlots;

    // ---- Aspects ----------------------------------------------------------

    /// <summary>Character-sheet aspects copied in at combat start. Each may
    /// be invoked at most once per combat (rules p.37). The set here tracks
    /// which have been used — not the aspects themselves (those live on the
    /// permanent CharacterEntity).</summary>
    public List<string> CharacterAspectTexts { get; set; } = new();

    /// <summary>Ids of character-sheet aspects already invoked this combat.
    /// Once an aspect's text is in here, it cannot be invoked again.</summary>
    public HashSet<string> UsedCharacterAspects { get; set; } = new();

    /// <summary>Temporary aspects placed on this character during combat
    /// (by Maneuvers, jutsu effects, etc.).</summary>
    public List<CombatAspect> TemporaryAspects { get; set; } = new();

    // ---- Status -----------------------------------------------------------

    public bool IsTakenOut { get; set; }

    /// <summary>The melee weapon in hand, if any (see <see cref="HeldWeapon"/>).</summary>
    public HeldWeapon? Held { get; set; }

    /// <summary>Stress waiting on Consequences (see absorb endpoint).</summary>
    public List<PendingStress> PendingStress { get; set; } = new();

    /// <summary>Buffs and debuffs from jutsu currently on this unit.</summary>
    public List<ActiveBuff> Buffs { get; set; } = new();

    /// <summary>Armor from jutsu on this unit (highest applicable is used).</summary>
    public List<ActiveArmor> Armors { get; set; } = new();

    /// <summary>Initiative bonuses from jutsu cast before combat started.</summary>
    public List<InitiativeBonus> InitiativeBonuses { get; set; } = new();

    /// <summary>The combination stunts this unit's character owns (stunts on
    /// its sheet with parts), refreshed by LoadAbilities. Used by
    /// <see cref="BuffStacking"/> at roll time.</summary>
    public List<List<ComboPart>> OwnedCombinations { get; set; } = new();

    /// <summary>
    /// The buffs and debuffs on a roll of <paramref name="ability"/>, as
    /// itemised log terms labelled by source.
    /// Rules (Buff Stacking): the strongest set of positive buffs the owned
    /// combination stunts allow (BuffStacking.Choose), while every debuff applies.
    /// </summary>
    public List<RollTerm> BuffTerms(AbilityProfile ability)
    {
        var applying = Buffs.Where(b => b.Applies(ability)).Select(b => (b, v: b.Current(this))).ToList();
        var terms = new List<RollTerm>();
        foreach (var (b, v) in BuffStacking.Choose(applying, OwnedCombinations))
            terms.Add(new RollTerm(BuffLabel(b), v, b.CurrentAbK));
        foreach (var (b, v) in applying.Where(x => x.v < 0)) terms.Add(new RollTerm(BuffLabel(b), v, b.CurrentAbK));
        return terms;
    }

    private static string BuffLabel(ActiveBuff b) =>
        b.SourceName + (b.UseAlt && b.AltBonus is not null && b.AltLabel is not null ? $", {b.AltLabel}" : "");

    /// <summary>
    /// The armor that applies to a hit (rules: Armor): highest rating among
    /// those that stop this kind of attack, halved (rounded down) for
    /// armor-piercing attacks.
    /// </summary>
    public (ActiveArmor? Armor, int Rating) ArmorAgainst(bool energy, bool piercing)
    {
        var a = Armors.Where(x => x.Rating > 0 && (energy ? x.Energy : x.StopsPhysical))
                      .OrderByDescending(x => x.Rating).FirstOrDefault();
        if (a is null) return (null, 0);
        return (a, piercing ? a.Rating / 2 : a.Rating);
    }

    /// <summary>
    /// Mobility cost of worn armour (rules: Armor — each point is −3 on the
    /// gross physical skills). The highest current rating among worn items
    /// counts, never the sum; jutsu armour costs nothing. Null when the roll
    /// isn't one of those skills (a stunt-action jutsu counts by its level
    /// skill). Kept apart from buffs, so Buff Stacking doesn't see it.
    /// </summary>
    public RollTerm? ArmourPenalty(AbilityProfile ability)
    {
        var skill = ability.Kind == "skill" ? ability.Name : ability.LevelSkill;
        if (skill is null || !FatedToDie.Models.ItemRules.MobilitySkills.Contains(skill)) return null;
        var worn = Armors.Where(a => a.ItemId is not null && a.Rating > 0)
            .OrderByDescending(a => a.Rating).FirstOrDefault();
        if (worn is null) return null;
        return new RollTerm($"{worn.SourceName} (armour {worn.Rating})", -FatedToDie.Models.ItemRules.MobilityPenaltyPerPoint * worn.Rating);
    }

    public int InitiativeBonusTotal => InitiativeBonuses.Count == 0 ? 0 : InitiativeBonuses.Max(b => b.Bonus);

    public StressTrack Track(StressTrackKind kind) =>
        kind == StressTrackKind.Mental ? MentalStress : PhysicalStress;

    /// <summary>
    /// Applies stress to a track. Returns the box marked, or null when it
    /// overflowed and was queued as pending stress.
    /// </summary>
    public int? TakeStress(StressTrackKind kind, int amount, string? fromEntityId)
    {
        var box = Track(kind).TryAbsorb(amount);
        if (box is null)
            PendingStress.Add(new PendingStress
            {
                Id = Guid.NewGuid().ToString("N"),
                Track = kind,
                Amount = amount,
                FromEntityId = fromEntityId,
            });
        return box;
    }

    /// <summary>Whether this entity declared Full Defense this round.
    /// Cleared at start of next round. Grants AB bonus to all defences.</summary>
    public bool IsFullDefense { get; set; }

    /// <summary>Chakra boost declared at start of this round (0 = none).
    /// Maximum is the AB of the character's highest combat skill.
    /// Costs 5 CP to activate, lasts until end of round.</summary>
    public int ChakraBoostThisRound { get; set; }

    // ---- Actions (reset every round) -------------------------------------
    //
    // Rules (Actions in Combat): each turn you get 1 Standard action (which
    // can be swapped for a third Supplemental) and 2 Supplemental actions.
    // A reflexive action is not a separate pool: it's a Standard or
    // Supplemental spent outside your own turn (e.g. a Reflexive Casting
    // jutsu), drawn from the same pools.
    //
    // Actions are resource pools: ActionsPerTurn is the allowance (GM can
    // change it per entity), ActionsLeft is what remains this round. The
    // Standard→Supplemental swap is automatic — spending a Supplemental with
    // none left takes the Standard instead (StandardSwapped records it).

    public ActionPool ActionsPerTurn { get; set; } = ActionPool.Default();
    public ActionPool ActionsLeft { get; set; } = ActionPool.Default();

    /// <summary>True once this round's Standard was used as a Supplemental.</summary>
    public bool StandardSwapped { get; set; }

    /// <summary>
    /// Spends one action of the given kind. Returns null on success, or a
    /// refusal message. A Supplemental falls back to the Standard when none
    /// are left.
    /// </summary>
    public string? TrySpend(ActionKind kind)
    {
        switch (kind)
        {
            case ActionKind.Standard:
                if (ActionsLeft.Standard <= 0)
                    return StandardSwapped
                        ? $"{Name}'s Standard action was already used as a Supplemental."
                        : $"{Name} has no Standard action left.";
                ActionsLeft.Standard--;
                return null;

            case ActionKind.Supplemental:
                if (ActionsLeft.Supplemental > 0) { ActionsLeft.Supplemental--; return null; }
                if (ActionsLeft.Standard > 0)
                {
                    ActionsLeft.Standard--;
                    StandardSwapped = true;
                    return null;
                }
                return $"{Name} has no Supplemental (or Standard to swap) left.";

        }
        return "Unknown action type.";
    }

    // ---- Movement (reset every round) ------------------------------------
    //
    // Rules (Movement):
    //   Sprint (Standard action): 1 shift + an (Athletics vs TN 0) SDC.
    //   Quick step (Supplemental action): 1 automatic shift, but -3 CM on
    //     later Athletics rolls this round and 1 shift off any Sprint.
    //   Crossing into an adjacent zone costs (1 + Border) shifts; moving
    //   around inside a zone is free.
    //
    // Movement actions generate shifts into a balance; moving spends them.
    // Quick-step penalties stack per quick step: each one is -3 on Sprint
    // rolls made after it and 1 shift off every Sprint this round, so the
    // total doesn't depend on the order they were taken in.

    /// <summary>Quick steps taken this round.</summary>
    public int QuickSteps { get; set; }

    /// <summary>Sprint rolls made this round.</summary>
    public List<SprintRoll> Sprints { get; set; } = new();

    /// <summary>GM adjustment to this round's movement shifts (Sprint
    /// jutsu, rulings, knock-backs…). May be negative.</summary>
    public int MovementAdjustment { get; set; }

    /// <summary>Shifts already used crossing borders this round.</summary>
    public int MovementSpent { get; set; }

    /// <summary>Shifts generated by this round's quick steps and Sprints.</summary>
    public int MovementFromActions =>
        QuickSteps + Sprints.Sum(sp => Math.Max(0, sp.Shifts - QuickSteps));

    /// <summary>Total shifts generated this round.</summary>
    public int MovementShifts => Math.Max(0, MovementFromActions + MovementAdjustment);

    /// <summary>Shifts still available to spend on movement.</summary>
    public int MovementRemaining => Math.Max(0, MovementShifts - MovementSpent);

    /// <summary>Refills action pools and clears movement for a new round.</summary>
    public void ResetForRound()
    {
        ActionsLeft = ActionsPerTurn.Clone();
        StandardSwapped = false;
        QuickSteps = 0;
        Sprints.Clear();
        MovementAdjustment = 0;
        MovementSpent = 0;
    }
}

public enum ActionKind { Standard, Supplemental }

/// <summary>A count of each action type — used for both the per-turn
/// allowance and what's left this round.</summary>
public sealed class ActionPool
{
    /// <summary>Default allowance per the rules: 1 Standard, 2 Supplementals.</summary>
    public const int DefaultStandard = 1, DefaultSupplemental = 2;

    public int Standard { get; set; }
    public int Supplemental { get; set; }

    public static ActionPool Default() => new()
    {
        Standard = DefaultStandard,
        Supplemental = DefaultSupplemental,
    };

    public ActionPool Clone() => new() { Standard = Standard, Supplemental = Supplemental };

    public int Get(ActionKind kind) => kind == ActionKind.Standard ? Standard : Supplemental;

    public void Set(ActionKind kind, int value)
    {
        value = Math.Max(0, value);
        if (kind == ActionKind.Standard) Standard = value;
        else Supplemental = value;
    }
}

public sealed record CombatLogEntry
{
    public int Round { get; init; }
    public required string Text { get; init; }
}

/// <summary>One Sprint roll: Athletics + 4dF (faces -3/0/+3) + modifier,
/// against TN 0, scaled down (÷10, rounded down).</summary>
public sealed record SprintRoll
{
    public required int[] Dice { get; init; }
    public int Athletics { get; init; }
    /// <summary>Circumstance modifier (-3 per quick step taken before the roll).</summary>
    public int Modifier { get; init; }
    public int Total { get; init; }
    /// <summary>Scaled-down result: floor(Total / 10).</summary>
    public int Sdc { get; init; }
    /// <summary>1 + SDC, never below 0 (before quick-step reductions).</summary>
    public int Shifts { get; init; }
}

// ---------------------------------------------------------------------------
// Zone
// ---------------------------------------------------------------------------

/// <summary>
/// An abstract area of variable size on the combat map.
///
/// Borders: the rules define a single Border value between any two adjacent
/// zones. We store four directional borders (N/S/E/W) to support a grid
/// layout on the combat board. A Border of 0 means free movement; positive
/// values represent obstacles (doors, rubble, an enemy holding a chokepoint).
/// Crossing costs (1 + Border) movement shifts.
///
/// Zone aspects: placed by Maneuvers on this specific zone (distinct from
/// scene aspects which are available everywhere).
/// </summary>
public sealed class CombatZone
{
    public required string Id { get; init; }
    public required string Label { get; set; }

    /// <summary>Grid position for the combat board renderer.</summary>
    public required ZonePosition Position { get; set; }

    // ---- Borders ----------------------------------------------------------
    // Value = difficulty of crossing in that direction.
    // 0 = open, positive integer = obstacle (cost = 1 + Border shifts).
    // -1 = impassable (wall, cliff).

    public int BorderNorth { get; set; }
    public int BorderSouth { get; set; }
    public int BorderEast  { get; set; }
    public int BorderWest  { get; set; }

    /// <summary>Zone effects on this zone: every border into or out of it is
    /// at least this (Bleeding River, Wind Wall)… (set by RefreshZoneEffects)</summary>
    public int BorderAtLeast { get; set; }
    /// <summary>…and then this much higher (Flame Wall).</summary>
    public int BorderAdd { get; set; }

    // ---- Kamui border changes (known-stunts.md → Kamui) -------------------
    // Signed adjustment per shared edge, stored on both zones and kept in
    // step by CombatSession.RefreshKamui. Applied after zone effects and
    // clamped at −1: effective = max(−1, base + adjustment). −1 means the two
    // zones are one zone (EdgeCost 0). Walls (BorderX = −1) are never adjusted.
    public int AdjustNorth { get; set; }
    public int AdjustSouth { get; set; }
    public int AdjustEast  { get; set; }
    public int AdjustWest  { get; set; }

    // ---- Contents ---------------------------------------------------------

    /// <summary>EntityIds of characters currently in this zone.</summary>
    public List<string> EntityIds { get; set; } = new();

    /// <summary>Aspects placed on this specific zone by Maneuvers.
    /// Distinct from scene-level aspects (which apply everywhere).</summary>
    public List<CombatAspect> ZoneAspects { get; set; } = new();
}

public sealed record ZonePosition(int X, int Y);

/// <summary>One Kamui "Bend Space" use: +1 (stretch) or −1 (compress) on the
/// edge between two adjacent zones, made by <see cref="CasterId"/>.</summary>
public sealed record KamuiEdge
{
    public required string Id { get; init; }
    public required string CasterId { get; init; }
    public required string ZoneAId { get; init; }
    public required string ZoneBId { get; init; }
    public required int Delta { get; init; }
}

// ---------------------------------------------------------------------------
// Initiative Order
// ---------------------------------------------------------------------------

/// <summary>
/// One entry in the fixed initiative order for the session.
/// Established at the start of combat and does not change between rounds.
/// </summary>
public sealed record InitiativeEntry
{
    public required string EntityId { get; init; }
    public required string Name { get; init; }
    public required int Score { get; init; }

    /// <summary>Tiebreaker: Athletics score (rules p.37).</summary>
    public int AthleticsTiebreak { get; init; }
}

// ---------------------------------------------------------------------------
// Melee Pair
// ---------------------------------------------------------------------------

/// <summary>
/// Records that two entities are currently in melee range with each other.
/// Melee is opt-in and resets at the end of each round unless re-declared
/// (rules: "It is assumed that people will back out of melee range between
/// rolls unless they explicitly engage in melee").
///
/// Mechanical implications:
///   - Either entity can make melee attacks against the other.
///   - AOE -1 ("target + melee") includes both entities as a unit.
///   - An explosive hitting one entity in a pair also hits the other
///     (if they share a zone and are in melee).
/// </summary>
public sealed record MeleePair
{
    public required string EntityIdA { get; init; }
    public required string EntityIdB { get; init; }

    /// <summary>Round on which this melee engagement was declared.
    /// Pairs declared in round N are cleared at the end of round N unless
    /// one of the entities explicitly re-engages.</summary>
    public int DeclaredOnRound { get; init; }
}

// ---------------------------------------------------------------------------
// Combat Session
// ---------------------------------------------------------------------------

/// <summary>
/// The top-level container for a combat encounter. Held entirely in memory
/// by CombatSessionStore. Not persisted to the database.
/// </summary>
public sealed class CombatSession
{
    /// <summary>Maximum number of entities that may occupy one zone.</summary>
    public const int MaxEntitiesPerZone = 16;

    public required string Id { get; init; }
    public required string Name { get; set; }
    public string? Description { get; set; }

    public CombatPhase Phase { get; set; } = CombatPhase.Setup;
    public int Round { get; set; } = 1;

    /// <summary>Index into InitiativeOrder pointing at the entity whose
    /// turn it currently is. -1 during setup / between rounds.</summary>
    public int CurrentInitiativeIndex { get; set; } = -1;

    /// <summary>The ambusher who opens the fight after a successful ambush
    /// (rules: Ambushes). Stays first in InitiativeOrder, and later joiners
    /// never go ahead of it. Null when there was no ambush.</summary>
    public string? AmbushLeadId { get; set; }

    /// <summary>The ambush contest of the last start, for the dialog to show.
    /// Null when the fight started normally.</summary>
    public AmbushOutcome? Ambush { get; set; }

    public DateTimeOffset CreatedAt { get; init; } = DateTimeOffset.UtcNow;

    /// <summary>
    /// When true, this combat represents an actual in-game event — its
    /// results (stress, consequences, chakra, fate points) can be committed
    /// back to the persistent character sheets once combat ends.
    ///
    /// When false (theoretical / sandbox mode), results are never written
    /// back regardless of what is requested. This lets the same tool be
    /// used for planning fights, testing jutsu interactions, and running
    /// genuine game sessions without risk of polluting character state.
    /// </summary>
    public bool IsCanonical { get; set; }

    /// <summary>
    /// True once CommitResults has been called and the persistent character
    /// sheets have been updated. Prevents double-commits. Only meaningful
    /// when IsCanonical = true.
    /// </summary>
    public bool ResultsCommitted { get; set; }

    // ---- Scene-level aspects -----------------------------------------------

    public List<CombatAspect> SceneAspects { get; set; } = new();

    // ---- Zones -------------------------------------------------------------

    public List<CombatZone> Zones { get; set; } = new();

    /// <summary>Kamui border changes in force (known-stunts.md → Kamui).</summary>
    public List<KamuiEdge> KamuiEdges { get; set; } = new();

    // ---- Entities ----------------------------------------------------------

    public Dictionary<string, CombatEntity> Entities { get; set; } = new();

    // ---- Initiative --------------------------------------------------------

    public List<InitiativeEntry> InitiativeOrder { get; set; } = new();

    // ---- Melee pairs -------------------------------------------------------

    public List<MeleePair> MeleePairs { get; set; } = new();

    // ---- Jutsu on the board (G, I) ------------------------------------------

    public List<ActiveZoneEffect> ZoneEffects { get; set; } = new();
    public List<ActiveConstruct> Constructs { get; set; } = new();

    /// <summary>
    /// Re-applies zone effects after anything moves or changes: zone border
    /// boosts, and zone buffs / debuffs on exactly the units inside (they're
    /// lost on leaving and gained on entering).
    /// </summary>
    public void RefreshZoneEffects()
    {
        foreach (var z in Zones) { z.BorderAtLeast = 0; z.BorderAdd = 0; }
        foreach (var e in Entities.Values) e.Buffs.RemoveAll(b => b.ZoneEffectId is not null);
        foreach (var fx in ZoneEffects)
        {
            foreach (var zid in fx.ZoneIds)
            {
                var z = Zones.FirstOrDefault(q => q.Id == zid);
                if (z is null) continue;
                z.BorderAtLeast = Math.Max(z.BorderAtLeast, fx.BorderAtLeast);
                z.BorderAdd = Math.Max(z.BorderAdd, fx.BorderAdd);
                foreach (var eid in z.EntityIds)
                {
                    if (!Entities.TryGetValue(eid, out var e) || e.IsTakenOut) continue;
                    if (fx.SparesCaster && eid == fx.CasterId) continue;
                    foreach (var b in fx.Buffs)
                        e.Buffs.Add(new ActiveBuff
                        {
                            Id = Guid.NewGuid().ToString("N"),
                            SourceName = fx.Name,
                            JutsuId = fx.JutsuId,
                            SourceElements = fx.SourceElements.ToList(),
                            CasterId = fx.CasterId,
                            Skills = b.Skills.ToList(),
                            Element = b.Element,
                            Bonus = b.Bonus,
                            AbK = b.AbK,
                            Effect = fx.Effect,
                            CastOnRound = fx.CastOnRound,
                            ExpiresAfterRound = fx.ExpiresAfterRound,
                            ZoneEffectId = fx.Id,
                        });
                }
            }
        }
        // A raised border may have split zones Kamui had merged
        if (KamuiEdges.Count > 0) DropStaleMelee();
    }

    /// <summary>The barrier a unit is behind against this attacker, if any:
    /// it shields its protected units in its zone from attackers outside it.</summary>
    public ActiveConstruct? BarrierFor(CombatEntity target, CombatEntity attacker)
    {
        var tz = ZoneOf(target.Id);
        if (tz is null) return null;
        return Constructs.FirstOrDefault(c => c.Kind == "barrier" && c.ZoneId == tz.Id
            && c.ProtectedIds.Contains(target.Id) && !c.ProtectedIds.Contains(attacker.Id)
            && c.CasterId != attacker.Id);
    }

    /// <summary>A construct holding this unit in its zone, if any.</summary>
    public ActiveConstruct? TrapFor(string entityId)
        => Constructs.FirstOrDefault(c => c.TrappedIds.Contains(entityId) && ZoneOf(entityId)?.Id == c.ZoneId);

    // ---- Helpers -----------------------------------------------------------

    public CombatZone? ZoneOf(string entityId)
        => Zones.FirstOrDefault(z => z.EntityIds.Contains(entityId));

    public IEnumerable<string> MeleePartners(string entityId)
        => MeleePairs
            .Where(p => p.EntityIdA == entityId || p.EntityIdB == entityId)
            .Select(p => p.EntityIdA == entityId ? p.EntityIdB : p.EntityIdA);

    /// <summary>
    /// Advances CurrentInitiativeIndex past anyone who has been Taken Out
    /// (or removed), marking them as having acted. Stops at the first entity
    /// still able to act, or at the end of the order. A skipped unit's
    /// initiative still comes up, so its ClearsOnOwnTurn aspects go too.
    /// </summary>
    public void SkipUnableToAct()
    {
        while (CurrentInitiativeIndex >= 0 &&
               CurrentInitiativeIndex < InitiativeOrder.Count)
        {
            var eid = InitiativeOrder[CurrentInitiativeIndex].EntityId;
            if (Entities.TryGetValue(eid, out var e) && !e.IsTakenOut) return;
            if (e is not null)
            {
                e.HasActedThisRound = true;
                ClearOwnTurnAspects(e);
            }
            CurrentInitiativeIndex++;
        }
    }

    /// <summary>
    /// Call after anything that may have moved the turn pointer (start,
    /// next turn, round wrap, removing the current unit). Skips units that
    /// can't act, then clears ClearsOnOwnTurn aspects from the unit now on
    /// its turn. Safe to call repeatedly.
    /// </summary>
    public void SettleTurnPointer()
    {
        SkipUnableToAct();
        if (CurrentEntityId is { } id && Entities.TryGetValue(id, out var current))
            ClearOwnTurnAspects(current);
    }

    private void ClearOwnTurnAspects(CombatEntity entity)
    {
        foreach (var aspect in entity.TemporaryAspects.Where(a => a.ClearsOnOwnTurn).ToList())
        {
            entity.TemporaryAspects.Remove(aspect);
            AddLog($"{aspect.Text} fades from {entity.Name}.");
        }
    }

    /// <summary>
    /// Inserts a late-joining entity into the fixed initiative order at the
    /// position its score earns. If it lands before the current actor it has
    /// missed its turn this round, and the current index shifts so the same
    /// entity keeps acting.
    /// </summary>
    public void InsertIntoInitiative(CombatEntity entity)
    {
        var entry = new InitiativeEntry
        {
            EntityId          = entity.Id,
            Name              = entity.Name,
            Score             = entity.InitiativeScore,
            AthleticsTiebreak = entity.AthleticsTiebreak,
        };

        // First position whose entry ranks strictly below the newcomer
        var index = InitiativeOrder.FindIndex(x =>
            x.Score < entry.Score ||
            (x.Score == entry.Score && x.AthleticsTiebreak < entry.AthleticsTiebreak));
        if (index < 0) index = InitiativeOrder.Count;
        // An ambusher who opened the fight stays first; a joiner who would
        // rank above it lands straight after it (rules: Ambushes).
        if (AmbushLeadId is { } lead && InitiativeOrder.Count > 0 && InitiativeOrder[0].EntityId == lead)
            index = Math.Max(index, 1);

        InitiativeOrder.Insert(index, entry);

        if (index <= CurrentInitiativeIndex)
        {
            CurrentInitiativeIndex++;
            entity.HasActedThisRound = true;
        }
    }

    /// <summary>
    /// Removes an entity from the initiative order, keeping the current
    /// actor pointer on the right entry.
    /// </summary>
    public void RemoveFromInitiative(string entityId)
    {
        var index = InitiativeOrder.FindIndex(x => x.EntityId == entityId);
        if (index < 0) return;
        bool wasActing = index == CurrentInitiativeIndex;
        InitiativeOrder.RemoveAt(index);
        if (index < CurrentInitiativeIndex) CurrentInitiativeIndex--;
        // If the removed entity was acting, the next one in line is now at
        // the same index; skip anyone who can't act, and settle the new actor.
        SettleTurnPointer();
        if (wasActing) BeginTurnOf();
    }

    /// <summary>Rolls and outcomes, oldest first (for export later).</summary>
    public List<CombatLogEntry> Log { get; set; } = new();

    public void AddLog(string text) =>
        Log.Add(new CombatLogEntry { Round = Round, Text = text });

    /// <summary>Entity whose turn it is, or null outside an active round.</summary>
    public string? CurrentEntityId =>
        Phase == CombatPhase.Active &&
        CurrentInitiativeIndex >= 0 && CurrentInitiativeIndex < InitiativeOrder.Count
            ? InitiativeOrder[CurrentInitiativeIndex].EntityId
            : null;

    // ---- Movement costs ------------------------------------------------------

    private static readonly (int dx, int dy)[] Steps = { (0, -1), (1, 0), (0, 1), (-1, 0) };

    /// <summary>
    /// The parts of one edge's border. Adjacent is false across a gap or off
    /// the map. Wall is a base −1 side (never changed by Kamui). Raw is the
    /// border after zone effects, before the Kamui adjustment Adj.
    /// </summary>
    public static (bool Adjacent, bool Wall, int Raw, int Adj) EdgeState(CombatZone from, CombatZone to)
    {
        int dx = to.Position.X - from.Position.X;
        int dy = to.Position.Y - from.Position.Y;
        (int a, int b, int adj, bool adjacent) = (dx, dy) switch
        {
            (0, -1) => (from.BorderNorth, to.BorderSouth, from.AdjustNorth, true),
            (1, 0)  => (from.BorderEast,  to.BorderWest,  from.AdjustEast, true),
            (0, 1)  => (from.BorderSouth, to.BorderNorth, from.AdjustSouth, true),
            (-1, 0) => (from.BorderWest,  to.BorderEast,  from.AdjustWest, true),
            _       => (0, 0, 0, false),
        };
        if (!adjacent) return (false, false, 0, 0);
        if (a < 0 || b < 0) return (true, true, -1, 0);
        // Zone effects raise borders into / out of their zones
        int raw = Math.Max(Math.Max(a, b), Math.Max(from.BorderAtLeast, to.BorderAtLeast))
                  + Math.Max(from.BorderAdd, to.BorderAdd);
        return (true, false, raw, adj);
    }

    /// <summary>
    /// Cost to cross from one zone to the next: 1 + effective border, or null
    /// for a wall / not adjacent. Effective border = max(−1, raw + Kamui adj);
    /// −1 means the two zones are one merged zone, so the cost is 0.
    /// </summary>
    public static int? EdgeCost(CombatZone from, CombatZone to)
    {
        var st = EdgeState(from, to);
        if (!st.Adjacent || st.Wall) return null;
        return 1 + Math.Max(-1, st.Raw + st.Adj);
    }

    /// <summary>The effective border of an edge (for display and Kamui limits):
    /// null for a wall or no edge, −1 merged, otherwise the border.</summary>
    public static int? EdgeBorder(CombatZone from, CombatZone to)
        => EdgeCost(from, to) is int c ? c - 1 : null;

    /// <summary>
    /// Cheapest cost of a movement jutsu's route (H1). Ruling: like a Sprint,
    /// each zone crossed costs 1 + Border, but up to <paramref name="ignore"/>
    /// border points are waived in total; walls always stop it. Straight
    /// routes stay on one row or column. Null if there's no way at all; the
    /// caller compares the result with the jutsu's zones.
    /// </summary>
    public int? JutsuMoveCost(CombatZone from, CombatZone to, int maxSteps, int ignore, bool straight)
    {
        if (from.Id == to.Id) return 0;
        var byPos = Zones.ToDictionary(z => (z.Position.X, z.Position.Y));
        if (straight)
        {
            int dx = Math.Sign(to.Position.X - from.Position.X), dy = Math.Sign(to.Position.Y - from.Position.Y);
            if (dx != 0 && dy != 0) return null;
            int steps = 0, borders = 0;
            var cur = from;
            while (cur.Id != to.Id)
            {
                if (!byPos.TryGetValue((cur.Position.X + dx, cur.Position.Y + dy), out var next)) return null;
                if (EdgeCost(cur, next) is not int c) return null;
                // A merged edge (cost 0) is no zone step and no border points
                if (c > 0) steps++;
                borders += Math.Max(0, c - 1); cur = next;
            }
            return steps + Math.Max(0, borders - ignore);
        }
        // Fewest border points to reach each zone in exactly k zone steps.
        // Merged zones (Kamui) are one zone: crossing a merged edge is free,
        // so each level is closed over them before the next step.
        void CloseOverMerges(Dictionary<string, int> level)
        {
            var queue = new Queue<string>(level.Keys);
            while (queue.Count > 0)
            {
                var z = Zones.First(q => q.Id == queue.Peek());
                queue.Dequeue();
                foreach (var (sx, sy) in Steps)
                {
                    if (!byPos.TryGetValue((z.Position.X + sx, z.Position.Y + sy), out var n)) continue;
                    if (EdgeCost(z, n) != 0) continue;
                    int b = level[z.Id];
                    if (!level.TryGetValue(n.Id, out var old) || b < old) { level[n.Id] = b; queue.Enqueue(n.Id); }
                }
            }
        }
        var best = new Dictionary<string, int> { [from.Id] = 0 };
        CloseOverMerges(best);
        if (best.ContainsKey(to.Id)) return 0; // into a zone merged with the start: no step, no border
        int? answer = null;
        for (int k = 1; k <= Math.Max(1, maxSteps); k++)
        {
            var next = new Dictionary<string, int>();
            foreach (var (zid, b) in best)
            {
                var z = Zones.First(q => q.Id == zid);
                foreach (var (sx, sy) in Steps)
                {
                    if (!byPos.TryGetValue((z.Position.X + sx, z.Position.Y + sy), out var n)) continue;
                    if (EdgeCost(z, n) is not int c || c == 0) continue;
                    int nb = b + c - 1;
                    if (!next.TryGetValue(n.Id, out var old) || nb < old) next[n.Id] = nb;
                }
            }
            CloseOverMerges(next);
            best = next;
            if (best.TryGetValue(to.Id, out var bb))
            {
                int cost = k + Math.Max(0, bb - ignore);
                if (answer is null || cost < answer) answer = cost;
            }
        }
        return answer;
    }

    /// <summary>
    /// Cheapest total border cost of moving between two zones, stepping
    /// north/south/east/west only. Null if there is no route.
    /// </summary>
    public int? CheapestMoveCost(CombatZone from, CombatZone to)
    {
        if (from.Id == to.Id) return 0;
        var byPos = Zones.ToDictionary(z => (z.Position.X, z.Position.Y));
        var dist  = new Dictionary<string, int> { [from.Id] = 0 };
        var done  = new HashSet<string>();
        var queue = new PriorityQueue<CombatZone, int>();
        queue.Enqueue(from, 0);

        while (queue.TryDequeue(out var z, out var d))
        {
            if (!done.Add(z.Id)) continue;
            if (z.Id == to.Id) return d;
            foreach (var (dx, dy) in Steps)
            {
                if (!byPos.TryGetValue((z.Position.X + dx, z.Position.Y + dy), out var n)) continue;
                if (done.Contains(n.Id)) continue;
                var cost = EdgeCost(z, n);
                if (cost is null) continue;
                var nd = d + cost.Value;
                if (dist.TryGetValue(n.Id, out var old) && old <= nd) continue;
                dist[n.Id] = nd;
                queue.Enqueue(n, nd);
            }
        }
        return null;
    }

    /// <summary>
    /// Line of effect for "Clear Path to Target" / "Clear+Straight Path"
    /// (rules: Advantages &amp; Disadvantages). <paramref name="all"/> = false:
    /// a clear path may curve and zigzag, so any route that crosses no wall
    /// will do. true (straight path — ruling): none of the shortest routes
    /// (Manhattan steps towards the target) may cross a wall, i.e. no wall
    /// anywhere between the two zones.
    /// </summary>
    public bool PathClear(CombatZone from, CombatZone to, bool all)
    {
        if (from.Id == to.Id) return true;
        if (!all) return CheapestMoveCost(from, to) is not null;
        var byPos = Zones.ToDictionary(z => (z.Position.X, z.Position.Y));
        int sx = Math.Sign(to.Position.X - from.Position.X), sy = Math.Sign(to.Position.Y - from.Position.Y);
        int nx = Math.Abs(to.Position.X - from.Position.X), ny = Math.Abs(to.Position.Y - from.Position.Y);
        // Count monotone routes: total, and those that cross no wall
        var total = new double[nx + 1, ny + 1];
        var free  = new double[nx + 1, ny + 1];
        total[0, 0] = free[0, 0] = 1;
        for (int i = 0; i <= nx; i++)
        for (int j = 0; j <= ny; j++)
        {
            if (i == 0 && j == 0) continue;
            if (!byPos.TryGetValue((from.Position.X + i * sx, from.Position.Y + j * sy), out var here)) continue;
            void From(int pi, int pj)
            {
                if (pi < 0 || pj < 0) return;
                if (!byPos.TryGetValue((from.Position.X + pi * sx, from.Position.Y + pj * sy), out var prev)) return;
                total[i, j] += total[pi, pj];
                if (EdgeCost(prev, here) is not null) free[i, j] += free[pi, pj];
            }
            From(i - 1, j);
            From(i, j - 1);
        }
        return all ? free[nx, ny] > 0 && free[nx, ny] >= total[nx, ny] : free[nx, ny] > 0;
    }

    /// <summary>The zone directly next to <paramref name="zone"/> in a
    /// direction (N/E/S/W), or null at the map edge.</summary>
    public CombatZone? Neighbour(CombatZone zone, char dir)
    {
        var (dx, dy) = dir switch
        {
            'N' => (0, -1), 'E' => (1, 0), 'S' => (0, 1), 'W' => (-1, 0),
            _ => (0, 0),
        };
        if (dx == 0 && dy == 0) return null;
        return Zones.FirstOrDefault(z =>
            z.Position.X == zone.Position.X + dx && z.Position.Y == zone.Position.Y + dy);
    }

    /// <summary>Zones that a merged edge (cost 0, Kamui) joins to <paramref name="zone"/>.</summary>
    public IEnumerable<CombatZone> MergedNeighbours(CombatZone zone)
    {
        foreach (var (dx, dy) in Steps)
        {
            var n = Zones.FirstOrDefault(q => q.Position.X == zone.Position.X + dx && q.Position.Y == zone.Position.Y + dy);
            if (n is not null && EdgeCost(zone, n) == 0) yield return n;
        }
    }

    /// <summary>True when any two adjacent zones are merged (Kamui).</summary>
    public bool HasMerges => Zones.Any(z => MergedNeighbours(z).Any());

    /// <summary>The merged group <paramref name="zone"/> belongs to (itself
    /// when nothing is merged to it), breadth first.</summary>
    public List<CombatZone> MergeGroup(CombatZone zone)
    {
        var group = new List<CombatZone> { zone };
        var seen = new HashSet<string> { zone.Id };
        for (int i = 0; i < group.Count; i++)
            foreach (var n in MergedNeighbours(group[i]))
                if (seen.Add(n.Id)) group.Add(n);
        return group;
    }

    /// <summary>
    /// Distance between two zones for range, same-zone and melee checks.
    /// With no merges it is exactly <see cref="CombatProfiles.ZoneDistance"/>
    /// (Manhattan, gaps ignored as before). With merges, a merged group is one
    /// zone, so it shortens every line that passes through it as well as those
    /// that start or end in it: the shortest way over the groups, counting
    /// the Manhattan distance from one group to the next.
    /// </summary>
    public int Distance(CombatZone a, CombatZone b)
    {
        if (a.Id == b.Id) return 0;
        if (!HasMerges) return CombatProfiles.ZoneDistance(a, b);
        // The groups on the way: the start's, the target's, and every merged one
        var groups = new List<List<CombatZone>> { MergeGroup(a) };
        if (groups[0].Any(z => z.Id == b.Id)) return 0;
        groups.Add(MergeGroup(b));
        foreach (var z in Zones)
            if (!groups.Any(g => g.Any(x => x.Id == z.Id)) && MergeGroup(z) is { Count: > 1 } merged)
                groups.Add(merged);

        // Dijkstra from the first group to the second
        var dist = Enumerable.Repeat(int.MaxValue, groups.Count).ToArray();
        dist[0] = 0;
        var open = Enumerable.Range(0, groups.Count).ToList();
        while (true)
        {
            int cur = open.MinBy(i => dist[i]);
            if (cur == 1) return dist[1];
            open.Remove(cur);
            foreach (int i in open)
                dist[i] = Math.Min(dist[i], dist[cur] + groups[cur]
                    .Min(x => groups[i].Min(y => CombatProfiles.ZoneDistance(x, y))));
        }
    }

    /// <summary>Rewrites every zone's Kamui adjustments from the edge list,
    /// so both sides of an edge always agree.</summary>
    public void RefreshKamui()
    {
        foreach (var z in Zones) { z.AdjustNorth = z.AdjustSouth = z.AdjustEast = z.AdjustWest = 0; }
        foreach (var e in KamuiEdges)
        {
            if (Zones.FirstOrDefault(z => z.Id == e.ZoneAId) is not { } a) continue;
            if (Zones.FirstOrDefault(z => z.Id == e.ZoneBId) is not { } b) continue;
            int dx = b.Position.X - a.Position.X, dy = b.Position.Y - a.Position.Y;
            switch (dx, dy)
            {
                case (0, -1): a.AdjustNorth += e.Delta; b.AdjustSouth += e.Delta; break;
                case (1, 0):  a.AdjustEast  += e.Delta; b.AdjustWest  += e.Delta; break;
                case (0, 1):  a.AdjustSouth += e.Delta; b.AdjustNorth += e.Delta; break;
                case (-1, 0): a.AdjustWest  += e.Delta; b.AdjustEast  += e.Delta; break;
            }
        }
    }

    /// <summary>Ends melee pairs whose units are no longer in one zone or
    /// one merged group (after a border rises again).</summary>
    public void DropStaleMelee()
    {
        MeleePairs.RemoveAll(p =>
        {
            var a = ZoneOf(p.EntityIdA);
            var b = ZoneOf(p.EntityIdB);
            return a is null || b is null || Distance(a, b) != 0;
        });
    }

    /// <summary>Called when a unit's turn starts: its open Kamui closes (its
    /// border changes stay until cancelled) and its off balance ends.</summary>
    public void BeginTurnOf()
    {
        if (CurrentEntityId is not { } id || !Entities.TryGetValue(id, out var e)) return;
        e.KamuiUses = 0;
        // Off balance from Substitution lasts until its user's next turn starts
        foreach (var unit in Entities.Values) unit.Buffs.RemoveAll(b => b.UntilCasterTurn && b.CasterId == id);
    }

    public bool AreInMelee(string entityIdA, string entityIdB)
        => MeleePairs.Any(p =>
            (p.EntityIdA == entityIdA && p.EntityIdB == entityIdB) ||
            (p.EntityIdA == entityIdB && p.EntityIdB == entityIdA));

    public void EndRound()
    {
        // Jutsu effects last through the round they expire on
        foreach (var entity in Entities.Values)
        {
            entity.Buffs.RemoveAll(b => b.ExpiresAfterRound is int last && last <= Round);
            entity.Armors.RemoveAll(a => a.ExpiresAfterRound is int last && last <= Round);
            entity.TemporaryAspects.RemoveAll(a => a.ExpiresAfterRound is int last && last <= Round);
            // Power-up aspects that refill every round (B1): the unit wearing
            // it. Not a.Tags.Keys — a holder at 0 tags is no longer in there.
            foreach (var a in entity.TemporaryAspects)
                if (a.RefreshTags is int n) a.Tags[entity.Id] = n;
            // Buffs linked to armor that broke go with it
            entity.Buffs.RemoveAll(b => b.LinkedArmorId is { } id && entity.Armors.All(x => x.Id != id));
        }

        // Zone effects and constructs end with their duration
        foreach (var fx in ZoneEffects.Where(f => f.ExpiresAfterRound is int last && last <= Round).ToList())
        {
            ZoneEffects.Remove(fx);
            foreach (var z in Zones) z.ZoneAspects.RemoveAll(a => fx.AspectIds.Contains(a.Id));
            AddLog($"{fx.Name} fades from {fx.ZoneLabel}.");
        }
        foreach (var c in Constructs.Where(c => c.ExpiresAfterRound is int last && last <= Round).ToList())
        {
            Constructs.Remove(c);
            AddLog($"{c.Name} dissolves.");
        }
        foreach (var z in Zones)
        {
            z.ZoneAspects.RemoveAll(a => a.ExpiresAfterRound is int last && last <= Round);
            foreach (var a in z.ZoneAspects)
                if (a.RefreshTags is int n && a.SourceCasterId is { } casterId) a.Tags[casterId] = n;
        }

        SceneAspects.RemoveAll(a => a.IsFragile);
        foreach (var zone in Zones)
            zone.ZoneAspects.RemoveAll(a => a.IsFragile);
        foreach (var entity in Entities.Values)
            entity.TemporaryAspects.RemoveAll(a => a.IsFragile);

        foreach (var entity in Entities.Values)
        {
            entity.HasActedThisRound = false;
            entity.IsFullDefense = false;
            entity.ChakraBoostThisRound = 0;
            entity.ResetForRound();
        }

        MeleePairs.Clear();
        RefreshZoneEffects();
        Round++;
        CurrentInitiativeIndex = 0;
    }
}

// ---------------------------------------------------------------------------
// Jutsu on the board: zone effects (G) and constructs (I)
// ---------------------------------------------------------------------------

/// <summary>A cast zone effect (JutsuEffects.cs → ZoneEffectDef).</summary>
public sealed class ActiveZoneEffect
{
    public required string Id { get; init; }
    public required string Name { get; init; }
    public int? JutsuId { get; init; }
    public List<string> SourceElements { get; init; } = new();
    public required string CasterId { get; init; }
    public List<string> ZoneIds { get; init; } = new();
    /// <summary>"B3, B4" — for the log.</summary>
    public string ZoneLabel { get; init; } = "";
    /// <summary>Aspects it put on its zones (removed with it).</summary>
    public List<string> AspectIds { get; init; } = new();
    public int BorderAtLeast { get; init; }
    public int BorderAdd { get; init; }
    public List<ZoneBuff> Buffs { get; init; } = new();
    public bool SparesCaster { get; init; }
    public int HazardStress { get; init; }
    /// <summary>Total the hazard attacks with (level + bonus); null = none.</summary>
    public int? HazardAttack { get; init; }
    public string? HazardDefence { get; init; }
    public int Effect { get; init; }
    public int CastOnRound { get; init; }
    public int? ExpiresAfterRound { get; init; }
}

/// <summary>A worked-out buff of a zone effect.</summary>
public sealed record ZoneBuff(List<string> Skills, string? Element, int Bonus, double? AbK = null);

/// <summary>
/// A lasting construct (rules: Durability; Attacking Objects). Its stress
/// track has Durability boxes; attacks must beat TN 10 × Durability to
/// damage it. A barrier shields its protected units (in its zone) from
/// attackers outside; trapped units can't leave its zone while it stands.
/// A "persistent" construct marks the jutsu as up: using it again is free.
/// </summary>
public sealed class ActiveConstruct
{
    public required string Id { get; init; }
    public required string Name { get; init; }
    public int? JutsuId { get; init; }
    /// <summary>The unit that raised it; null for a scene object the GM placed.</summary>
    public string? CasterId { get; init; }
    public required string ZoneId { get; init; }
    /// <summary>"barrier", "persistent" (jutsu) or "object" (rules: Attacking
    /// Objects — no caster, never expires, shields and traps nobody).</summary>
    public string Kind { get; init; } = "barrier";
    public int Durability { get; init; }
    /// <summary>Attacks on a barrier roll against 10 × Durability; an object
    /// rolls against its Durability itself.</summary>
    public int Tn => Kind == "object" ? Durability : 10 * Durability;
    public bool[] Boxes { get; init; } = Array.Empty<bool>();
    public List<string> ProtectedIds { get; init; } = new();
    public List<string> TrappedIds { get; init; } = new();
    public int? ExpiresAfterRound { get; init; }

    /// <summary>
    /// Marks stress the "high lethality" way (box for that stress or the next
    /// empty one to the right, plus every empty box to its left). Returns the
    /// box marked (1-based), or null if it breaks.
    /// </summary>
    public int? TakeStress(int amount)
    {
        if (amount <= 0) return 0;
        for (int i = Math.Max(0, amount - 1); i < Boxes.Length; i++)
        {
            if (Boxes[i]) continue;
            for (int j = 0; j <= i; j++) Boxes[j] = true;
            return i + 1;
        }
        return null;
    }
}

// ---------------------------------------------------------------------------
// Session Store
// ---------------------------------------------------------------------------

/// <summary>
/// Singleton in-memory store for active combat sessions.
/// Registered as a singleton in Program.cs so all requests share the same
/// instance. Thread-safe via ConcurrentDictionary.
/// </summary>
public sealed class CombatSessionStore
{
    private readonly ConcurrentDictionary<string, CombatSession> _sessions = new();

    public CombatSession Create(string name, string? description = null)
    {
        var session = new CombatSession
        {
            Id = Guid.NewGuid().ToString("N"),
            Name = name,
            Description = description,
        };
        _sessions[session.Id] = session;
        return session;
    }

    public CombatSession? Get(string id)
        => _sessions.TryGetValue(id, out var s) ? s : null;

    public IReadOnlyCollection<CombatSession> GetAll()
        => _sessions.Values.ToList();

    public bool Delete(string id)
        => _sessions.TryRemove(id, out _);
}
