// ---------------------------------------------------------------------------
// FatedToDieDbContext.cs
// EF Core context. SQLite-backed; see Program.cs for connection setup.
// ---------------------------------------------------------------------------

using Microsoft.EntityFrameworkCore;

namespace FatedToDie.Data;

public sealed class FatedToDieDbContext : DbContext
{
    public FatedToDieDbContext(DbContextOptions<FatedToDieDbContext> options)
        : base(options)
    {
    }

    public DbSet<CharacterEntity> Characters => Set<CharacterEntity>();
    public DbSet<CharacterVersionEntity> CharacterVersions => Set<CharacterVersionEntity>();
    public DbSet<CharacterBranchEntity> CharacterBranches => Set<CharacterBranchEntity>();
    public DbSet<SkillEntity> Skills => Set<SkillEntity>();
    public DbSet<CharacterSkillEntity> CharacterSkills => Set<CharacterSkillEntity>();
    public DbSet<JutsuEntity> Jutsu => Set<JutsuEntity>();
    public DbSet<CharacterJutsuEntity> CharacterJutsu => Set<CharacterJutsuEntity>();
    public DbSet<CharacterAccessEntity> CharacterAccess => Set<CharacterAccessEntity>();
    public DbSet<JutsuAccessEntity> JutsuAccess => Set<JutsuAccessEntity>();
    public DbSet<SkillAccessEntity> SkillAccess => Set<SkillAccessEntity>();
    public DbSet<StuntEntity> Stunts => Set<StuntEntity>();
    public DbSet<StuntAccessEntity> StuntAccess => Set<StuntAccessEntity>();
    public DbSet<ItemEntity> Items => Set<ItemEntity>();
    public DbSet<ItemAccessEntity> ItemAccess => Set<ItemAccessEntity>();
    public DbSet<TechHackingProjectEntity> TechHackingProjects => Set<TechHackingProjectEntity>();
    public DbSet<TechHackingDayEntity> TechHackingDays => Set<TechHackingDayEntity>();
    public DbSet<UserEntity> Users => Set<UserEntity>();
    public DbSet<SessionEntity> Sessions => Set<SessionEntity>();
    public DbSet<FriendshipEntity> Friendships => Set<FriendshipEntity>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        // ----------------------------------------------------------------
        // Characters
        // ----------------------------------------------------------------
        modelBuilder.Entity<CharacterEntity>(entity =>
        {
            entity.HasKey(c => c.Id);
            entity.Property(c => c.Id).HasMaxLength(64);
            entity.Property(c => c.OwnerId).HasMaxLength(64).IsRequired();
            entity.Property(c => c.Name).HasMaxLength(200).IsRequired();
            entity.Property(c => c.DataJson).IsRequired();

            entity.Property(c => c.ActiveBranch).HasMaxLength(64).HasDefaultValue("main");

            entity.HasIndex(c => c.OwnerId);

            entity.HasMany(c => c.CharacterSkills)
                  .WithOne(cs => cs.Character)
                  .HasForeignKey(cs => cs.CharacterId)
                  .OnDelete(DeleteBehavior.Cascade);

            entity.HasMany(c => c.CharacterJutsu)
                  .WithOne(cj => cj.Character)
                  .HasForeignKey(cj => cj.CharacterId)
                  .OnDelete(DeleteBehavior.Cascade);

            entity.HasMany<TechHackingProjectEntity>()
                  .WithOne(p => p.Character)
                  .HasForeignKey(p => p.CharacterId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // ----------------------------------------------------------------
        // Character version history (snapshots + branch pointers)
        // ----------------------------------------------------------------
        modelBuilder.Entity<CharacterVersionEntity>(entity =>
        {
            entity.HasKey(v => v.Id);
            entity.Property(v => v.Id).HasMaxLength(64);
            entity.Property(v => v.CharacterId).HasMaxLength(64).IsRequired();
            entity.Property(v => v.BranchName).HasMaxLength(64).IsRequired();
            entity.Property(v => v.ParentVersionId).HasMaxLength(64);
            entity.Property(v => v.Message).HasMaxLength(500);
            entity.Property(v => v.AuthorId).HasMaxLength(64).IsRequired();
            entity.Property(v => v.SnapshotJson).IsRequired();
            entity.Property(v => v.ContentHash).HasMaxLength(64).IsRequired();

            entity.HasOne(v => v.Character)
                  .WithMany()
                  .HasForeignKey(v => v.CharacterId)
                  .OnDelete(DeleteBehavior.Cascade);

            entity.HasIndex(v => new { v.CharacterId, v.Number }).IsUnique();
        });

        modelBuilder.Entity<CharacterBranchEntity>(entity =>
        {
            entity.HasKey(b => new { b.CharacterId, b.Name });
            entity.Property(b => b.CharacterId).HasMaxLength(64);
            entity.Property(b => b.Name).HasMaxLength(64);
            entity.Property(b => b.HeadVersionId).HasMaxLength(64).IsRequired();
            entity.Property(b => b.BaseVersionId).HasMaxLength(64);
            entity.Property(b => b.CreatedBy).HasMaxLength(64).IsRequired();

            entity.HasOne(b => b.Character)
                  .WithMany()
                  .HasForeignKey(b => b.CharacterId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // ----------------------------------------------------------------
        // Skills (reference table)
        // ----------------------------------------------------------------
        modelBuilder.Entity<SkillEntity>(entity =>
        {
            entity.HasKey(s => s.Id);
            entity.Property(s => s.Id).ValueGeneratedOnAdd();
            entity.Property(s => s.Name).HasMaxLength(100).IsRequired();
            entity.Property(s => s.Category).HasMaxLength(50).IsRequired();
            entity.Property(s => s.Description).IsRequired();
            entity.Property(s => s.CreatorId).HasMaxLength(64);
            entity.HasIndex(s => s.Name).IsUnique();
            entity.HasIndex(s => s.IsCanonical);
        });

        // ----------------------------------------------------------------
        // CharacterSkills (join table)
        // ----------------------------------------------------------------
        modelBuilder.Entity<CharacterSkillEntity>(entity =>
        {
            entity.HasKey(cs => new { cs.CharacterId, cs.SkillId });
            entity.Property(cs => cs.CharacterId).HasMaxLength(64);
            entity.Property(cs => cs.Specialization).HasMaxLength(100);

            entity.HasOne(cs => cs.Skill)
                  .WithMany()
                  .HasForeignKey(cs => cs.SkillId)
                  .OnDelete(DeleteBehavior.Restrict);

            entity.HasIndex(cs => cs.SkillId);
        });

        // ----------------------------------------------------------------
        // Jutsu
        // ----------------------------------------------------------------
        modelBuilder.Entity<JutsuEntity>(entity =>
        {
            entity.HasKey(j => j.Id);
            entity.Property(j => j.Id).ValueGeneratedOnAdd();
            entity.Property(j => j.Name).HasMaxLength(200).IsRequired();
            entity.Property(j => j.StrainPerLevelJson).IsRequired();
            entity.Property(j => j.CpPerLevelJson).IsRequired();
            entity.Property(j => j.CreatorId).HasMaxLength(64);

            entity.HasOne(j => j.BasedOnJutsu)
                  .WithMany()
                  .HasForeignKey(j => j.BasedOnJutsuId)
                  .OnDelete(DeleteBehavior.SetNull)
                  .IsRequired(false);

            entity.HasMany(j => j.Access)
                  .WithOne(a => a.Jutsu)
                  .HasForeignKey(a => a.JutsuId)
                  .OnDelete(DeleteBehavior.Cascade);

            entity.HasIndex(j => j.Element);
            entity.HasIndex(j => j.IsCanonical);
        });

        // ----------------------------------------------------------------
        // Stunts (+ access). Bloodlines are stunts tagged stunt:Bloodline.
        // ----------------------------------------------------------------
        modelBuilder.Entity<StuntEntity>(entity =>
        {
            entity.HasKey(s => s.Id);
            entity.Property(s => s.Id).ValueGeneratedOnAdd();
            entity.Property(s => s.Name).HasMaxLength(200).IsRequired();
            entity.Property(s => s.Category).HasMaxLength(50).IsRequired();
            entity.Property(s => s.PrerequisitesJson).IsRequired();
            entity.Property(s => s.EffectJson).IsRequired();
            entity.Property(s => s.TagsJson).IsRequired();
            entity.Property(s => s.CreatorId).HasMaxLength(64);

            entity.HasMany(s => s.Access)
                  .WithOne(a => a.Stunt)
                  .HasForeignKey(a => a.StuntId)
                  .OnDelete(DeleteBehavior.Cascade);

            entity.HasIndex(s => s.Name).IsUnique();
            entity.HasIndex(s => s.IsCanonical);
        });

        modelBuilder.Entity<StuntAccessEntity>(entity =>
        {
            entity.HasKey(a => new { a.StuntId, a.PlayerId, a.GrantedById });
            entity.Property(a => a.PlayerId).HasMaxLength(64);
            entity.Property(a => a.GrantedById).HasMaxLength(64);
            entity.HasIndex(a => a.PlayerId);
        });

        // ----------------------------------------------------------------
        // Items (+ access). Inventories are in the sheet JSON.
        // ----------------------------------------------------------------
        modelBuilder.Entity<ItemEntity>(entity =>
        {
            entity.HasKey(i => i.Id);
            entity.Property(i => i.Id).ValueGeneratedOnAdd();
            entity.Property(i => i.Name).HasMaxLength(200).IsRequired();
            entity.Property(i => i.Category).HasMaxLength(50).IsRequired();
            entity.Property(i => i.CreatorId).HasMaxLength(64);

            entity.HasMany(i => i.Access)
                  .WithOne(a => a.Item)
                  .HasForeignKey(a => a.ItemId)
                  .OnDelete(DeleteBehavior.Cascade);

            entity.HasIndex(i => i.Name).IsUnique();
        });

        modelBuilder.Entity<ItemAccessEntity>(entity =>
        {
            entity.HasKey(a => new { a.ItemId, a.PlayerId, a.GrantedById });
            entity.Property(a => a.PlayerId).HasMaxLength(64);
            entity.Property(a => a.GrantedById).HasMaxLength(64);
            entity.HasIndex(a => a.PlayerId);
        });

        // ----------------------------------------------------------------
        // CharacterAccess (access control join table)
        // ----------------------------------------------------------------
        modelBuilder.Entity<CharacterAccessEntity>(entity =>
        {
            entity.HasKey(a => new { a.CharacterId, a.PlayerId, a.GrantedById });
            entity.Property(a => a.CharacterId).HasMaxLength(64);
            entity.Property(a => a.PlayerId).HasMaxLength(64);
            entity.Property(a => a.GrantedById).HasMaxLength(64);

            entity.HasOne(a => a.Character)
                  .WithMany(c => c.Access)
                  .HasForeignKey(a => a.CharacterId)
                  .OnDelete(DeleteBehavior.Cascade);

            entity.HasIndex(a => a.PlayerId);
        });

        // ----------------------------------------------------------------
        // JutsuAccess (access control join table)
        // ----------------------------------------------------------------
        modelBuilder.Entity<JutsuAccessEntity>(entity =>
        {
            entity.HasKey(a => new { a.JutsuId, a.PlayerId, a.GrantedById });
            entity.Property(a => a.PlayerId).HasMaxLength(64);
            entity.Property(a => a.GrantedById).HasMaxLength(64);

            entity.HasIndex(a => a.PlayerId);
        });

        // ----------------------------------------------------------------
        // SkillAccess (access control join table)
        // ----------------------------------------------------------------
        modelBuilder.Entity<SkillAccessEntity>(entity =>
        {
            entity.HasKey(a => new { a.SkillId, a.PlayerId, a.GrantedById });
            entity.Property(a => a.PlayerId).HasMaxLength(64);
            entity.Property(a => a.GrantedById).HasMaxLength(64);

            entity.HasOne(a => a.Skill)
                  .WithMany()
                  .HasForeignKey(a => a.SkillId)
                  .OnDelete(DeleteBehavior.Cascade);

            entity.HasIndex(a => a.PlayerId);
        });

        // ----------------------------------------------------------------
        // CharacterJutsu (join table)
        // ----------------------------------------------------------------
        modelBuilder.Entity<CharacterJutsuEntity>(entity =>
        {
            entity.HasKey(cj => new { cj.CharacterId, cj.JutsuId });
            entity.Property(cj => cj.CharacterId).HasMaxLength(64);

            entity.HasOne(cj => cj.Jutsu)
                  .WithMany(j => j.CharacterJutsu)
                  .HasForeignKey(cj => cj.JutsuId)
                  .OnDelete(DeleteBehavior.Restrict);

            // Index for the element bonus query: given a character and
            // element, find the max Level across their jutsu in that element.
            entity.HasIndex(cj => new { cj.CharacterId, cj.JutsuId });
        });

        // ----------------------------------------------------------------
        // TechHackingProject
        // ----------------------------------------------------------------
        modelBuilder.Entity<TechHackingProjectEntity>(entity =>
        {
            entity.HasKey(p => p.Id);
            entity.Property(p => p.Id).ValueGeneratedOnAdd();
            entity.Property(p => p.CharacterId).HasMaxLength(64).IsRequired();
            entity.Property(p => p.ProjectName).HasMaxLength(200).IsRequired();
            entity.Property(p => p.SpecJson).IsRequired();

            entity.HasIndex(p => p.CharacterId);
            entity.HasIndex(p => p.Status);

            entity.HasMany(p => p.Days)
                  .WithOne(d => d.Project)
                  .HasForeignKey(d => d.ProjectId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // ----------------------------------------------------------------
        // TechHackingDay
        // ----------------------------------------------------------------
        modelBuilder.Entity<TechHackingDayEntity>(entity =>
        {
            entity.HasKey(d => d.Id);
            entity.Property(d => d.Id).ValueGeneratedOnAdd();
            entity.Property(d => d.FlawName).HasMaxLength(200);

            entity.HasIndex(d => d.ProjectId);
        });

        // ----------------------------------------------------------------
        // Users
        // ----------------------------------------------------------------
        modelBuilder.Entity<UserEntity>(entity =>
        {
            entity.HasKey(u => u.Id);
            entity.Property(u => u.Id).HasMaxLength(64);
            entity.Property(u => u.Username).HasMaxLength(50).IsRequired();
            entity.Property(u => u.PasswordHash).IsRequired();

            // Usernames must be unique. Store and compare lowercase so
            // "Alice" and "alice" are treated as the same username.
            entity.HasIndex(u => u.Username).IsUnique();

            entity.Property(u => u.FriendCode).HasMaxLength(10);
            entity.HasIndex(u => u.FriendCode).IsUnique();

            entity.HasMany(u => u.Sessions)
                  .WithOne(s => s.User)
                  .HasForeignKey(s => s.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // ----------------------------------------------------------------
        // Friendships (and pending requests): one row per pair of users
        // ----------------------------------------------------------------
        modelBuilder.Entity<FriendshipEntity>(entity =>
        {
            entity.HasKey(f => f.Id);
            entity.Property(f => f.UserAId).HasMaxLength(64);
            entity.Property(f => f.UserBId).HasMaxLength(64);
            entity.Property(f => f.RequestedById).HasMaxLength(64).IsRequired();

            entity.HasOne(f => f.UserA).WithMany().HasForeignKey(f => f.UserAId).OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(f => f.UserB).WithMany().HasForeignKey(f => f.UserBId).OnDelete(DeleteBehavior.Cascade);

            entity.HasIndex(f => new { f.UserAId, f.UserBId }).IsUnique();
            entity.HasIndex(f => f.UserBId);
        });

        // ----------------------------------------------------------------
        // Sessions
        // ----------------------------------------------------------------
        modelBuilder.Entity<SessionEntity>(entity =>
        {
            entity.HasKey(s => s.Id);
            entity.Property(s => s.Id).HasMaxLength(64);
            entity.Property(s => s.UserId).HasMaxLength(64).IsRequired();

            entity.HasIndex(s => s.UserId);
            entity.HasIndex(s => s.ExpiresAt); // for cleanup queries
        });
    }
}
