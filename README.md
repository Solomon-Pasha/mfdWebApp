# Marked for Death — Combat Simulator

TTRPG combat simulator for the MfD (Fated to Die) system.
This simulator implements the Marked for Death TTRPG system, designed by Eaglejarl and Velorien. The simulator itself is an independent tool and is not affiliated with or endorsed by the system's authors.
Marked for Death available at:
https://forums.sufficientvelocity.com/threads/marked-for-death-a-rational-naruto-quest.24481/

## Examples

**Character dossiers** — the main tabs (Characters, Skills, Jutsu, Stunts, Combat) and the saved characters.

![Character list](docs/images/character-list.webp)

**Character creator** — aspects, condition, self-checking Skill Pyramid.

![Character creator](docs/images/character-creator.webp)

**Skill registry** — Skills categorised and the ability to add new ones.

![Skill registry](docs/images/skill-registry.png)

**Combat setup** — Custom map designs and sizes.

![Combat setup](docs/images/combat-setup.png)

**Combat board** — Board with selectable movement paths and the ability to quickly simulate combat

![Combat board](docs/images/combat-board.webp)

**End-of-fight summary** — Summary of combat with the ability to create automated combat logs

![Combat summary](docs/images/combat-summary.png)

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

The frontend proxies `/api/*` to `https://localhost:7123` via Vite config.

### HTTPS
The backend redirects all plain-HTTP requests to HTTPS, and outside
Development sends HSTS. `dotnet run` uses the `https` launch profile
(`https://localhost:7123`, plus `http://localhost:5211`, which only
redirects). It serves the ASP.NET Core development certificate; to have
browsers trust it when you open the backend directly:
```bash
dotnet dev-certs https --trust
```
(The Vite proxy accepts the dev certificate either way.)

For production, serve the backend over HTTPS: set `ASPNETCORE_URLS` /
`ASPNETCORE_HTTPS_PORTS` with a real certificate, or put it behind a reverse
proxy that terminates TLS and sends `X-Forwarded-Proto` (loopback proxies are
trusted by default). The session cookie is `Secure` outside Development, so
logins there only work over HTTPS.
The first account created is automatically made admin.