using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace mfdWeb.Migrations
{
    /// <inheritdoc />
    public partial class AccessGrantors : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "GrantedById",
                table: "StuntAccess",
                type: "TEXT",
                maxLength: 64,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "GrantedById",
                table: "SkillAccess",
                type: "TEXT",
                maxLength: 64,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "GrantedById",
                table: "JutsuAccess",
                type: "TEXT",
                maxLength: 64,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "GrantedById",
                table: "ItemAccess",
                type: "TEXT",
                maxLength: 64,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "GrantedById",
                table: "CharacterAccess",
                type: "TEXT",
                maxLength: 64,
                nullable: false,
                defaultValue: "");

            // Until now only owners gave access (creators got their own row), so
            // existing grants are the owner's. No owner on record: the player's own.
            migrationBuilder.Sql("UPDATE CharacterAccess SET GrantedById = COALESCE((SELECT o.OwnerId FROM Characters o WHERE o.Id = CharacterAccess.CharacterId), PlayerId)");
            migrationBuilder.Sql("UPDATE SkillAccess SET GrantedById = COALESCE((SELECT o.CreatorId FROM Skills o WHERE o.Id = SkillAccess.SkillId), PlayerId)");
            migrationBuilder.Sql("UPDATE JutsuAccess SET GrantedById = COALESCE((SELECT o.CreatorId FROM Jutsu o WHERE o.Id = JutsuAccess.JutsuId), PlayerId)");
            migrationBuilder.Sql("UPDATE StuntAccess SET GrantedById = COALESCE((SELECT o.CreatorId FROM Stunts o WHERE o.Id = StuntAccess.StuntId), PlayerId)");
            migrationBuilder.Sql("UPDATE ItemAccess SET GrantedById = COALESCE((SELECT o.CreatorId FROM Items o WHERE o.Id = ItemAccess.ItemId), PlayerId)");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "GrantedById",
                table: "StuntAccess");

            migrationBuilder.DropColumn(
                name: "GrantedById",
                table: "SkillAccess");

            migrationBuilder.DropColumn(
                name: "GrantedById",
                table: "JutsuAccess");

            migrationBuilder.DropColumn(
                name: "GrantedById",
                table: "ItemAccess");

            migrationBuilder.DropColumn(
                name: "GrantedById",
                table: "CharacterAccess");
        }
    }
}
