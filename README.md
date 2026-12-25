# Marked for Death — Combat Simulator

TTRPG combat simulator for the MfD (Fated to Die) system.
This simulator implements the Marked for Death TTRPG system, designed by Eaglejarl and Velorien. The simulator itself is an independent tool and is not affiliated with or endorsed by the system's authors.
Marked for Death available at:
https://forums.sufficientvelocity.com/threads/marked-for-death-a-rational-naruto-quest.24481/

## Examples

**Character dossiers** — the main tabs (Characters, Skills, Jutsu, Stunts, Items, Combat) and the saved characters.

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

The app has two parts that run at the same time: the **backend** (the server)
and the **frontend** (the web page). You need **two terminal windows open**,
one for each, and both must stay open while you use the app.

### 1. Install the prerequisites
- [.NET 10 SDK](https://dotnet.microsoft.com/download)
- **dotnet-ef** (EF Core CLI, used for `dotnet ef database update` / `migrations add`):
  ```bash
  dotnet tool install --global dotnet-ef --version 10.0.15
  ```
  Already installed? Switch to this version (`--allow-downgrade` is needed if yours is newer):
  ```bash
  dotnet tool update --global dotnet-ef --version 10.0.15 --allow-downgrade
  ```
  Make sure `~/.dotnet/tools` is on your `PATH`.
- **Bun** (frontend package manager / runner):
  ```bash
  curl -fsSL https://bun.sh/install | bash
  ```
  (or `brew install oven-sh/bun/bun`; on Windows `powershell -c "irm bun.sh/install.ps1 | iex"`)

### 2. Download the code
With git:
```bash
git clone https://github.com/Solomon-Pasha/mfdWebApp.git
cd mfdWebApp
```
Without git: on the [GitHub page](https://github.com/Solomon-Pasha/mfdWebApp)
choose **Code → Download ZIP**, unzip it, and `cd` to the unzipped folder (the
one that contains `mfdWeb.csproj`), for example `cd ~/Downloads/mfdWebApp-main`.

### 3. Terminal 1: start the backend
From the folder that contains `mfdWeb.csproj`:
```bash
dotnet restore
dotnet ef database update
dotnet run
```
Leave this terminal open. The backend is ready when it prints
`Now listening on: https://localhost:7123`.

### 4. Terminal 2: start the frontend
Open a **second** terminal, `cd` to the same folder as in step 3, then:
```bash
cd my-ftd-app
bun install
bun dev
```
Leave this one open too.

### 5. Open the app
Go to <http://localhost:5173> and sign up. The first account created is
automatically made admin.

To stop the app, press `Ctrl+C` in each terminal. Next time you only need
`dotnet run` in the first terminal and `bun dev` (inside `my-ftd-app`) in the
second.

### Importing a character from Google Sheets
1. In Google Sheets, choose **Share** and set general access to **Anyone with
   the link** (Viewer).
2. Open the tab with the character and copy the address from the browser.
3. In the app, open a new or existing character, choose **Import from Google
   Sheets**, paste the address and press **Read sheet**.
4. Check the list of what was found, press **Fill in the character**, then save.

The sheet needs a "Skills" heading with a "Level" column. "Techniques (…)"
with a "Level" column, "Stunts" and "Aspects" headings are read too. Levels
come from "Level", not "Eff. Level". Techniques
the app doesn't know can be created as blank jutsu, which do nothing in combat
until you fill them in on the Jutsu tab. Stunts it doesn't know are listed and
left out.
Fate points are only filled in for new characters.

### How the two parts connect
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