// ---------------------------------------------------------------------------
// SocialController.cs
// The Social tab: friend codes, friend requests, friends, and what friends
// share with each other.
//
//   GET    /api/social                              — my code, friends (with how much is shared
//                                                     each way), requests, what's open to all
//   POST   /api/social/requests                     — ask someone by { code }
//   POST   /api/social/requests/{id}/accept
//   DELETE /api/social/requests/{id}                — decline one sent to me, or cancel mine
//   DELETE /api/social/friends/{userId}             — unfriend; ends shares both ways
//   GET    /api/social/friends/{userId}/shares      — { mine, theirs }
//   PUT    /api/social/friends/{userId}/shares/{kind}/{itemId}
//   DELETE /api/social/friends/{userId}/shares/{kind}/{itemId}
//          kind: characters | skills | jutsu | stunts
//
// Refusals are 409 { reason, message }: own-code, unknown-code,
// already-friends, request-pending, too-many-codes, not-friends.
// A request never tells the sender whose code it was: outgoing requests
// show only the code, until they're accepted.
// Sharing a character also shares the custom skills and jutsu on its sheet.
// That is read from the live sheet each time (`via`), never copied to rows.
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using FatedToDie.Data;
using FatedToDie.Middleware;

namespace FatedToDie.Controllers;

[ServiceFilter(typeof(RequireAuthFilter))]
[ApiController]
[Route("api/social")]
public sealed class SocialController(FatedToDieDbContext db, FriendCodeGuard guard) : ControllerBase
{
    private UserEntity Me => SessionMiddleware.GetUser(HttpContext)!;

    private ConflictObjectResult Rule(string reason, string message) => Conflict(new { reason, message });

    // ── Friends ─────────────────────────────────────────────────────────────

    [HttpGet]
    public async Task<IActionResult> Get(CancellationToken ct)
    {
        var me = Me.Id;
        var rows = await db.Friendships.AsNoTracking().Include(f => f.UserA).Include(f => f.UserB)
            .Where(f => f.UserAId == me || f.UserBId == me).OrderBy(f => f.Id).ToListAsync(ct);
        var shares = await DirectShares(me, ct);
        return Ok(new
        {
            code = Me.FriendCode,
            friends = rows.Where(f => f.Accepted).Select(f => f.Other(me))
                .OrderBy(u => u.Username).Select(u => new
                {
                    u.Id, u.Username,
                    given = shares.Where(s => s.Owner == me && s.Player == u.Id).Select(s => s.Thing).Distinct().Count(),
                    received = shares.Where(s => s.Player == me && (s.Owner == u.Id || s.Grantor == u.Id)).Select(s => s.Thing).Distinct().Count(),
                }),
            incoming = rows.Where(f => !f.Accepted && f.RequestedById != me)
                .Select(f => new { f.Id, f.Other(me).Username }),
            outgoing = rows.Where(f => !f.Accepted && f.RequestedById == me)
                .Select(f => new { f.Id, code = f.Other(me).FriendCode }),
            open = await OpenToAll(ct),
        });
    }

    private sealed record DirectShare(string Thing, string? Owner, string Player, string Grantor);

    /// <summary>Every access row that gives someone my things or gives me theirs.</summary>
    private async Task<List<DirectShare>> DirectShares(string me, CancellationToken ct) =>
    [
        .. await db.CharacterAccess.Where(a => a.Character.OwnerId == me || a.PlayerId == me)
            .Select(a => new DirectShare("characters/" + a.CharacterId, a.Character.OwnerId, a.PlayerId, a.GrantedById)).ToListAsync(ct),
        .. await db.SkillAccess.Where(a => a.Skill.CreatorId == me || a.PlayerId == me)
            .Select(a => new DirectShare("skills/" + a.SkillId, a.Skill.CreatorId, a.PlayerId, a.GrantedById)).ToListAsync(ct),
        .. await db.JutsuAccess.Where(a => a.Jutsu.CreatorId == me || a.PlayerId == me)
            .Select(a => new DirectShare("jutsu/" + a.JutsuId, a.Jutsu.CreatorId, a.PlayerId, a.GrantedById)).ToListAsync(ct),
        .. await db.StuntAccess.Where(a => a.Stunt.CreatorId == me || a.PlayerId == me)
            .Select(a => new DirectShare("stunts/" + a.StuntId, a.Stunt.CreatorId, a.PlayerId, a.GrantedById)).ToListAsync(ct),
    ];

    /// <summary>
    /// Custom entries with no recorded creator (made before creators were
    /// recorded, or seeded). Every player has them without a share, so the page
    /// says so rather than leave them out.
    /// </summary>
    private async Task<object> OpenToAll(CancellationToken ct) => new
    {
        skills = await db.Skills.Where(s => !s.IsCanonical && s.CreatorId == null).OrderBy(s => s.Name).Select(s => new { s.Id, s.Name }).ToListAsync(ct),
        jutsu = await db.Jutsu.Where(j => !j.IsCanonical && j.CreatorId == null).OrderBy(j => j.Name).Select(j => new { j.Id, j.Name }).ToListAsync(ct),
    };

    [HttpPost("requests")]
    public async Task<IActionResult> Ask([FromBody] FriendRequestBody body, CancellationToken ct)
    {
        var me = Me.Id;
        if (FriendCodes.Parse(body.Code) is not { } code)
            return BadRequest(new { message = $"A friend code is {FriendCodes.Length} digits." });
        if (code == Me.FriendCode) return Rule("own-code", "That's your own code.");
        if (guard.IsBlocked(me))
            return Rule("too-many-codes", "Too many codes that belong to no one. Try again in an hour.");

        var other = await db.Users.Where(u => u.FriendCode == code && !u.IsDisabled).Select(u => u.Id).FirstOrDefaultAsync(ct);
        if (other is null)
        {
            guard.Miss(me);
            return Rule("unknown-code", "No player has that code.");
        }

        var (a, b) = FriendshipEntity.Pair(me, other);
        if (await Existing() is { } existing) return await Answer(existing);

        var row = new FriendshipEntity { UserAId = a, UserBId = b, RequestedById = me, CreatedAt = DateTimeOffset.UtcNow };
        db.Friendships.Add(row);
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException) // they asked at the same moment: the pair is unique
        {
            db.Entry(row).State = EntityState.Detached;
            if (await Existing() is { } crossed) return await Answer(crossed);
            throw;
        }
        return Ok(new { status = "requested" });

        Task<FriendshipEntity?> Existing() => db.Friendships.FirstOrDefaultAsync(f => f.UserAId == a && f.UserBId == b, ct);

        async Task<IActionResult> Answer(FriendshipEntity f)
        {
            if (f.Accepted) return Rule("already-friends", "You're already friends.");
            if (f.RequestedById == me) return Rule("request-pending", "You've already sent them a request.");
            f.Accepted = true; // both asked
            await db.SaveChangesAsync(ct);
            return Ok(new { status = "friends" });
        }
    }

    /// <summary>A pending request to or from me.</summary>
    private Task<FriendshipEntity?> Pending(int id, CancellationToken ct)
    {
        var me = Me.Id;
        return db.Friendships.FirstOrDefaultAsync(f => f.Id == id && !f.Accepted && (f.UserAId == me || f.UserBId == me), ct);
    }

    private NotFoundObjectResult NoRequest() => NotFound(new { message = "That friend request is no longer there." });

    [HttpPost("requests/{id:int}/accept")]
    public async Task<IActionResult> Accept(int id, CancellationToken ct)
    {
        // My own request isn't mine to accept
        if (await Pending(id, ct) is not { } f || f.RequestedById == Me.Id) return NoRequest();
        f.Accepted = true;
        await db.SaveChangesAsync(ct);
        return Ok(new { status = "friends" });
    }

    [HttpDelete("requests/{id:int}")]
    public async Task<IActionResult> Drop(int id, CancellationToken ct)
    {
        if (await Pending(id, ct) is not { } f) return NoRequest();
        db.Friendships.Remove(f);
        await db.SaveChangesAsync(ct);
        return NoContent();
    }

    [HttpDelete("friends/{userId}")]
    public async Task<IActionResult> Unfriend(string userId, CancellationToken ct)
    {
        var (a, b) = FriendshipEntity.Pair(Me.Id, userId);
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        if (await db.Friendships.Where(f => f.UserAId == a && f.UserBId == b && f.Accepted).ExecuteDeleteAsync(ct) == 0)
            return NotFriends();
        await Sharing.EndAllBetween(db, a, b, ct);
        await tx.CommitAsync(ct);
        return NoContent();
    }

    private ConflictObjectResult NotFriends() => Rule("not-friends", "You're not friends with that player.");

    // ── Shares ──────────────────────────────────────────────────────────────

    [HttpGet("friends/{userId}/shares")]
    public async Task<IActionResult> Shares(string userId, CancellationToken ct)
    {
        if (!await Sharing.AreFriends(db, Me.Id, userId, ct)) return NotFriends();
        return Ok(new { mine = await SharedBy(Me.Id, userId, true, ct), theirs = await SharedBy(userId, Me.Id, false, ct) });
    }

    /// <summary>
    /// What <paramref name="owner"/> shares with <paramref name="player"/>.
    /// With <paramref name="all"/>, their own things only, unshared ones too, to
    /// pick from; without, also what they passed on from someone else.
    /// </summary>
    private async Task<object> SharedBy(string owner, string player, bool all, CancellationToken ct)
    {
        var characters = await db.Characters.AsNoTracking()
            .Where(c => c.OwnerId == owner || (!all && c.Access.Any(a => a.PlayerId == player && a.GrantedById == owner))).OrderBy(c => c.Name)
            .Select(c => new { c.Id, c.Name, Shared = c.Access.Any(a => a.PlayerId == player) }).ToListAsync(ct);
        var open = characters.Where(c => c.Shared).Select(c => c.Id).ToList();

        // Custom skills and jutsu on the shared sheets, whoever made them
        var skillVia = (await db.CharacterSkills.AsNoTracking()
            .Where(cs => open.Contains(cs.CharacterId) && !cs.Skill.IsCanonical)
            .Select(cs => new { Id = cs.SkillId, cs.Skill.Name, Via = cs.Character.Name }).ToListAsync(ct)).ToLookup(x => x.Id);
        var jutsuVia = (await db.CharacterJutsu.AsNoTracking()
            .Where(cj => open.Contains(cj.CharacterId) && !cj.Jutsu.IsCanonical)
            .Select(cj => new { Id = cj.JutsuId, cj.Jutsu.Name, Via = cj.Character.Name }).ToListAsync(ct)).ToLookup(x => x.Id);

        var skills = await db.Skills.AsNoTracking().Where(s => !s.IsCanonical && (s.CreatorId == owner
                || (!all && db.SkillAccess.Any(a => a.SkillId == s.Id && a.PlayerId == player && a.GrantedById == owner))))
            .Select(s => new Share(s.Id, s.Name, db.SkillAccess.Any(a => a.SkillId == s.Id && a.PlayerId == player))).ToListAsync(ct);
        var jutsu = await db.Jutsu.AsNoTracking().Where(j => !j.IsCanonical && (j.CreatorId == owner
                || (!all && j.Access.Any(a => a.PlayerId == player && a.GrantedById == owner))))
            .Select(j => new Share(j.Id, j.Name, j.Access.Any(a => a.PlayerId == player))).ToListAsync(ct);
        var stunts = await db.Stunts.AsNoTracking().Where(s => !s.IsCanonical && (s.CreatorId == owner
                || (!all && s.Access.Any(a => a.PlayerId == player && a.GrantedById == owner))))
            .Select(s => new Share(s.Id, s.Name, s.Access.Any(a => a.PlayerId == player))).ToListAsync(ct);

        return new
        {
            characters = characters.Where(c => all || c.Shared),
            skills = Merge(skills, skillVia.Select(g => (g.Key, g.First().Name, g.Select(x => x.Via).ToList()))),
            jutsu = Merge(jutsu, jutsuVia.Select(g => (g.Key, g.First().Name, g.Select(x => x.Via).ToList()))),
            stunts = Merge(stunts, []),
        };

        // `mine`: only my own things can be toggled, so others' appear just in the friend's `theirs`
        List<Share> Merge(List<Share> owned, IEnumerable<(int Id, string Name, List<string> Via)> onSheets)
        {
            var byId = owned.ToDictionary(s => s.Id);
            foreach (var (id, name, via) in onSheets)
                if (byId.TryGetValue(id, out var s)) byId[id] = s with { Via = via };
                else if (!all) byId[id] = new Share(id, name, false) { Via = via };
            return byId.Values.Where(s => all || s.Shared || s.Via.Count > 0).OrderBy(s => s.Name).ToList();
        }
    }

    private sealed record Share(int Id, string Name, bool Shared)
    {
        /// <summary>Shared characters whose sheet has it.</summary>
        public List<string> Via { get; init; } = [];
    }

    [HttpPut("friends/{userId}/shares/{kind}/{itemId}")]
    public Task<IActionResult> Give(string userId, string kind, string itemId, CancellationToken ct) => Set(userId, kind, itemId, true, ct);

    [HttpDelete("friends/{userId}/shares/{kind}/{itemId}")]
    public Task<IActionResult> Take(string userId, string kind, string itemId, CancellationToken ct) => Set(userId, kind, itemId, false, ct);

    /// <summary>Gives or takes away one of my things; doing it twice changes nothing.</summary>
    private async Task<IActionResult> Set(string friend, string kind, string itemId, bool give, CancellationToken ct)
    {
        var me = Me.Id;
        if (!await Sharing.AreFriends(db, me, friend, ct)) return NotFriends();

        var now = DateTimeOffset.UtcNow;
        _ = int.TryParse(itemId, out var id);
        bool mine;
        IQueryable<IAccessGrant> held; // the friend's grants of it, whoever gave them
        Func<object> make;
        switch (kind)
        {
            case "characters":
                mine = await db.Characters.AnyAsync(c => c.Id == itemId && c.OwnerId == me, ct);
                held = db.CharacterAccess.Where(a => a.CharacterId == itemId && a.PlayerId == friend);
                make = () => new CharacterAccessEntity { CharacterId = itemId, PlayerId = friend, GrantedById = me, GrantedAt = now };
                break;
            case "skills":
                mine = await db.Skills.AnyAsync(s => s.Id == id && s.CreatorId == me && !s.IsCanonical, ct);
                held = db.SkillAccess.Where(a => a.SkillId == id && a.PlayerId == friend);
                make = () => new SkillAccessEntity { SkillId = id, PlayerId = friend, GrantedById = me, GrantedAt = now };
                break;
            case "jutsu":
                mine = await db.Jutsu.AnyAsync(j => j.Id == id && j.CreatorId == me && !j.IsCanonical, ct);
                held = db.JutsuAccess.Where(a => a.JutsuId == id && a.PlayerId == friend);
                make = () => new JutsuAccessEntity { JutsuId = id, PlayerId = friend, GrantedById = me, GrantedAt = now };
                break;
            case "stunts":
                mine = await db.Stunts.AnyAsync(s => s.Id == id && s.CreatorId == me && !s.IsCanonical, ct);
                held = db.StuntAccess.Where(a => a.StuntId == id && a.PlayerId == friend);
                make = () => new StuntAccessEntity { StuntId = id, PlayerId = friend, GrantedById = me, GrantedAt = now };
                break;
            default:
                return NotFound(new { message = $"Can't share '{kind}'." });
        }
        // The same answer whether it doesn't exist or is someone else's
        if (!mine) return NotFound(new { message = "That isn't one of yours to share." });

        var grants = await held.ToListAsync(ct);
        if (!give) await Sharing.Revoke(db, grants, ct);
        else if (grants.All(g => g.GrantedById != me))
        {
            db.Add(make());
            await db.SaveChangesAsync(ct);
        }
        return NoContent();
    }
}

public sealed record FriendRequestBody
{
    public string? Code { get; init; }
}
