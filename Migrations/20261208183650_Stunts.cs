using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace mfdWeb.Migrations
{
    /// <inheritdoc />
    public partial class Stunts : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "Stunts",
                columns: table => new
                {
                    Id = table.Column<int>(type: "INTEGER", nullable: false)
                        .Annotation("Sqlite:Autoincrement", true),
                    Name = table.Column<string>(type: "TEXT", maxLength: 200, nullable: false),
                    Description = table.Column<string>(type: "TEXT", nullable: true),
                    Category = table.Column<string>(type: "TEXT", maxLength: 50, nullable: false),
                    XpCost = table.Column<int>(type: "INTEGER", nullable: false),
                    PrerequisitesJson = table.Column<string>(type: "TEXT", nullable: false),
                    EffectJson = table.Column<string>(type: "TEXT", nullable: false),
                    EffectText = table.Column<string>(type: "TEXT", nullable: true),
                    Notes = table.Column<string>(type: "TEXT", nullable: true),
                    TagsJson = table.Column<string>(type: "TEXT", nullable: false),
                    IsCanonical = table.Column<bool>(type: "INTEGER", nullable: false),
                    CreatorId = table.Column<string>(type: "TEXT", maxLength: 64, nullable: true),
                    UpdatedAt = table.Column<DateTimeOffset>(type: "TEXT", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Stunts", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "StuntAccess",
                columns: table => new
                {
                    StuntId = table.Column<int>(type: "INTEGER", nullable: false),
                    PlayerId = table.Column<string>(type: "TEXT", maxLength: 64, nullable: false),
                    GrantedAt = table.Column<DateTimeOffset>(type: "TEXT", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StuntAccess", x => new { x.StuntId, x.PlayerId });
                    table.ForeignKey(
                        name: "FK_StuntAccess_Stunts_StuntId",
                        column: x => x.StuntId,
                        principalTable: "Stunts",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_StuntAccess_PlayerId",
                table: "StuntAccess",
                column: "PlayerId");

            migrationBuilder.CreateIndex(
                name: "IX_Stunts_IsCanonical",
                table: "Stunts",
                column: "IsCanonical");

            migrationBuilder.CreateIndex(
                name: "IX_Stunts_Name",
                table: "Stunts",
                column: "Name",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "StuntAccess");

            migrationBuilder.DropTable(
                name: "Stunts");
        }
    }
}
