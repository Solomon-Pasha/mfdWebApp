// ---------------------------------------------------------------------------
// CombatController.ZoneEffects.cs
// Jutsu effects that sit on the board (features.effects → zone, construct):
// zone aspects, borders and hazards, and constructs such as barriers
// (rules: Attacking Objects; Durability).
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using FatedToDie.Combat;

namespace FatedToDie.Controllers;

public sealed partial class CombatController
{
    // ── Zone effects ──────────────────────────────────────────────────────────────

    /// <summary>Puts a zone effect on the board (recasting replaces the
    /// caster's earlier one of the same jutsu). Returns a log note.</summary>
    private static string CastZoneEffect(CombatSession s, CombatEntity caster, AbilityProfile ability,
        ZoneEffectDef zd, int effect, List<CombatZone> zones, int? lastRound)
    {
        int level = ability.Rank;
        foreach (var old in s.ZoneEffects.Where(f => f.CasterId == caster.Id && f.JutsuId == ability.JutsuId).ToList())
        {
            s.ZoneEffects.Remove(old);
            foreach (var z in s.Zones) z.ZoneAspects.RemoveAll(a => old.AspectIds.Contains(a.Id));
        }
        var parts = new List<string>();
        var aspectIds = new List<string>();
        if (!string.IsNullOrWhiteSpace(zd.Aspect))
        {
            int tags = Math.Max(0, zd.Tags.Eval(effect, level));
            foreach (var z in zones)
            {
                var a = new CombatAspect
                {
                    Id = Guid.NewGuid().ToString("N"),
                    Text = zd.Aspect.Trim(),
                    Tags = new Dictionary<string, int> { [caster.Id] = tags },
                    CreatedByCharacterId = caster.CharacterId,
                    CreatedOnRound = s.Round,
                    RefreshTags = zd.Refresh == "round" ? tags : null,
                    ExpiresAfterRound = lastRound,
                    SourceJutsuId = ability.JutsuId,
                    SourceCasterId = caster.Id,
                    MultiTaggable = ability.Adv?.MultiTag ?? 1,
                };
                z.ZoneAspects.Add(a);
                aspectIds.Add(a.Id);
            }
            parts.Add($"“{zd.Aspect.Trim()}” ({tags} tag{(tags == 1 ? "" : "s")}{(zd.Refresh == "round" ? " a round" : "")} for {caster.Name})");
        }
        int border = 0;
        if (zd.Border is { } bf)
        {
            border = Math.Max(0, bf.Eval(effect, level));
            if (zd.BorderCap is int cap) border = Math.Min(border, cap);
            if (border > 0) parts.Add(zd.BorderMode == "add" ? $"borders +{border}" : $"borders at least {border}");
        }
        var buffs = zd.Buffs.Where(b => b.Element is not null || b.Skills.Count > 0).Select(b =>
        {
            int v = Math.Abs(b.Formula.Eval(effect, level));
            return new ZoneBuff(b.Skills.ToList(), b.Element, b.Negative ? -v : v, b.Formula.AbK(b.Negative));
        }).ToList();
        foreach (var b in buffs)
            parts.Add($"{b.Bonus:+0;-0} to {(b.Element is not null ? $"{b.Element} rolls" : SkillMatch.Describe(b.Skills))} inside");
        int hazard = zd.HazardStress is { } hs ? Math.Max(0, hs.Eval(effect, level)) : 0;
        int? hazardAtk = zd.HazardAttack is { } ha ? level + ha.Eval(effect, level) : null;
        if (hazard > 0) parts.Add($"{hazard} stress a round to everyone inside");
        if (hazardAtk is int hat) parts.Add($"attacks everyone inside each round at {hat}{(zd.HazardDefence is { } hd ? $" (vs {hd})" : "")}");

        var label = string.Join(", ", zones.Select(z => z.Label));
        s.ZoneEffects.Add(new ActiveZoneEffect
        {
            Id = Guid.NewGuid().ToString("N"),
            Name = ability.Name,
            JutsuId = ability.JutsuId,
            SourceElements = ability.Elements.ToList(),
            CasterId = caster.Id,
            ZoneIds = zones.Select(z => z.Id).ToList(),
            ZoneLabel = label,
            AspectIds = aspectIds,
            BorderAtLeast = zd.BorderMode == "add" ? 0 : border,
            BorderAdd = zd.BorderMode == "add" ? border : 0,
            Buffs = buffs,
            SparesCaster = zd.SparesCaster,
            HazardStress = hazard,
            HazardAttack = hazardAtk,
            HazardDefence = zd.HazardDefence,
            Effect = effect,
            CastOnRound = s.Round,
            ExpiresAfterRound = lastRound,
        });
        return $"{label}: {(parts.Count > 0 ? string.Join(", ", parts) : "zone effect")}";
    }

    /// <summary>Picks the zones of a zone block (rules: AOE "Select (Effect)
    /// contiguous Zones"): at most <paramref name="max"/>, the first in range
    /// of the user (or the user's own zone at Personal range), all of them
    /// connected, in whatever order they were picked. Shared by casts and area attacks.</summary>
    private static IActionResult? PickZones(CombatSession s, AbilityProfile ability, int effect, int range,
        CombatZone fromZone, IEnumerable<string> zoneIds, int max, out List<CombatZone> zones)
    {
        zones = new List<CombatZone>();
        foreach (var zid in zoneIds.Distinct())
        {
            var z = s.Zones.FirstOrDefault(q => q.Id == zid);
            if (z is null) return new NotFoundObjectResult(new { message = $"No zone '{zid}'." });
            zones.Add(z);
        }
        if (zones.Count == 0) return new BadRequestObjectResult(new { message = "Pick a zone." });
        if (zones.Count > max)
            return new ConflictObjectResult(new { reason = "zones", message = $"{ability.Name} at Effect {effect} covers {max} zone{(max == 1 ? "" : "s")}." });
        int zd = s.Distance(fromZone, zones[0]);
        if (!(CombatProfiles.InRange(range, zd, false) || (range <= -2 && zones[0].Id == fromZone.Id)))
            return new ConflictObjectResult(new { reason = "range", message = $"{zones[0].Label} is out of range for {ability.Name} ({RangeText(range)})." });
        // Contiguous as a whole (plain grid adjacency, not merge-aware): spread out from the first zone. The order they
        // were picked in doesn't matter (one may have been taken out again).
        var left = zones.Skip(1).ToList();
        var reached = new List<CombatZone> { zones[0] };
        while (left.Count > 0)
        {
            var next = left.FirstOrDefault(z => reached.Any(r => CombatProfiles.ZoneDistance(r, z) == 1));
            if (next is null)
                return new ConflictObjectResult(new { reason = "zones", message = $"{left[0].Label} isn't next to the other zones — they must be contiguous." });
            left.Remove(next);
            reached.Add(next);
        }
        return null;
    }

    /// <summary>The zone block of an attack that fires with it (Bleeding River
    /// Impalement, ZoneEffectDef.OnAttack): every picked zone gets the aspect
    /// with 0 tags for the user, once per zone, and an at-least border of
    /// min(Effect, 4). Permanent (no expiry); a zone's border is the highest
    /// over every use, so a second use never lowers one. Returns a log note.</summary>
    private static string PlaceAttackZones(CombatSession s, CombatEntity caster, AbilityProfile ability,
        ZoneEffectDef zd, int effect, List<CombatZone> zones)
    {
        int border = Math.Max(0, zd.Border?.Eval(effect, ability.Rank) ?? 0);
        if (zd.BorderCap is int cap) border = Math.Min(border, cap);
        var text = zd.Aspect?.Trim();
        var aspectIds = new List<string>();
        var marked = new List<string>();
        if (!string.IsNullOrEmpty(text))
            foreach (var z in zones)
            {
                // A zone this jutsu already marked keeps its one aspect
                if (z.ZoneAspects.Any(a => a.Text == text && a.SourceCasterId == caster.Id && a.SourceJutsuId == ability.JutsuId))
                    continue;
                var a = new CombatAspect
                {
                    Id = Guid.NewGuid().ToString("N"),
                    Text = text,
                    Tags = new Dictionary<string, int> { [caster.Id] = 0 },
                    CreatedByCharacterId = caster.CharacterId,
                    CreatedOnRound = s.Round,
                    RefreshTags = null,
                    ExpiresAfterRound = null,
                    SourceJutsuId = ability.JutsuId,
                    SourceCasterId = caster.Id,
                    MultiTaggable = ability.Adv?.MultiTag ?? 1,
                };
                z.ZoneAspects.Add(a);
                aspectIds.Add(a.Id);
                marked.Add(z.Label);
            }
        var label = string.Join(", ", zones.Select(z => z.Label));
        // One record per use: RefreshZoneEffects takes the highest border per zone
        s.ZoneEffects.Add(new ActiveZoneEffect
        {
            Id = Guid.NewGuid().ToString("N"),
            Name = ability.Name,
            JutsuId = ability.JutsuId,
            SourceElements = ability.Elements.ToList(),
            CasterId = caster.Id,
            ZoneIds = zones.Select(z => z.Id).ToList(),
            ZoneLabel = label,
            AspectIds = aspectIds,
            BorderAtLeast = border,
            Effect = effect,
            CastOnRound = s.Round,
            ExpiresAfterRound = null,
        });
        s.RefreshZoneEffects();
        var parts = new List<string>();
        if (marked.Count > 0) parts.Add($"“{text}” on {string.Join(", ", marked)} (0 tags for {caster.Name})");
        parts.Add($"borders into or out of {label} at least {border}");
        return $"Zones: {string.Join("; ", parts)}";
    }

    /// <summary>
    /// Zone hazards at the end of each round (G3). Ruling: they resolve once
    /// a round for everyone still inside, rather than at the end of each
    /// unit's turn. Flat stress ignores armor; a hazard attack rolls the
    /// jutsu's total + 4dF against the named skill + 4dF.
    /// </summary>
    private async Task ApplyHazards(CombatSession s, CancellationToken ct)
    {
        foreach (var fx in s.ZoneEffects.ToList())
        {
            if (fx.HazardStress <= 0 && fx.HazardAttack is null) continue;
            foreach (var zid in fx.ZoneIds)
            {
                var zone = s.Zones.FirstOrDefault(z => z.Id == zid);
                if (zone is null) continue;
                foreach (var eid in zone.EntityIds.ToList())
                {
                    if (!s.Entities.TryGetValue(eid, out var e) || e.IsTakenOut) continue;
                    if (fx.SparesCaster && eid == fx.CasterId) continue;
                    if (fx.HazardStress > 0)
                    {
                        var box = e.TakeStress(StressTrackKind.Physical, fx.HazardStress, fx.CasterId);
                        s.AddLog($"{fx.Name}: {e.Name} takes {fx.HazardStress} physical stress" +
                                 (box is null ? " — more than the track holds; consequences needed." : $" (box {box})."));
                    }
                    if (fx.HazardAttack is int atk)
                    {
                        int rank = 0;
                        AbilityProfile? hd = null;
                        if (fx.HazardDefence is { } skill)
                        {
                            var set = await LoadAbilities(e, ct);
                            hd = set.Find(new AbilityRef { Kind = "skill", Name = skill });
                            rank = hd?.Rank ?? 0;
                        }
                        var aRoll = new RollBreakdown().Base(fx.Name, atk).Dice(RollFudge());
                        var dRoll = new RollBreakdown().Base(fx.HazardDefence ?? "TN", rank).Dice(RollFudge())
                            .Add(hd?.StuntLabel ?? "Stunts", hd?.StuntBonus ?? 0);
                        int a = aRoll.Total, d = dRoll.Total;
                        var rolls = $" ({fx.Name}: {aRoll.Format()}; {e.Name}: {dRoll.Format()})";
                        if (a >= d)
                        {
                            int st = CombatProfiles.Shifts(a - d);
                            var box = e.TakeStress(StressTrackKind.Physical, st, fx.CasterId);
                            s.AddLog($"{fx.Name} attacks {e.Name}: {a} vs {fx.HazardDefence ?? "TN"} {d} → {st} physical stress" +
                                     (box is null ? " — consequences needed." : $" (box {box}).") + rolls);
                        }
                        else s.AddLog($"{fx.Name} attacks {e.Name}: {a} vs {fx.HazardDefence ?? "TN"} {d} → resisted." + rolls);
                    }
                }
            }
        }
    }

    /// <summary>DELETE .../zone-effects/{effectId} — dispel a zone effect.</summary>
    [HttpDelete("{id}/zone-effects/{effectId}")]
    public IActionResult RemoveZoneEffect(string id, string effectId)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        var fx = s.ZoneEffects.FirstOrDefault(f => f.Id == effectId);
        if (fx is null) return NotFound(new { message = "No such zone effect." });
        s.ZoneEffects.Remove(fx);
        foreach (var z in s.Zones) z.ZoneAspects.RemoveAll(a => fx.AspectIds.Contains(a.Id));
        s.RefreshZoneEffects();
        s.AddLog($"{fx.Name} is dispelled from {fx.ZoneLabel}.");
        return Ok(s);
    }

    // ── Constructs ────────────────────────────────────────────────────────────────

    /// <summary>Raises a barrier construct in the target's zone (I1).</summary>
    private static string CastConstruct(CombatSession s, CombatEntity caster, CombatEntity target, AbilityProfile ability,
        ConstructDef cd, int effect, CombatZone zone, int? lastRound)
    {
        s.Constructs.RemoveAll(c => c.CasterId == caster.Id && c.JutsuId == ability.JutsuId);
        int dur = ability.DurabilityAt(effect);
        var protectedIds = new List<string>();
        var trapped = new List<string>();
        if (cd.ProtectsCaster && zone.EntityIds.Contains(caster.Id)) protectedIds.Add(caster.Id);
        if (target.Id != caster.Id)
        {
            protectedIds.Add(target.Id);
            if (cd.TrapsTarget) trapped.Add(target.Id);
        }
        var name = string.IsNullOrWhiteSpace(cd.Name) ? ability.Name : cd.Name.Trim();
        s.Constructs.Add(new ActiveConstruct
        {
            Id = Guid.NewGuid().ToString("N"),
            Name = name,
            JutsuId = ability.JutsuId,
            CasterId = caster.Id,
            ZoneId = zone.Id,
            Kind = "barrier",
            Durability = dur,
            Boxes = new bool[dur],
            ProtectedIds = protectedIds,
            TrappedIds = trapped,
            ExpiresAfterRound = lastRound,
        });
        var who = protectedIds.Select(x => s.Entities[x].Name).ToList();
        return $"{name} rises in {zone.Label} (Durability {dur}, TN {10 * dur})" +
               (who.Count > 0 ? $" around {string.Join(" and ", who)}" : "") +
               (trapped.Count > 0 ? $"; {string.Join(", ", trapped.Select(x => s.Entities[x].Name))} can't leave" : "");
    }

    /// <summary>Marks a persistent jutsu (Water Whip) as up for its duration.</summary>
    private static void MakePersistent(CombatSession s, CombatEntity caster, AbilityProfile ability, int effect, CombatZone zone)
    {
        var cd = ability.Effects!.Construct!;
        int dur = ability.DurabilityAt(effect);
        s.Constructs.Add(new ActiveConstruct
        {
            Id = Guid.NewGuid().ToString("N"),
            Name = string.IsNullOrWhiteSpace(cd.Name) ? ability.Name : cd.Name.Trim(),
            JutsuId = ability.JutsuId,
            CasterId = caster.Id,
            ZoneId = zone.Id,
            Kind = "persistent",
            Durability = dur,
            Boxes = new bool[dur],
            ExpiresAfterRound = LastRound(s, ability),
        });
    }

    /// <summary>An attack meets a barrier (rules: Attacking Objects): on a
    /// hit the stress goes on its track; past the track it breaks.</summary>
    private static string BarrierHit(CombatSession s, ActiveConstruct barrier, bool hit, int stress)
    {
        if (!hit) return "the attack doesn't get through";
        if (stress <= 0) return "it holds";
        var box = barrier.TakeStress(stress);
        if (box is null)
        {
            s.Constructs.Remove(barrier);
            s.AddLog($"{barrier.Name} is broken.");
            return $"{stress} stress breaks it";
        }
        return $"it takes {stress} stress (box {box} of {barrier.Boxes.Length})";
    }

    /// <summary>DELETE .../constructs/{constructId} — dismiss a construct.</summary>
    [HttpDelete("{id}/constructs/{constructId}")]
    public IActionResult RemoveConstruct(string id, string constructId)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        var c = s.Constructs.FirstOrDefault(x => x.Id == constructId);
        if (c is null) return NotFound(new { message = "No such construct." });
        s.Constructs.Remove(c);
        s.AddLog($"{c.Name} is dismissed.");
        return Ok(s);
    }

    /// <summary>POST .../constructs/{constructId}/damage — GM marks stress on a
    /// construct (e.g. an attack on the object itself, rules: Attacking Objects).</summary>
    [HttpPost("{id}/constructs/{constructId}/damage")]
    public IActionResult DamageConstruct(string id, string constructId, [FromBody] ConstructDamageRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        var c = s.Constructs.FirstOrDefault(x => x.Id == constructId);
        if (c is null) return NotFound(new { message = "No such construct." });
        var note = BarrierHit(s, c, true, req.Amount);
        s.AddLog($"{c.Name}: {note}.");
        return Ok(s);
    }
}
