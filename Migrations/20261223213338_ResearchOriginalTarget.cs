using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace mfdWeb.Migrations
{
    /// <inheritdoc />
    public partial class ResearchOriginalTarget : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "OriginalCompletionTarget",
                table: "TechHackingProjects",
                type: "INTEGER",
                nullable: false,
                defaultValue: 0);

            // Backfill existing projects. A project with no flaw has its
            // current target as its original one.
            migrationBuilder.Sql(
                "UPDATE TechHackingProjects SET OriginalCompletionTarget = CompletionTarget;");

            // A flaw reduces the target in the same proportion as the TN:
            // target = original * currentTn / originalTn, rounded down. So the
            // original is current * originalTn / currentTn, rounded up. Integer
            // arithmetic only; the ceiling of a / b is (a + b - 1) / b when
            // both are positive.
            migrationBuilder.Sql(
                "UPDATE TechHackingProjects " +
                "SET OriginalCompletionTarget = (CompletionTarget * OriginalTn + CurrentTn - 1) / CurrentTn " +
                "WHERE CurrentTn < OriginalTn AND CurrentTn > 0;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "OriginalCompletionTarget",
                table: "TechHackingProjects");
        }
    }
}
