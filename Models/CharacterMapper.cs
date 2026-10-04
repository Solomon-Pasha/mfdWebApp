// ---------------------------------------------------------------------------
// CharacterMapper.cs
// Converts between FatedToDie.Models.Character (the rich domain object the
// combat engine works with) and the storage layer (CharacterEntity +
// CharacterSkillEntity rows).
//
// The key change from the previous version: Skills are no longer serialized
// into DataJson. ToModel() now reconstructs the skill dictionary from the
// CharacterSkillEntity collection (which must be loaded via .Include() before
// calling ToModel — see CharactersController for the query). ToEntity() now
// produces a (CharacterEntity, IEnumerable<CharacterSkillEntity>) pair rather
// than a single entity, since the controller needs both to save correctly.
// ---------------------------------------------------------------------------

using System.Text.Json;
using FatedToDie.Models;

namespace FatedToDie.Data;

public static class CharacterMapper
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = false,
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull,
    };

    /// <summary>
    /// Reconstructs a full Character from its storage parts. The
    /// entity's CharacterSkills collection MUST already be loaded
    /// (via .Include(c => c.CharacterSkills).ThenInclude(cs => cs.Skill))
    /// before calling this — if it isn't, skills will silently come back
    /// as an empty dictionary.
    /// </summary>
    public static Character ToModel(
        CharacterEntity entity,
        IEnumerable<CharacterSkillEntity>? characterSkills = null)
    {
        var character = JsonSerializer.Deserialize<Character>(entity.DataJson, JsonOptions)
            ?? throw new InvalidOperationException(
                $"Character {entity.Id} has unreadable or null DataJson in storage.");

        // Rebuild the skill dictionary from the join table rows.
        // Skills absent from the join table default to rank 0 (sparse table
        // design — absence means rank 0, not "unknown").
        var skillRows = characterSkills ?? entity.CharacterSkills;
        character.Skills = skillRows.ToDictionary(
            cs => cs.Skill.Name,
            cs => new SkillEntry
            {
                Skill = cs.Skill.Name,
                Rank = cs.Rank,
                Specialization = cs.Specialization,
            });

        return character;
    }

    /// <summary>
    /// Produces the CharacterEntity (for the Characters table) from a
    /// domain Character. Skills are intentionally excluded from DataJson
    /// here — they're persisted separately as CharacterSkillEntity rows.
    /// Call BuildSkillRows() to get those.
    /// </summary>
    public static CharacterEntity ToEntity(Character character)
    {
        // Strip skills from the object before serializing so they don't
        // end up duplicated in both DataJson and the join table.
        var skillsBackup = character.Skills;
        character.Skills = new Dictionary<string, SkillEntry>();

        var json = JsonSerializer.Serialize(character, JsonOptions);

        character.Skills = skillsBackup; // restore so the caller's object isn't mutated

        return new CharacterEntity
        {
            Id = character.Id,
            OwnerId = character.OwnerId,
            Name = character.Name,
            IsNpc = character.IsNpc,
            DataJson = json,
            CreatedAt = character.CreatedAt,
            UpdatedAt = character.UpdatedAt,
        };
    }

    /// <summary>
    /// Builds the CharacterSkillEntity rows for a character's purchased
    /// skills. Only skills with rank > 0 produce a row (sparse table).
    /// The caller is responsible for resolving SkillEntity.Id from the
    /// skill name — see CharactersController.ResolveSkillIds().
    /// </summary>
    public static IEnumerable<CharacterSkillEntity> BuildSkillRows(
        string characterId,
        Dictionary<string, SkillEntry> skills,
        Dictionary<string, int> skillNameToId)
    {
        foreach (var (skillName, entry) in skills)
        {
            if (entry.Rank <= 0) continue;
            if (!skillNameToId.TryGetValue(skillName, out var skillId)) continue;

            yield return new CharacterSkillEntity
            {
                CharacterId = characterId,
                SkillId = skillId,
                Rank = entry.Rank,
                Specialization = entry.Specialization,
            };
        }
    }
}
