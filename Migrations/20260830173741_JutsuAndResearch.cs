using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace mfdWeb.Migrations
{
    /// <inheritdoc />
    public partial class JutsuAndResearch : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "BasedOnJutsuId",
                table: "Jutsu",
                type: "INTEGER",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "CpPerLevelJson",
                table: "Jutsu",
                type: "TEXT",
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<int>(
                name: "Element",
                table: "Jutsu",
                type: "INTEGER",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<bool>(
                name: "IsResearched",
                table: "Jutsu",
                type: "INTEGER",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string>(
                name: "StrainPerLevelJson",
                table: "Jutsu",
                type: "TEXT",
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<int>(
                name: "Type",
                table: "Jutsu",
                type: "INTEGER",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.CreateTable(
                name: "CharacterJutsu",
                columns: table => new
                {
                    CharacterId = table.Column<string>(type: "TEXT", maxLength: 64, nullable: false),
                    JutsuId = table.Column<int>(type: "INTEGER", nullable: false),
                    Level = table.Column<int>(type: "INTEGER", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_CharacterJutsu", x => new { x.CharacterId, x.JutsuId });
                    table.ForeignKey(
                        name: "FK_CharacterJutsu_Characters_CharacterId",
                        column: x => x.CharacterId,
                        principalTable: "Characters",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_CharacterJutsu_Jutsu_JutsuId",
                        column: x => x.JutsuId,
                        principalTable: "Jutsu",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "TechHackingProjects",
                columns: table => new
                {
                    Id = table.Column<int>(type: "INTEGER", nullable: false)
                        .Annotation("Sqlite:Autoincrement", true),
                    CharacterId = table.Column<string>(type: "TEXT", maxLength: 64, nullable: false),
                    ProjectName = table.Column<string>(type: "TEXT", maxLength: 200, nullable: false),
                    SpecJson = table.Column<string>(type: "TEXT", nullable: false),
                    Element = table.Column<int>(type: "INTEGER", nullable: false),
                    JutsuType = table.Column<int>(type: "INTEGER", nullable: false),
                    IsTweak = table.Column<bool>(type: "INTEGER", nullable: false),
                    BasedOnJutsuId = table.Column<int>(type: "INTEGER", nullable: true),
                    CurrentTn = table.Column<int>(type: "INTEGER", nullable: false),
                    OriginalTn = table.Column<int>(type: "INTEGER", nullable: false),
                    CompletionTarget = table.Column<int>(type: "INTEGER", nullable: false),
                    CompletionProgress = table.Column<int>(type: "INTEGER", nullable: false),
                    RefinementProgress = table.Column<int>(type: "INTEGER", nullable: false),
                    PostCompletionDaysUsed = table.Column<int>(type: "INTEGER", nullable: false),
                    Status = table.Column<int>(type: "INTEGER", nullable: false),
                    DefaultPolicy = table.Column<int>(type: "INTEGER", nullable: false),
                    CreatedAt = table.Column<DateTimeOffset>(type: "TEXT", nullable: false),
                    UpdatedAt = table.Column<DateTimeOffset>(type: "TEXT", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_TechHackingProjects", x => x.Id);
                    table.ForeignKey(
                        name: "FK_TechHackingProjects_Characters_CharacterId",
                        column: x => x.CharacterId,
                        principalTable: "Characters",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "TechHackingDays",
                columns: table => new
                {
                    Id = table.Column<int>(type: "INTEGER", nullable: false)
                        .Annotation("Sqlite:Autoincrement", true),
                    ProjectId = table.Column<int>(type: "INTEGER", nullable: false),
                    DayNumber = table.Column<int>(type: "INTEGER", nullable: false),
                    CharacterBaseScore = table.Column<int>(type: "INTEGER", nullable: false),
                    ElementBonus = table.Column<int>(type: "INTEGER", nullable: false),
                    CharacterDiceResult = table.Column<int>(type: "INTEGER", nullable: false),
                    CharacterTotal = table.Column<int>(type: "INTEGER", nullable: false),
                    TnAtRoll = table.Column<int>(type: "INTEGER", nullable: false),
                    TnDiceResult = table.Column<int>(type: "INTEGER", nullable: false),
                    TnTotal = table.Column<int>(type: "INTEGER", nullable: false),
                    RawShifts = table.Column<int>(type: "INTEGER", nullable: false),
                    UsableShifts = table.Column<int>(type: "INTEGER", nullable: false),
                    PolicyUsed = table.Column<int>(type: "INTEGER", nullable: false),
                    WasPlayerOverride = table.Column<bool>(type: "INTEGER", nullable: false),
                    CompletionBought = table.Column<int>(type: "INTEGER", nullable: false),
                    RefinementBought = table.Column<int>(type: "INTEGER", nullable: false),
                    WasFailure = table.Column<bool>(type: "INTEGER", nullable: false),
                    FlawName = table.Column<string>(type: "TEXT", maxLength: 200, nullable: true),
                    FlawDescription = table.Column<string>(type: "TEXT", nullable: true),
                    TnReductionFromFlaw = table.Column<int>(type: "INTEGER", nullable: false),
                    ResolvedAt = table.Column<DateTimeOffset>(type: "TEXT", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_TechHackingDays", x => x.Id);
                    table.ForeignKey(
                        name: "FK_TechHackingDays_TechHackingProjects_ProjectId",
                        column: x => x.ProjectId,
                        principalTable: "TechHackingProjects",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_Jutsu_BasedOnJutsuId",
                table: "Jutsu",
                column: "BasedOnJutsuId");

            migrationBuilder.CreateIndex(
                name: "IX_Jutsu_Element",
                table: "Jutsu",
                column: "Element");

            migrationBuilder.CreateIndex(
                name: "IX_CharacterJutsu_CharacterId_JutsuId",
                table: "CharacterJutsu",
                columns: new[] { "CharacterId", "JutsuId" });

            migrationBuilder.CreateIndex(
                name: "IX_CharacterJutsu_JutsuId",
                table: "CharacterJutsu",
                column: "JutsuId");

            migrationBuilder.CreateIndex(
                name: "IX_TechHackingDays_ProjectId",
                table: "TechHackingDays",
                column: "ProjectId");

            migrationBuilder.CreateIndex(
                name: "IX_TechHackingProjects_CharacterId",
                table: "TechHackingProjects",
                column: "CharacterId");

            migrationBuilder.CreateIndex(
                name: "IX_TechHackingProjects_Status",
                table: "TechHackingProjects",
                column: "Status");

            migrationBuilder.AddForeignKey(
                name: "FK_Jutsu_Jutsu_BasedOnJutsuId",
                table: "Jutsu",
                column: "BasedOnJutsuId",
                principalTable: "Jutsu",
                principalColumn: "Id",
                onDelete: ReferentialAction.SetNull);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_Jutsu_Jutsu_BasedOnJutsuId",
                table: "Jutsu");

            migrationBuilder.DropTable(
                name: "CharacterJutsu");

            migrationBuilder.DropTable(
                name: "TechHackingDays");

            migrationBuilder.DropTable(
                name: "TechHackingProjects");

            migrationBuilder.DropIndex(
                name: "IX_Jutsu_BasedOnJutsuId",
                table: "Jutsu");

            migrationBuilder.DropIndex(
                name: "IX_Jutsu_Element",
                table: "Jutsu");

            migrationBuilder.DropColumn(
                name: "BasedOnJutsuId",
                table: "Jutsu");

            migrationBuilder.DropColumn(
                name: "CpPerLevelJson",
                table: "Jutsu");

            migrationBuilder.DropColumn(
                name: "Element",
                table: "Jutsu");

            migrationBuilder.DropColumn(
                name: "IsResearched",
                table: "Jutsu");

            migrationBuilder.DropColumn(
                name: "StrainPerLevelJson",
                table: "Jutsu");

            migrationBuilder.DropColumn(
                name: "Type",
                table: "Jutsu");
        }
    }
}
