using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace mfdWeb.Migrations
{
    /// <inheritdoc />
    public partial class AddTagsJson : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "TagsJson",
                table: "Skills",
                type: "TEXT",
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "TagsJson",
                table: "Jutsu",
                type: "TEXT",
                nullable: false,
                defaultValue: "");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "TagsJson",
                table: "Skills");

            migrationBuilder.DropColumn(
                name: "TagsJson",
                table: "Jutsu");
        }
    }
}
