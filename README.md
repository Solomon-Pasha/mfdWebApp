# Marked for Death — Combat Simulator

TTRPG combat simulator for the MfD (Fated to Die) system.
This simulator implements the Marked for Death TTRPG system, designed by Eaglejarl and Velorien. The simulator itself is an independent tool and is not affiliated with or endorsed by the system's authors.
Marked for Death available at:
https://forums.sufficientvelocity.com/threads/marked-for-death-a-rational-naruto-quest.24481/

## Stack
- **Backend**: ASP.NET Core (.NET 10), SQLite via EF Core 10.0.15 (bundled native SQLite ≥ 3.50.2 via `SQLitePCLRaw.bundle_e_sqlite3` 2.1.14, patched for CVE-2025-6965), BCrypt.Net-Next
- **Frontend**: React 18, TypeScript, Vite, Pixi.js, Bun

## Setup

### Prerequisites
- [.NET 10 SDK](https://dotnet.microsoft.com/download)
- **dotnet-ef** (EF Core CLI, used for `dotnet ef database update` / `migrations add`):
  ```bash
  dotnet tool install --global dotnet-ef --version 10.0.15
  ```
  Already installed? Update it with `dotnet tool update --global dotnet-ef --version 10.0.15`.
  Make sure `~/.dotnet/tools` is on your `PATH`.
- **Bun** (frontend package manager / runner):
  ```bash
  curl -fsSL https://bun.sh/install | bash
  ```
  (or `brew install oven-sh/bun/bun`; on Windows `powershell -c "irm bun.sh/install.ps1 | iex"`)

### Backend
```bash
cd mfdWeb
dotnet restore
dotnet ef database update
dotnet run
```

### Frontend
```bash
cd my-ftd-app
bun install
bun dev
```

The frontend proxies `/api/*` to `http://localhost:5211` via Vite config.
The first account created is automatically made admin.