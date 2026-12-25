using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace mfdWeb.Migrations
{
    /// <inheritdoc />
    public partial class ArmorItems : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "Ablative",
                table: "Items",
                type: "INTEGER",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<int>(
                name: "ArmorRating",
                table: "Items",
                type: "INTEGER",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<string>(
                name: "ArmorStops",
                table: "Items",
                type: "TEXT",
                nullable: false,
                defaultValue: "Physical");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "Ablative",
                table: "Items");

            migrationBuilder.DropColumn(
                name: "ArmorRating",
                table: "Items");

            migrationBuilder.DropColumn(
                name: "ArmorStops",
                table: "Items");
        }
    }
}
