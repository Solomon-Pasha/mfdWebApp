// ---------------------------------------------------------------------------
// CombatController.Abilities.cs
// A unit's skills and jutsu with their combat profiles: tags, ranges, weapons
// carried and stunt bonuses. The skills panel lists them, and every attack,
// defence and cast looks its ability up here.
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using System.Text.Json;
using FatedToDie.Combat;
using FatedToDie.Data;
using ItemRules = FatedToDie.Models.ItemRules;
using StuntEffect = FatedToDie.Models.StuntEffect;
using StuntBonusCalc = FatedToDie.Models.StuntBonusCalc;
using BonusSubject = FatedToDie.Models.BonusSubject;
using StuntSheetFacts = FatedToDie.Models.StuntSheetFacts;
using StuntRules = FatedToDie.Models.StuntRules;
using CombinationPart = FatedToDie.Models.CombinationPart;

namespace FatedToDie.Controllers;

public sealed partial class CombatController
{
    /// <summary>
    /// GET /api/combat/{id}/entities/{entityId}/abilities
    /// The entity's skills (rank &gt; 0) and known jutsu from its character
    /// sheet, each with its combat profile (range, attack kinds, defences,
    /// weapon — see CombatProfiles.cs). The client shows the ones with
    /// <c>profile.combat</c> and groups them by role tag.
    /// </summary>
    [HttpGet("{id}/entities/{entityId}/abilities")]
    public async Task<IActionResult> GetAbilities(string id, string entityId, CancellationToken ct)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var e, out missing)) return missing;

        var set = await LoadAbilities(e, ct);
        return Ok(new { entityId, characterId = e.CharacterId, skills = set.Skills, jutsu = set.Jutsu });
    }

    private sealed record AbilitySet(List<AbilitySkill> Skills, List<AbilityJutsu> Jutsu)
    {
        public AbilityProfile? Find(AbilityRef r) =>
            r.Kind == "jutsu"
                ? Jutsu.FirstOrDefault(j => j.JutsuId == r.JutsuId)?.Profile
                : Skills.FirstOrDefault(sk => string.Equals(sk.Name, r.Name, StringComparison.OrdinalIgnoreCase))?.Profile;
    }

    /// <summary>Reads an entity's skills and jutsu from its sheet and builds
    /// their combat profiles.</summary>
    private async Task<AbilitySet> LoadAbilities(CombatEntity e, CancellationToken ct)
    {
        var skillRows = await _db.CharacterSkills
            .AsNoTracking()
            .Where(cs => cs.CharacterId == e.CharacterId && cs.Rank > 0)
            .Include(cs => cs.Skill)
            .ToListAsync(ct);

        var jutsuRows = await _db.CharacterJutsu
            .AsNoTracking()
            .Where(cj => cj.CharacterId == e.CharacterId)
            .Include(cj => cj.Jutsu)
            .ToListAsync(ct);

        // For sheets whose Effect range uses another skill's AB, stunt
        // bonuses and stunt-action jutsu levels
        int RankOf(string name) =>
            skillRows.FirstOrDefault(cs => string.Equals(cs.Skill.Name, name, StringComparison.OrdinalIgnoreCase))?.Rank ?? 0;

        var data = await _db.Characters.AsNoTracking().Where(c => c.Id == e.CharacterId)
            .Select(c => c.DataJson).FirstOrDefaultAsync(ct);
        var (stunts, combos) = await ActiveStunts(data, RankOf, jutsuRows, ct);
        e.OwnedCombinations = combos;
        var itemIds = ItemRules.SheetItemIds(data);
        var carried = itemIds.Count == 0 ? new List<ItemEntity>()
            : await _db.Items.AsNoTracking().Where(i => itemIds.Contains(i.Id)).ToListAsync(ct);

        var skills = skillRows
            .OrderByDescending(cs => cs.Rank).ThenBy(cs => cs.Skill.Name)
            .Select(cs =>
            {
                var tags = CombatProfiles.ParseStrings(cs.Skill.TagsJson);
                var bonus = StuntBonusCalc.For(BonusSubject.Skill(cs.Skill.Name, cs.Rank, cs.Skill.Category, tags), stunts, RankOf);
                var profile = CombatProfiles.ForSkill(cs.Skill.Name, cs.Rank, tags).WithWeapons(carried) with
                {
                    StuntBonus = Amounts.Sum(bonus.Select(b => b.Value)),
                    StuntLabel = bonus.Count == 0 ? null : string.Join(", ", bonus.Select(b => b.Stunt).Distinct()),
                };
                return new AbilitySkill
                {
                    Name           = cs.Skill.Name,
                    Rank           = cs.Rank,
                    Specialization = cs.Specialization,
                    Category       = cs.Skill.Category,
                    Tags           = tags,
                    Profile        = profile,
                };
            })
            .ToList();

        var jutsu = jutsuRows
            .OrderBy(cj => cj.Jutsu.Name)
            .Select(cj =>
            {
                // Stunt actions (src:StuntAction) roll at their skill's rank
                int level = CombatProfiles.LevelSkillOf(cj.Jutsu) is { } ls ? RankOf(ls) : cj.Level;
                var jtags = CombatProfiles.ParseStrings(cj.Jutsu.TagsJson);
                // Stunt bonuses aimed at jutsu (tag:elem:Fire, tag:role:Combat…)
                var jbonus = StuntBonusCalc.For(BonusSubject.Jutsu(cj.Jutsu.Name, level, cj.Jutsu.Element.ToString(), jtags), stunts, RankOf);
                var profile = CombatProfiles.ForJutsu(cj.Jutsu, level, RankOf) with
                {
                    StuntBonus = Amounts.Sum(jbonus.Select(b => b.Value)),
                    StuntLabel = jbonus.Count == 0 ? null : string.Join(", ", jbonus.Select(b => b.Stunt).Distinct()),
                    LevelSkill = CombatProfiles.LevelSkillOf(cj.Jutsu),
                };
                return new AbilityJutsu
                {
                    JutsuId       = cj.JutsuId,
                    Name          = cj.Jutsu.Name,
                    Type          = cj.Jutsu.Type,
                    Element       = cj.Jutsu.Element,
                    Level         = level,
                    Tags          = jtags,
                    ChakraCost    = profile.CpPerEffect.Length > 0 ? profile.CpAt(profile.MinEffect) : null,
                    HasSkillBonus = cj.Jutsu.FeaturesJson?.Contains("Skill Bonus", StringComparison.OrdinalIgnoreCase) ?? false,
                    Description   = cj.Jutsu.Description,
                    Profile       = profile,
                };
            })
            .ToList();

        return new AbilitySet(skills, jutsu);
    }

    /// <summary>
    /// The character's stunts (from the sheet's DataJson) whose checkable
    /// requirements are met, with their parsed effects — the source of
    /// passive stunt bonuses (rules: Stunts; formula in Models/Stunts.cs).
    /// </summary>
    private async Task<(List<(string Name, StuntEffect Effect)> Bonuses, List<List<ComboPart>> Combos)> ActiveStunts(
        string? data, Func<string, int> rankOf, List<CharacterJutsuEntity> jutsuRows, CancellationToken ct)
    {
        var ids = SheetStuntIds(data);
        if (ids.Count == 0) return (new(), new());
        var rows = await _db.Stunts.AsNoTracking().Where(st => ids.Contains(st.Id)).ToListAsync(ct);
        var facts = new StuntSheetFacts
        {
            RankOf = rankOf,
            Jutsu = jutsuRows.Select(cj => (cj.JutsuId, cj.Jutsu.Element.ToString(), cj.Level)).ToList(),
            StuntIds = ids.ToHashSet(),
        };
        var bonuses = rows
            .Where(st => StuntBonusCalc.RequirementsMet(StuntRules.ParsePrerequisites(st.PrerequisitesJson), facts))
            .Select(st => (st.Name, StuntRules.ParseEffect(st.EffectJson)))
            .Where(x => x.Item2.Bonuses is { Count: > 0 })
            .ToList();

        // Owned combination stunts (Buff Stacking): a combination on the sheet
        // works even when its requirements aren't met (the app only warns).
        var parts = rows.Select(st => StuntRules.ParseEffect(st.EffectJson).Combines)
            .Where(c => c is { Count: 2 or 3 }).Select(c => c!).ToList();
        var jutsuIds = parts.SelectMany(c => c).Where(p => p.Kind == "jutsu" && p.JutsuId is int)
            .Select(p => p.JutsuId!.Value).Distinct().ToList();
        var elementOf = jutsuIds.Count == 0 ? new Dictionary<int, string>()
            : (await _db.Jutsu.AsNoTracking().Where(j => jutsuIds.Contains(j.Id))
                .Select(j => new { j.Id, j.Element }).ToListAsync(ct))
                .ToDictionary(j => j.Id, j => j.Element.ToString());
        var combos = parts.Select(c => c.Select(p => ComboPartOf(p, elementOf)).ToList()).ToList();
        return (bonuses, combos);
    }

    /// <summary>A combination part as Buff Stacking matches it: a jutsu part
    /// carries its jutsu's element (none → null, so it matches only itself).</summary>
    private static ComboPart ComboPartOf(CombinationPart p, Dictionary<int, string> elementOf)
    {
        if (p.Kind == "element") return new ComboPart(p.Kind, null, p.Element, p.Label);
        if (p.Kind == "jutsu")
        {
            string? element = p.JutsuId is int id && elementOf.TryGetValue(id, out var e) && e != "None" ? e : null;
            return new ComboPart(p.Kind, p.JutsuId, element, p.Label);
        }
        return new ComboPart(p.Kind, null, null, p.Label);
    }

    /// <summary>Stunt ids on a sheet (DataJson "Stunts": [{ "StuntId": n }]).</summary>
    private static List<int> SheetStuntIds(string? dataJson)
    {
        if (string.IsNullOrWhiteSpace(dataJson)) return new();
        try
        {
            using var doc = JsonDocument.Parse(dataJson);
            foreach (var p in doc.RootElement.EnumerateObject())
                if (string.Equals(p.Name, "Stunts", StringComparison.OrdinalIgnoreCase) && p.Value.ValueKind == JsonValueKind.Array)
                    return p.Value.EnumerateArray()
                        .Select(x => x.EnumerateObject().FirstOrDefault(q => string.Equals(q.Name, "StuntId", StringComparison.OrdinalIgnoreCase)))
                        .Where(q => q.Value.ValueKind == JsonValueKind.Number)
                        .Select(q => q.Value.GetInt32()).ToList();
        }
        catch (JsonException) { }
        return new();
    }
}
