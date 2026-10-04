# Running the frontend

## One-time setup

```bash
npm install
```

(Requires Node — see earlier note on installing it via `brew install node`.)

## Find your backend's actual port

`vite.config.ts` currently points at a placeholder: `https://localhost:7123`.
Your real port is almost certainly different. Find it one of two ways:

**Option A — from your ASP.NET project's launch settings:**

```bash
cat YourProject/Properties/launchSettings.json
```

Look for `"applicationUrl"` — it'll look like:
```json
"applicationUrl": "https://localhost:7123;http://localhost:5123"
```

**Option B — just run it and read the output:**

```bash
dotnet run
```

```
Now listening on: https://localhost:7123
Now listening on: http://localhost:5123
```

Either way, copy the `https://localhost:NNNN` value into `vite.config.ts`'s
`BACKEND_URL` constant.

## Run both servers

You need both running at once, in two terminal tabs:

```bash
# Terminal 1 — backend
cd YourAspNetProject
dotnet run

# Terminal 2 — frontend
cd frontend
npm run dev
```

Then open the URL Vite prints (typically `http://localhost:5173`). Requests
to `/api/...` from the React app get transparently forwarded to your C#
backend — you don't need CORS configuration on the backend for local dev,
since the browser only ever talks to Vite's origin.

## If the backend port changes later

ASP.NET Core sometimes regenerates `launchSettings.json` ports when you
re-scaffold or rename a project. If `npm run dev` starts returning network
errors on character creation that didn't happen before, this is the first
thing to check — re-read the port and update `BACKEND_URL` in
`vite.config.ts`.
