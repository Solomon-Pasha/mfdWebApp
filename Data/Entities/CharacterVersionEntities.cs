// ---------------------------------------------------------------------------
// CharacterVersionEntities.cs
// Git-style version history for character sheets.
//
// CharacterVersionEntity — one immutable snapshot per save: the full sheet
//   (Character model incl. skills) plus the known jutsu, as JSON. Records
//   its parent version, the branch it was saved on, author and message.
//   Snapshots are never edited after insert.
// CharacterBranchEntity  — a named pointer to a head version, like a git
//   branch. "main" is created with the first version and cannot be deleted.
//
// The live CharacterEntity row (plus its CharacterSkills / CharacterJutsu
// rows) is always the head of CharacterEntity.ActiveBranch, so combat and
// the sheet pages keep reading the live row. Switching branch in the
// editor checks that branch out: its head is copied into the live row and
// it becomes the active sheet combat uses. See CharacterVersionsController.
// ---------------------------------------------------------------------------

namespace FatedToDie.Data;

public sealed class CharacterVersionEntity
{
    public required string Id { get; set; }
    public required string CharacterId { get; set; }

    /// <summary>1, 2, 3… per character, in save order (used for ordering;
    /// SQLite can't ORDER BY a DateTimeOffset).</summary>
    public int Number { get; set; }

    /// <summary>Branch the version was saved on (kept even if the branch is
    /// later deleted).</summary>
    public required string BranchName { get; set; }

    /// <summary>Previous version in the chain; null for the first version.</summary>
    public string? ParentVersionId { get; set; }

    public string? Message { get; set; }
    public required string AuthorId { get; set; }
    public required DateTimeOffset CreatedAt { get; set; }

    /// <summary>JSON of <c>CharacterSnapshot</c> (sheet + jutsu).</summary>
    public required string SnapshotJson { get; set; }

    /// <summary>SHA-256 of the snapshot with timestamps blanked, so a save
    /// that changed nothing can be detected without parsing JSON.</summary>
    public required string ContentHash { get; set; }

    public CharacterEntity Character { get; set; } = null!;
}

public sealed class CharacterBranchEntity
{
    public required string CharacterId { get; set; }
    public required string Name { get; set; }
    public required string HeadVersionId { get; set; }

    /// <summary>The version this branch was created from (null for main).</summary>
    public string? BaseVersionId { get; set; }

    public required string CreatedBy { get; set; }
    public required DateTimeOffset CreatedAt { get; set; }

    public CharacterEntity Character { get; set; } = null!;
}
