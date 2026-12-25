// ---------------------------------------------------------------------------
// Sharing.cs
// Who may see, change and share custom skills, jutsu and stunts, and the friend
// rule behind every share (Social tab). Character sheets have their own
// filter: Middleware/CharacterAccessFilter.cs.
//
//   See / use      — skills and jutsu: canonical ones, those with no creator,
//                    your own, ones shared with you, and whatever is on a
//                    sheet you can open (so nothing vanishes from your own
//                    sheets, and a shared character brings its abilities).
//                    Admins see all. Stunts: StuntsController.CanSee.
//                    Fights show every combatant's abilities regardless.
//   Edit / delete  — the creator or an admin. Entries with no creator
//                    (seeded ones, and skills made before creators were
//                    recorded) stay open to everyone, as they always were.
//   Share          — the owner or an admin, and only with the owner's
//                    accepted friends.
//   Grantor        — every access row says who gave it. When someone loses
//                    access, everything they passed on goes too (EndOrphans).
//   Unfriending    — ends every share between the two, both ways. What is
//                    already on a sheet stays on it.
// ---------------------------------------------------------------------------

using Microsoft.EntityFrameworkCore;

namespace FatedToDie.Data;

public static class Sharing
{
    public static IQueryable<SkillEntity> VisibleSkills(FatedToDieDbContext db, UserEntity user)
    {
        var me = user.Id;
        return user.IsAdmin ? db.Skills : db.Skills.Where(s => s.IsCanonical || s.CreatorId == null || s.CreatorId == me
            || db.SkillAccess.Any(a => a.SkillId == s.Id && a.PlayerId == me)
            || db.CharacterSkills.Any(cs => cs.SkillId == s.Id
                && (cs.Character.OwnerId == me || cs.Character.Access.Any(a => a.PlayerId == me))));
    }

    public static IQueryable<JutsuEntity> VisibleJutsu(FatedToDieDbContext db, UserEntity user)
    {
        var me = user.Id;
        return user.IsAdmin ? db.Jutsu : db.Jutsu.Where(j => j.IsCanonical || j.CreatorId == null || j.CreatorId == me
            || j.Access.Any(a => a.PlayerId == me)
            || j.CharacterJutsu.Any(cj => cj.Character.OwnerId == me || cj.Character.Access.Any(a => a.PlayerId == me)));
    }

    public static bool CanEdit(UserEntity user, string? creatorId) =>
        user.IsAdmin || creatorId is null || creatorId == user.Id;

    public static bool CanShare(UserEntity user, string? ownerId) =>
        ownerId is not null && (user.IsAdmin || ownerId == user.Id);

    public static Task<bool> AreFriends(FatedToDieDbContext db, string x, string y, CancellationToken ct)
    {
        var (a, b) = FriendshipEntity.Pair(x, y);
        return db.Friendships.AnyAsync(f => f.UserAId == a && f.UserBId == b && f.Accepted, ct);
    }

    /// <summary>
    /// Ends every share between two players, in both directions: each one's own
    /// things, and anything one passed on to the other.
    /// </summary>
    public static async Task EndAllBetween(FatedToDieDbContext db, string x, string y, CancellationToken ct)
    {
        foreach (var (giver, player) in new[] { (x, y), (y, x) })
        {
            await db.CharacterAccess.Where(a => a.PlayerId == player && (a.Character.OwnerId == giver || a.GrantedById == giver)).ExecuteDeleteAsync(ct);
            await db.SkillAccess.Where(a => a.PlayerId == player && (a.Skill.CreatorId == giver || a.GrantedById == giver)).ExecuteDeleteAsync(ct);
            await db.JutsuAccess.Where(a => a.PlayerId == player && (a.Jutsu.CreatorId == giver || a.GrantedById == giver)).ExecuteDeleteAsync(ct);
            await db.StuntAccess.Where(a => a.PlayerId == player && (a.Stunt.CreatorId == giver || a.GrantedById == giver)).ExecuteDeleteAsync(ct);
        }
        await EndOrphans(db, ct);
    }

    /// <summary>Takes these grants away, and every grant that depended on them.</summary>
    public static async Task Revoke(FatedToDieDbContext db, IEnumerable<IAccessGrant> grants, CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        db.RemoveRange(grants);
        await db.SaveChangesAsync(ct);
        await EndOrphans(db, ct);
        await tx.CommitAsync(ct);
    }

    /// <summary>
    /// Removes grants whose grantor no longer has access, all the way down the
    /// chain. Access starts from the owner and from admins (who can open
    /// everything), so two players who only have it from each other lose it.
    /// </summary>
    public static async Task EndOrphans(FatedToDieDbContext db, CancellationToken ct)
    {
        var admins = await db.Users.Where(u => u.IsAdmin).Select(u => u.Id).ToListAsync(ct);

        // Only things somebody other than the owner has passed on can have orphans
        var characters = await db.CharacterAccess
            .Where(a => a.Character.Access.Any(g => g.GrantedById != a.Character.OwnerId))
            .Select(a => new { Row = a, Key = a.CharacterId, Owner = a.Character.OwnerId }).ToListAsync(ct);
        Prune(characters.GroupBy(a => (a.Key, (string?)a.Owner), a => a.Row));

        var skills = await db.SkillAccess
            .Where(a => db.SkillAccess.Any(g => g.SkillId == a.SkillId && g.GrantedById != a.Skill.CreatorId))
            .Select(a => new { Row = a, Key = a.SkillId, Owner = a.Skill.CreatorId }).ToListAsync(ct);
        Prune(skills.GroupBy(a => (a.Key, a.Owner), a => a.Row));

        var jutsu = await db.JutsuAccess
            .Where(a => a.Jutsu.Access.Any(g => g.GrantedById != a.Jutsu.CreatorId))
            .Select(a => new { Row = a, Key = a.JutsuId, Owner = a.Jutsu.CreatorId }).ToListAsync(ct);
        Prune(jutsu.GroupBy(a => (a.Key, a.Owner), a => a.Row));

        var stunts = await db.StuntAccess
            .Where(a => a.Stunt.Access.Any(g => g.GrantedById != a.Stunt.CreatorId))
            .Select(a => new { Row = a, Key = a.StuntId, Owner = a.Stunt.CreatorId }).ToListAsync(ct);
        Prune(stunts.GroupBy(a => (a.Key, a.Owner), a => a.Row));

        var items = await db.ItemAccess
            .Where(a => a.Item.Access.Any(g => g.GrantedById != a.Item.CreatorId))
            .Select(a => new { Row = a, Key = a.ItemId, Owner = a.Item.CreatorId }).ToListAsync(ct);
        Prune(items.GroupBy(a => (a.Key, a.Owner), a => a.Row));

        await db.SaveChangesAsync(ct);

        void Prune<TKey, T>(IEnumerable<IGrouping<(TKey, string? Owner), T>> things) where T : class, IAccessGrant
        {
            foreach (var thing in things)
                if (thing.Key.Owner is { } owner) // no owner: it's everyone's anyway
                    db.RemoveRange(Orphans([.. thing], [owner, .. admins]));
        }
    }

    /// <summary>The grants that can't be traced back to one of <paramref name="roots"/>.</summary>
    internal static List<T> Orphans<T>(List<T> grants, IEnumerable<string> roots) where T : IAccessGrant
    {
        var has = roots.ToHashSet();
        var left = grants;
        while (true)
        {
            var next = left.Where(g => !has.Contains(g.GrantedById)).ToList();
            if (next.Count == left.Count) return left;
            has.UnionWith(left.Where(g => has.Contains(g.GrantedById)).Select(g => g.PlayerId).ToList());
            left = next;
        }
    }
}
