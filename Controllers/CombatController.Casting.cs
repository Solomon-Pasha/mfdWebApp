// ---------------------------------------------------------------------------
// CombatController.Casting.cs
// Jutsu that are cast rather than rolled: buffs, debuffs, power-ups and armor
// on units, and ending them early (Combat/JutsuEffects.cs; rules: Buff
// Stacking; Armor). Zone effects and constructs from the same cast are in
// CombatController.ZoneEffects.cs.
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using FatedToDie.Combat;

namespace FatedToDie.Controllers;

public sealed partial class CombatController
{
    // ── Casting ───────────────────────────────────────────────────────────────────

    /// <summary>
    /// POST /api/combat/{id}/entities/{entityId}/cast
    ///
    /// Casts a jutsu whose sheet has combat effects (JutsuEffects.cs) — no
    /// roll, the effects just happen:
    ///   • buffs / debuffs on the target, or on everyone in the target's zone
    ///     (rules: Skill Bonus / Penalty; Buff Stacking is applied at roll time)
    ///   • a power-up aspect with free tags for the target, and for the
    ///     chosen allies in the caster's zone when the jutsu shares it
    ///   • Armor:N on the target (rules: Armor)
    ///   • an initiative bonus — only before combat starts (rules: Initiative)
    /// Lasts for the Duration row: 1 round per turn, rounded up; anything over
    /// 10 minutes lasts the whole fight. Recasting the same jutsu on a unit
    /// replaces what it gave before. The caster may always target itself.
    /// Before combat starts (Setup) no action is spent — reflexive casting
    /// at the start of a fight; CP is still paid. Refusals are 409s.
    /// </summary>
    [HttpPost("{id}/entities/{entityId}/cast")]
    public async Task<IActionResult> Cast(string id, string entityId, [FromBody] CastRequest req, CancellationToken ct)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var caster, out missing)) return missing;
        if (!FindEntity(s, req.TargetEntityId, out var target, out missing)) return missing;
        bool setup = s.Phase == CombatPhase.Setup;
        if (s.Phase == CombatPhase.Ended)
            return Conflict(new { reason = "phase", message = "This combat has ended." });
        if (!setup && CheckCanAct(s, caster, offTurnAllowed: true) is { } phaseRefusal) return phaseRefusal;
        if (caster.IsTakenOut)
            return Conflict(new { reason = "taken-out", message = $"{caster.Name} has been taken out." });
        if (target.IsTakenOut)
            return Conflict(new { reason = "target", message = $"{target.Name} has been taken out." });

        var set = await LoadAbilities(caster, ct);
        var ability = set.Find(new AbilityRef { Kind = "jutsu", JutsuId = req.JutsuId });
        if (ability is null)
            return NotFound(new { message = $"{caster.Name} doesn't know that jutsu." });
        if (ability.Effects?.BendSpace is not null)
            return Conflict(new { reason = "ability", message = $"{ability.Name} isn't cast: open it with Kamui on the skills panel." });
        if (ability.Effects?.Rejuvenate is not null)
            return Conflict(new { reason = "ability", message = $"{ability.Name} isn't cast: use its heal on an ally in Melee range." });
        if (ability.Effects is not { } fx)
            return Conflict(new { reason = "ability", message = $"{ability.Name} has no cast effects — set them in the jutsu editor." });
        if (fx.Zone is { OnAttack: true })
            return Conflict(new { reason = "ability", message = $"{ability.Name} is used with an area attack on zones, not cast — use Attack." });
        if (fx.Buffs.Any(b => b.Element is null && b.Skills.Count == 0))
            return Conflict(new { reason = "ability", message = $"{ability.Name} has a buff with no skill or element — set it in the jutsu editor." });

        int effect = ability.ClampEffect(req.Effect);
        var fromZone = s.ZoneOf(caster.Id);
        var toZone   = s.ZoneOf(target.Id);
        if (fromZone is null || toZone is null)
            return BadRequest(new { message = "Both units must be on the board." });
        bool isSelf = caster.Id == target.Id;
        int distance = s.Distance(fromZone, toZone);
        int range = ability.RangeAt(effect);
        if (!isSelf && !CombatProfiles.InRange(range, distance, false))
            return Conflict(new
            {
                reason = "range",
                message = $"{target.Name} is {distance} zone{(distance == 1 ? "" : "s")} away — out of range for {ability.Name} ({RangeText(range)}).",
            });

        // Zone effect (G): the zones it covers
        var fxZones = new List<CombatZone>();
        if (fx.Zone is { OnAttack: false } zdef)
        {
            var zids = (req.ZoneIds ?? new()).Distinct().ToList();
            if (zids.Count == 0) zids.Add(fromZone.Id);
            int maxZones = Math.Max(1, zdef.Zones.Eval(effect, ability.Rank));
            if (PickZones(s, ability, effect, range, fromZone, zids, maxZones, out fxZones) is { } zoneRefusal)
                return zoneRefusal;
        }

        // Movement (H1): where the user goes
        CombatZone? dest = null;
        if (fx.Movement is { Who: "self" } mvSelf)
        {
            dest = s.Zones.FirstOrDefault(z => z.Id == req.DestinationZoneId);
            if (dest is null)
                return Conflict(new { reason = "move", message = $"Pick the zone {caster.Name} moves to." });
            if (CheckJutsuMove(s, ability, mvSelf, effect, caster, fromZone, dest) is { } moveRefusal)
                return Conflict(new { reason = "move", message = moveRefusal });
        }

        var advZones = fxZones.Count > 0 ? fxZones : dest is not null ? new List<CombatZone> { dest } : new List<CombatZone> { toZone };
        if (CheckAdvantages(s, caster, ability, fromZone, advZones, req.ElementSource, req.Force || setup) is { } advRefusal)
            return advRefusal;
        if (CheckHandseals(caster, ability, req.Force) is { } handsealRefusal) return handsealRefusal;

        int cp = ability.CpAt(effect, req.ElementSource);
        if (cp > caster.ChakraCurrent)
            return Conflict(new
            {
                reason = "chakra",
                message = $"{ability.Name} at Effect {effect} costs {cp} CP; {caster.Name} has {caster.ChakraCurrent}.",
            });

        if (!setup && Spend(s, caster, ability.Action, req.Reflexive || req.Force) is { } actionRefusal)
            return actionRefusal;
        caster.ChakraCurrent -= cp;

        // Border check (rules: Substitution → Movement Between Zones). Across a
        // Border above 0, the jutsu's level is rolled and turned into an SDC as
        // Sprint does; it must reach the Border or the user stays put. The
        // action and CP are already spent.
        bool moved = dest is not null && dest.Id != fromZone.Id;
        string? borderNote = null;
        if (moved && fx.Movement is { BorderCheck: true })
        {
            int border = CombatSession.EdgeBorder(fromZone, dest!) ?? 0;
            if (border > 0)
            {
                var check = Roll(caster, ability, new List<RollTerm>(), 0, new List<PlannedInvoke>(), null, 0);
                int sdc = (int)Math.Floor(check.Total / 10.0);
                moved = sdc >= border;
                borderNote = $"border check {check.Text} → SDC {sdc} vs Border {border}, " +
                             (moved ? "gets through" : "fails and stays put");
            }
        }

        int level = ability.Rank;
        int jutsuId = ability.JutsuId ?? 0;
        int? lastRound = LastRound(s, ability);
        var until = lastRound is int r
            ? (r == s.Round ? "until the end of this round" : $"through round {r}")
            : "for the rest of the fight";

        var notes = new List<string>();
        var affected = new HashSet<CombatEntity>();
        void Fresh(CombatEntity u)
        {
            if (affected.Add(u)) RemoveJutsuEffects(u, jutsuId);
        }

        // Armor first, so buffs "equal to current armor" can link to it
        ActiveArmor? armor = null;
        if (fx.Armor is { } ad)
        {
            Fresh(target);
            armor = new ActiveArmor
            {
                Id = Guid.NewGuid().ToString("N"),
                SourceName = ability.Name,
                JutsuId = ability.JutsuId,
                Rating = Math.Max(0, ad.Rating.Eval(effect, level)),
                Ablative = ad.Ablative,
                Energy = ad.Energy,
                ExpiresAfterRound = lastRound,
                CasterId = caster.Id,
                // Breaks Painfully (ruling): the caster takes the cast Effect
                // as physical stress if the armor is broken
                BreakStress = ability.Adv?.BreaksPainfully == true ? effect : 0,
            };
            target.Armors.Add(armor);
            notes.Add($"{target.Name} gains {armor.Describe().Replace(ability.Name + ": ", "")}");
        }

        foreach (var bd in fx.Buffs)
        {
            var who = bd.Who == "zone"
                ? toZone.EntityIds.Select(x => s.Entities.GetValueOrDefault(x)).Where(x => x is { IsTakenOut: false }).Cast<CombatEntity>().ToList()
                : new List<CombatEntity> { target };
            bool linked = bd.Formula.Kind == "armor";
            if (linked && armor is null)
                return Conflict(new { reason = "ability", message = $"{ability.Name} has a buff equal to its armor but no armor." });
            int Sign(int v) => bd.Negative ? -Math.Abs(v) : v;
            int amount = linked ? 0 : Sign(bd.Formula.Eval(effect, level));
            int? alt = bd.Alt is { } af ? Sign(af.Eval(effect, level)) : null;
            foreach (var u in who)
            {
                Fresh(u);
                if (linked && u != target) continue;
                u.Buffs.Add(NewJutsuBuff(s, ability, caster, bd, effect, lastRound,
                    bonus: linked ? (bd.Negative ? -1 : 1) : amount,
                    abK: linked ? null : bd.Formula.AbK(bd.Negative),
                    altBonus: alt, altLabel: bd.AltLabel, altAbK: bd.Alt?.AbK(bd.Negative),
                    linkedArmorId: linked ? armor!.Id : null, armorK: bd.Formula.K));
            }
            var amountText = linked ? $"{(bd.Negative ? "−" : "+")}{bd.Formula.Describe()}" : $"{(amount >= 0 ? "+" : "")}{amount}";
            notes.Add($"{amountText} to {bd.TargetText} for {(bd.Who == "zone" ? $"everyone in {toZone.Label}" : target.Name)}" +
                      (alt is int a ? $" ({a:+0;-0} {bd.AltLabel ?? "alt"})" : ""));
        }

        if (fx.PowerUp is { } pu)
        {
            var holders = new List<CombatEntity> { target };
            if (pu.Share == "zone")
                foreach (var allyId in req.AllyIds ?? new())
                    if (s.Entities.TryGetValue(allyId, out var ally) && !ally.IsTakenOut && !holders.Contains(ally)
                        && fromZone.EntityIds.Contains(allyId))
                        holders.Add(ally);
            int tags = Math.Max(0, pu.Tags.Eval(effect, level));
            var text = string.IsNullOrWhiteSpace(pu.Aspect) ? ability.Name : pu.Aspect.Trim();
            foreach (var u in holders)
            {
                Fresh(u);
                u.TemporaryAspects.Add(new CombatAspect
                {
                    Id = Guid.NewGuid().ToString("N"),
                    Text = text,
                    MultiTaggable = Math.Max(1, pu.MaxPerRoll),
                    Tags = new Dictionary<string, int> { [u.Id] = tags },
                    CreatedByCharacterId = caster.CharacterId,
                    CreatedOnRound = s.Round,
                    TagSkills = pu.Skills.Count > 0 ? pu.Skills.ToList() : null,
                    RefreshTags = pu.Refresh == "round" ? tags : null,
                    ExpiresAfterRound = lastRound,
                    SourceJutsuId = ability.JutsuId,
                    SourceCasterId = caster.Id,
                    BoundZoneId = pu.ZoneBound ? fromZone.Id : null,
                    StressAtMax = pu.MaxPerRoll >= 4 || ability.Adv?.StressAtMax == true,
                });
            }
            notes.Add($"“{text}” with {tags} free tag{(tags == 1 ? "" : "s")}" +
                      (pu.Refresh == "round" ? " a round" : "") +
                      (pu.Skills.Count > 0 ? $" on {SkillMatch.Describe(pu.Skills)}" : "") +
                      $" for {string.Join(", ", holders.Select(h => h.Name))}");
        }

        if (fx.Initiative is { } init)
        {
            if (setup)
            {
                Fresh(target);
                int bonus = init.Eval(effect, level);
                target.InitiativeBonuses.Add(new InitiativeBonus(ability.Name, ability.JutsuId, bonus, caster.Id));
                notes.Add($"+{bonus} initiative for {target.Name}");
            }
            else notes.Add("no initiative bonus (the order is already set)");
        }

        if (ApplyCasterBuffs(s, caster, ability, effect) is { } selfNote) notes.Add(selfNote);
        if (fx.Zone is { } zfx) notes.Add(CastZoneEffect(s, caster, ability, zfx, effect, fxZones, lastRound));
        if (fx.Construct is { Kind: "barrier" } cdef)
            notes.Add(CastConstruct(s, caster, target, ability, cdef, effect, toZone, lastRound));
        if (borderNote is not null) notes.Add(borderNote);
        if (moved && dest is not null)
        {
            Relocate(s, caster, dest);
            notes.Add($"{caster.Name} moves to {dest.Label}");
        }
        // Off balance (rules: Substitution): −N to every roll until the user's next
        // turn, after any use, moved or not. A second use replaces the first.
        if (fx.Movement is { OffBalance: > 0 } offBalance)
        {
            caster.Buffs.RemoveAll(b => b.UntilCasterTurn && b.CasterId == caster.Id && b.JutsuId == ability.JutsuId);
            caster.Buffs.Add(new ActiveBuff
            {
                Id = Guid.NewGuid().ToString("N"),
                SourceName = $"{ability.Name} (off balance)",
                JutsuId = ability.JutsuId,
                SourceElements = ability.Elements.ToList(),
                CasterId = caster.Id,
                Skills = new() { "group:any" },
                Bonus = -offBalance.OffBalance,
                Effect = effect,
                CastOnRound = s.Round,
                UntilCasterTurn = true,
            });
            notes.Add($"{caster.Name} is off balance: −{offBalance.OffBalance} to every roll until its next turn");
        }
        s.RefreshZoneEffects();
        s.AddLog($"{caster.Name} casts {ability.Name} (Effect {effect}, {cp} CP" + (setup ? ", before combat" : "") + ") on " +
                 $"{(isSelf ? "themself" : target.Name)}: {string.Join("; ", notes)} {until}.");

        return Ok(new { caster, affected = affected.ToList() });
    }

    /// <summary>
    /// Skill Bonus / Skill Penalty rows aimed at the user ("on the caster"):
    /// put on the caster every time the jutsu is used, replacing the last
    /// use's. Returns a log note, or null if there are none.
    /// </summary>
    private static string? ApplyCasterBuffs(CombatSession s, CombatEntity caster, AbilityProfile ability, int effect)
    {
        if (ability.Adv is not { CasterBuffs.Count: > 0 } adv) return null;
        int? lastRound = LastRound(s, ability);
        caster.Buffs.RemoveAll(b => b.JutsuId == ability.JutsuId && b.OnUser);
        var parts = new List<string>();
        foreach (var bd in adv.CasterBuffs)
        {
            int v = Math.Abs(bd.Formula.Eval(effect, ability.Rank));
            int amount = bd.Negative ? -v : v;
            caster.Buffs.Add(NewJutsuBuff(s, ability, caster, bd, effect, lastRound,
                bonus: amount, abK: bd.Formula.AbK(bd.Negative), onUser: true));
            parts.Add($"{amount:+0;-0} to {bd.TargetText}");
        }
        var note = $"{caster.Name}: {string.Join(", ", parts)} from using it";
        return note;
    }

    /// <summary>
    /// A buff / debuff put on someone by using a jutsu (cast effects and
    /// "on the caster" Skill Bonus rows). An element buff applies to that
    /// element's jutsu, not to skills, so it carries no skill list.
    /// </summary>
    private static ActiveBuff NewJutsuBuff(
        CombatSession s, AbilityProfile ability, CombatEntity caster, BuffDef bd, int effect, int? lastRound,
        int bonus, double? abK, int? altBonus = null, string? altLabel = null, double? altAbK = null,
        string? linkedArmorId = null, double armorK = 1, bool onUser = false) => new()
    {
        Id = Guid.NewGuid().ToString("N"),
        SourceName = ability.Name,
        JutsuId = ability.JutsuId,
        SourceElements = ability.Elements.ToList(),
        CasterId = caster.Id,
        Skills = bd.Element is null ? bd.Skills.ToList() : new(),
        Element = bd.Element,
        Bonus = bonus,
        AbK = abK,
        AltBonus = altBonus,
        AltLabel = altLabel,
        AltAbK = altAbK,
        LinkedArmorId = linkedArmorId,
        ArmorK = armorK,
        Effect = effect,
        CastOnRound = s.Round,
        ExpiresAfterRound = lastRound,
        OnUser = onUser,
    };

    /// <summary>Last round a jutsu's effects last: 1 round per Duration turn,
    /// rounded up; null = the rest of the fight.</summary>
    private static int? LastRound(CombatSession s, AbilityProfile ability) =>
        ability.DurationTurns is double turns
            ? s.Round + Math.Max(1, (int)Math.Ceiling(turns)) - 1
            : null;

    // ── Ending effects ────────────────────────────────────────────────────────────

    /// <summary>
    /// POST .../entities/{entityId}/dispel/{jutsuId} — the caster lets go of
    /// one of its jutsu (ruling: a caster may dispel its own jutsu at any
    /// time, on or off its turn, for no action). Removes everything that
    /// caster's cast of it left: buffs / debuffs and armor on any unit (and
    /// buffs linked to that armor), power-up and zone aspects, initiative
    /// bonuses, zone effects (with their aspects, borders and inside-buffs)
    /// and constructs (barriers, persistent jutsu). Another caster's copy of
    /// the same jutsu is left alone. 409 `dispel` when nothing of it is up.
    /// </summary>
    [HttpPost("{id}/entities/{entityId}/dispel/{jutsuId:int}")]
    public IActionResult Dispel(string id, string entityId, int jutsuId)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var caster, out missing)) return missing;

        string? name = null, aspectName = null; // aspect text only if nothing names the jutsu
        int removed = 0;
        int Count(int n) { removed += n; return n; }

        var zoneFx = s.ZoneEffects.Where(f => f.CasterId == caster.Id && f.JutsuId == jutsuId).ToList();
        foreach (var fx in zoneFx)
        {
            name ??= fx.Name;
            s.ZoneEffects.Remove(fx);
            foreach (var z in s.Zones) z.ZoneAspects.RemoveAll(a => fx.AspectIds.Contains(a.Id));
            removed++;
        }
        foreach (var z in s.Zones)
            Count(z.ZoneAspects.RemoveAll(a => a.SourceJutsuId == jutsuId && a.SourceCasterId == caster.Id));

        var constructs = s.Constructs.Where(c => c.CasterId == caster.Id && c.JutsuId == jutsuId).ToList();
        foreach (var c in constructs) { name ??= c.Name; s.Constructs.Remove(c); removed++; }

        foreach (var u in s.Entities.Values)
        {
            var armors = u.Armors.Where(a => a.CasterId == caster.Id && a.JutsuId == jutsuId).ToList();
            foreach (var a in armors)
            {
                name ??= a.SourceName;
                u.Armors.Remove(a);
                u.Buffs.RemoveAll(b => b.LinkedArmorId == a.Id);
                removed++;
            }
            name ??= u.Buffs.FirstOrDefault(b => b.CasterId == caster.Id && b.JutsuId == jutsuId && b.ZoneEffectId is null)?.SourceName;
            Count(u.Buffs.RemoveAll(b => b.CasterId == caster.Id && b.JutsuId == jutsuId && b.ZoneEffectId is null));
            aspectName ??= u.TemporaryAspects.FirstOrDefault(a => a.SourceJutsuId == jutsuId && a.SourceCasterId == caster.Id)?.Text;
            Count(u.TemporaryAspects.RemoveAll(a => a.SourceJutsuId == jutsuId && a.SourceCasterId == caster.Id));
            Count(u.InitiativeBonuses.RemoveAll(b => b.JutsuId == jutsuId && b.CasterId == caster.Id));
        }

        if (removed == 0)
            return Conflict(new { reason = "dispel", message = $"{caster.Name} has nothing of that jutsu active." });

        if (zoneFx.Count > 0) s.RefreshZoneEffects();
        s.AddLog($"{caster.Name} dispels {name ?? aspectName ?? "a jutsu"}.");
        return Ok(s);
    }

    /// <summary>PATCH .../buffs/{buffId} — switch a buff between its main and
    /// alternate value (C4, e.g. Living Roots while the user moves).</summary>
    [HttpPatch("{id}/entities/{entityId}/buffs/{buffId}")]
    public IActionResult SetBuffAlt(string id, string entityId, string buffId, [FromBody] SetBuffAltRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var e, out missing)) return missing;
        var buff = e.Buffs.FirstOrDefault(b => b.Id == buffId);
        if (buff is null) return NotFound(new { message = "No such buff." });
        if (buff.AltBonus is null)
            return Conflict(new { reason = "buff", message = $"{buff.SourceName} has no alternate value." });
        buff.UseAlt = req.UseAlt;
        s.AddLog($"{buff.SourceName} on {e.Name} now {buff.Describe(e)}.");
        return Ok(e);
    }

    /// <summary>DELETE .../entities/{entityId}/buffs/{buffId} — the buff ends
    /// early (dispelled, dropped, GM ruling).</summary>
    [HttpDelete("{id}/entities/{entityId}/buffs/{buffId}")]
    public IActionResult RemoveBuff(string id, string entityId, string buffId)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var e, out missing)) return missing;
        var buff = e.Buffs.FirstOrDefault(b => b.Id == buffId);
        if (buff is null) return NotFound(new { message = "No such buff." });
        e.Buffs.Remove(buff);
        s.AddLog($"{buff.SourceName} on {e.Name} ends.");
        return Ok(e);
    }

    /// <summary>DELETE .../armors/{armorId} — jutsu armor ends early.</summary>
    [HttpDelete("{id}/entities/{entityId}/armors/{armorId}")]
    public IActionResult RemoveArmor(string id, string entityId, string armorId)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var e, out missing)) return missing;
        var armor = e.Armors.FirstOrDefault(a => a.Id == armorId);
        if (armor is null) return NotFound(new { message = "No such armor." });
        e.Armors.Remove(armor);
        e.Buffs.RemoveAll(b => b.LinkedArmorId == armor.Id);
        s.AddLog($"{armor.SourceName} on {e.Name} ends.");
        return Ok(e);
    }

    /// <summary>Ends everything one jutsu put on a unit (recast or broken).</summary>
    private static void RemoveJutsuEffects(CombatEntity unit, int jutsuId)
    {
        unit.Buffs.RemoveAll(b => b.JutsuId == jutsuId);
        unit.Armors.RemoveAll(a => a.JutsuId == jutsuId);
        unit.TemporaryAspects.RemoveAll(a => a.SourceJutsuId == jutsuId);
        unit.InitiativeBonuses.RemoveAll(b => b.JutsuId == jutsuId);
    }
}
