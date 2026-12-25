using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace mfdWeb.Migrations
{
    /// <inheritdoc />
    public partial class AccessGrantorKey : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropPrimaryKey(
                name: "PK_StuntAccess",
                table: "StuntAccess");

            migrationBuilder.DropPrimaryKey(
                name: "PK_SkillAccess",
                table: "SkillAccess");

            migrationBuilder.DropPrimaryKey(
                name: "PK_JutsuAccess",
                table: "JutsuAccess");

            migrationBuilder.DropPrimaryKey(
                name: "PK_ItemAccess",
                table: "ItemAccess");

            migrationBuilder.DropPrimaryKey(
                name: "PK_CharacterAccess",
                table: "CharacterAccess");

            migrationBuilder.AddPrimaryKey(
                name: "PK_StuntAccess",
                table: "StuntAccess",
                columns: new[] { "StuntId", "PlayerId", "GrantedById" });

            migrationBuilder.AddPrimaryKey(
                name: "PK_SkillAccess",
                table: "SkillAccess",
                columns: new[] { "SkillId", "PlayerId", "GrantedById" });

            migrationBuilder.AddPrimaryKey(
                name: "PK_JutsuAccess",
                table: "JutsuAccess",
                columns: new[] { "JutsuId", "PlayerId", "GrantedById" });

            migrationBuilder.AddPrimaryKey(
                name: "PK_ItemAccess",
                table: "ItemAccess",
                columns: new[] { "ItemId", "PlayerId", "GrantedById" });

            migrationBuilder.AddPrimaryKey(
                name: "PK_CharacterAccess",
                table: "CharacterAccess",
                columns: new[] { "CharacterId", "PlayerId", "GrantedById" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // One row per player again: keep the first of each
            migrationBuilder.Sql("DELETE FROM CharacterAccess WHERE rowid NOT IN (SELECT MIN(rowid) FROM CharacterAccess GROUP BY CharacterId, PlayerId)");
            migrationBuilder.Sql("DELETE FROM SkillAccess WHERE rowid NOT IN (SELECT MIN(rowid) FROM SkillAccess GROUP BY SkillId, PlayerId)");
            migrationBuilder.Sql("DELETE FROM JutsuAccess WHERE rowid NOT IN (SELECT MIN(rowid) FROM JutsuAccess GROUP BY JutsuId, PlayerId)");
            migrationBuilder.Sql("DELETE FROM StuntAccess WHERE rowid NOT IN (SELECT MIN(rowid) FROM StuntAccess GROUP BY StuntId, PlayerId)");
            migrationBuilder.Sql("DELETE FROM ItemAccess WHERE rowid NOT IN (SELECT MIN(rowid) FROM ItemAccess GROUP BY ItemId, PlayerId)");

            migrationBuilder.DropPrimaryKey(
                name: "PK_StuntAccess",
                table: "StuntAccess");

            migrationBuilder.DropPrimaryKey(
                name: "PK_SkillAccess",
                table: "SkillAccess");

            migrationBuilder.DropPrimaryKey(
                name: "PK_JutsuAccess",
                table: "JutsuAccess");

            migrationBuilder.DropPrimaryKey(
                name: "PK_ItemAccess",
                table: "ItemAccess");

            migrationBuilder.DropPrimaryKey(
                name: "PK_CharacterAccess",
                table: "CharacterAccess");

            migrationBuilder.AddPrimaryKey(
                name: "PK_StuntAccess",
                table: "StuntAccess",
                columns: new[] { "StuntId", "PlayerId" });

            migrationBuilder.AddPrimaryKey(
                name: "PK_SkillAccess",
                table: "SkillAccess",
                columns: new[] { "SkillId", "PlayerId" });

            migrationBuilder.AddPrimaryKey(
                name: "PK_JutsuAccess",
                table: "JutsuAccess",
                columns: new[] { "JutsuId", "PlayerId" });

            migrationBuilder.AddPrimaryKey(
                name: "PK_ItemAccess",
                table: "ItemAccess",
                columns: new[] { "ItemId", "PlayerId" });

            migrationBuilder.AddPrimaryKey(
                name: "PK_CharacterAccess",
                table: "CharacterAccess",
                columns: new[] { "CharacterId", "PlayerId" });
        }
    }
}
