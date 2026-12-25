// ---------------------------------------------------------------------------
// BuffStacking.cs
// Which buffs help one roll (rules: Buff Stacking, points 1–6 and the
// examples). By default a roll gets only the strongest active buff. A roll
// may use more buffs only when the roller owns the combination stunts that
// cover them: 2 buffs need an owned 2-part stunt for their pair; 3 buffs need
// an owned 2-part stunt for every pair and an owned 3-part stunt covering all
// three. Never two buffs from jutsu of one element, never more than three,
// and buffs from one source (one jutsu) never stack with each other.
// Debuffs, passive stunt bonuses, aspects, invokes, chakra boost and jutsu
// advantages are not handled here: CombatEntity.BuffTerms adds them as before.
// Pure functions, so the rules are tested on their own.
// Mirrored in my-ftd-app/src/features/combat/lib/buffStacking.ts.
// ---------------------------------------------------------------------------

namespace FatedToDie.Combat;

/// <summary>One part of an owned combination stunt (Models/Stunts.cs
/// CombinationPart). <see cref="Element"/> is the element a part matches
/// (for a jutsu part: the jutsu's own element, null when it has none).</summary>
public sealed record ComboPart(string Kind, int? JutsuId, string? Element, string Label);

public static class BuffStacking
{
    public const int MaxBuffs = 3;

    /// <summary>The strongest set of positive buffs one roll may use, as
    /// (buff, value) pairs. Highest total wins; on a tie, fewer buffs.</summary>
    public static List<(ActiveBuff Buff, int Value)> Choose(
        IReadOnlyList<(ActiveBuff Buff, int Value)> candidates,
        IReadOnlyList<IReadOnlyList<ComboPart>> owned)
    {
        // One source counts once: the strongest buff of each jutsu
        var sources = candidates
            .Where(x => x.Value > 0)
            .GroupBy(x => (x.Buff.CasterId, x.Buff.JutsuId, x.Buff.SourceName))
            .Select(g => g.OrderByDescending(x => x.Value).First())
            .OrderByDescending(x => x.Value)
            .ToList();

        List<(ActiveBuff Buff, int Value)> best = new();
        int bestSum = 0;
        void Consider(List<(ActiveBuff Buff, int Value)> set)
        {
            int sum = set.Sum(x => x.Value);
            if (sum > bestSum || (sum == bestSum && set.Count < best.Count))
            {
                best = set;
                bestSum = sum;
            }
        }

        for (int i = 0; i < sources.Count; i++)
        {
            Consider(new() { sources[i] });
            for (int j = i + 1; j < sources.Count; j++)
            {
                if (!PairOk(sources[i].Buff, sources[j].Buff, owned)) continue;
                Consider(new() { sources[i], sources[j] });
                for (int k = j + 1; k < sources.Count && MaxBuffs >= 3; k++)
                {
                    var a = sources[i].Buff; var b = sources[j].Buff; var c = sources[k].Buff;
                    if (PairOk(a, c, owned) && PairOk(b, c, owned) && TripleOk(a, b, c, owned))
                        Consider(new() { sources[i], sources[j], sources[k] });
                }
            }
        }
        return best;
    }

    /// <summary>Two buffs may stack: different elements and an owned 2-part stunt
    /// covering them.</summary>
    public static bool PairOk(ActiveBuff a, ActiveBuff b, IReadOnlyList<IReadOnlyList<ComboPart>> owned) =>
        !SharesElement(a, b) && owned.Any(c => c.Count == 2 && Covered(c, new[] { a, b }));

    /// <summary>Three buffs may stack: every pair is covered, and an owned
    /// 3-part stunt covers all three.</summary>
    public static bool TripleOk(ActiveBuff a, ActiveBuff b, ActiveBuff c, IReadOnlyList<IReadOnlyList<ComboPart>> owned) =>
        PairOk(a, b, owned) && PairOk(a, c, owned) && PairOk(b, c, owned)
        && owned.Any(x => x.Count == 3 && Covered(x, new[] { a, b, c }));

    /// <summary>Whether the parts can each be matched to a different buff.</summary>
    public static bool Covered(IReadOnlyList<ComboPart> parts, IReadOnlyList<ActiveBuff> buffs)
    {
        if (parts.Count != buffs.Count) return false;
        var used = new bool[buffs.Count];
        return Assign(parts, buffs, used, 0);
    }

    private static bool Assign(IReadOnlyList<ComboPart> parts, IReadOnlyList<ActiveBuff> buffs, bool[] used, int i)
    {
        if (i == parts.Count) return true;
        for (int j = 0; j < buffs.Count; j++)
        {
            if (used[j] || !Matches(parts[i], buffs[j])) continue;
            used[j] = true;
            if (Assign(parts, buffs, used, i + 1)) return true;
            used[j] = false;
        }
        return false;
    }

    /// <summary>Whether a stunt part covers a buff. "element" and element jutsu
    /// cover any jutsu of that element; a non-elemental jutsu only itself;
    /// "other" (seal, style, gear) matches a buff whose source is named the same.</summary>
    public static bool Matches(ComboPart part, ActiveBuff buff) => part.Kind switch
    {
        "element" => HasElement(buff, part.Element),
        "jutsu" => part.Element is not null
            ? HasElement(buff, part.Element)
            : part.JutsuId is int id && buff.JutsuId == id,
        "other" => string.Equals(buff.SourceName.Trim(), part.Label.Trim(), StringComparison.OrdinalIgnoreCase),
        _ => false,
    };

    private static bool HasElement(ActiveBuff b, string? element) =>
        IsElement(element) && b.SourceElements.Any(e => IsElement(e) && string.Equals(e, element, StringComparison.OrdinalIgnoreCase));

    private static bool SharesElement(ActiveBuff a, ActiveBuff b) =>
        a.SourceElements.Any(x => IsElement(x) && b.SourceElements.Any(y =>
            string.Equals(x, y, StringComparison.OrdinalIgnoreCase)));

    private static bool IsElement(string? e) =>
        !string.IsNullOrWhiteSpace(e) && !string.Equals(e, "None", StringComparison.OrdinalIgnoreCase);
}
