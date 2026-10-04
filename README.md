# Marked for Death — Combat Simulator

TTRPG combat simulator for the MfD (Fated to Die) system.
This simulator implements the Marked for Death TTRPG system, designed by Eaglejarl and Velorien. The simulator itself is an independent tool and is not affiliated with or endorsed by the system's authors.
Marked for Death available at:
https://forums.sufficientvelocity.com/threads/marked-for-death-a-rational-naruto-quest.24481/

## Stack
- **Backend**: ASP.NET Core (.NET 8), SQLite via EF Core, BCrypt.Net-Next
- **Frontend**: React 18, TypeScript, Vite, Pixi.js, Bun

## Setup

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