// ---------------------------------------------------------------------------
// vite.config.ts
//
// Dev server config. The `proxy` section forwards any request starting
// with /api from the Vite dev server (localhost:5173) through to your
// ASP.NET Core backend, so fetch('/api/characters') in CharacterCreator.tsx
// reaches the C# server without CORS issues or hardcoding a backend URL
// into the frontend code.
//
// IMPORTANT: target below uses placeholder ports. Find your actual ports
// in your ASP.NET project's Properties/launchSettings.json (under
// "applicationUrl") or from the URLs printed when you run `dotnet run` —
// they look like:
//   Now listening on: https://localhost:7123
//   Now listening on: http://localhost:5123
// Update `target` to match. HTTPS is used below since that's ASP.NET
// Core's default; if your backend is HTTP-only, switch the target and
// drop `secure: false`.
// ---------------------------------------------------------------------------

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const BACKEND_URL = "http://localhost:5211"; // <-- replace with your actual port from launchSettings.json

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": {
        target: BACKEND_URL,
        changeOrigin: true,
        // ASP.NET Core's dev HTTPS certificate is self-signed; Vite's
        // proxy will reject it as untrusted unless told not to verify.
        // Fine for local dev, never do this for a real production proxy.
        secure: false,
      },
    },
  },
});
