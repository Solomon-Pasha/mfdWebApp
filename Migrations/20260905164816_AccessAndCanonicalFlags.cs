using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace mfdWeb.Migrations
{
    /// <inheritdoc />
    public partial class AccessAndCanonicalFlags : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "CreatorId",
                table: "Skills",
                type: "TEXT",
                maxLength: 64,
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "IsCanonical",
                table: "Skills",
                type: "INTEGER",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string>(
                name: "CreatorId",
                table: "Jutsu",
                type: "TEXT",
                maxLength: 64,
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "IsCanonical",
                table: "Jutsu",
                type: "INTEGER",
                nullable: false,
                defaultValue: false);

            migrationBuilder.CreateTable(
                name: "CharacterAccess",
                columns: table => new
                {
                    CharacterId = table.Column<string>(type: "TEXT", maxLength: 64, nullable: false),
                    PlayerId = table.Column<string>(type: "TEXT", maxLength: 64, nullable: false),
                    GrantedAt = table.Column<DateTimeOffset>(type: "TEXT", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_CharacterAccess", x => new { x.CharacterId, x.PlayerId });
                    table.ForeignKey(
                        name: "FK_CharacterAccess_Characters_CharacterId",
                        column: x => x.CharacterId,
                        principalTable: "Characters",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "JutsuAccess",
                columns: table => new
                {
                    JutsuId = table.Column<int>(type: "INTEGER", nullable: false),
                    PlayerId = table.Column<string>(type: "TEXT", maxLength: 64, nullable: false),
                    GrantedAt = table.Column<DateTimeOffset>(type: "TEXT", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_JutsuAccess", x => new { x.JutsuId, x.PlayerId });
                    table.ForeignKey(
                        name: "FK_JutsuAccess_Jutsu_JutsuId",
                        column: x => x.JutsuId,
                        principalTable: "Jutsu",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_Skills_IsCanonical",
                table: "Skills",
                column: "IsCanonical");

            migrationBuilder.CreateIndex(
                name: "IX_Jutsu_IsCanonical",
                table: "Jutsu",
                column: "IsCanonical");

            migrationBuilder.CreateIndex(
                name: "IX_CharacterAccess_PlayerId",
                table: "CharacterAccess",
                column: "PlayerId");

            migrationBuilder.CreateIndex(
                name: "IX_JutsuAccess_PlayerId",
                table: "JutsuAccess",
                column: "PlayerId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "CharacterAccess");

            migrationBuilder.DropTable(
                name: "JutsuAccess");

            migrationBuilder.DropIndex(
                name: "IX_Skills_IsCanonical",
                table: "Skills");

            migrationBuilder.DropIndex(
                name: "IX_Jutsu_IsCanonical",
                table: "Jutsu");

            migrationBuilder.DropColumn(
                name: "CreatorId",
                table: "Skills");

            migrationBuilder.DropColumn(
                name: "IsCanonical",
                table: "Skills");

            migrationBuilder.DropColumn(
                name: "CreatorId",
                table: "Jutsu");

            migrationBuilder.DropColumn(
                name: "IsCanonical",
                table: "Jutsu");
        }
    }
}
