// ---------------------------------------------------------------------------
// vite.config.ts
//
// Dev server config. The `proxy` section forwards any request starting
// with /api from the Vite dev server (localhost:5173) through to your
// ASP.NET Core backend, so fetch('/api/characters') in CharacterCreator.tsx
// reaches the C# server without CORS issues or hardcoding a backend URL
// into the frontend code.
//
// The backend redirects plain HTTP to HTTPS (Program.cs), so the proxy must
// target its HTTPS port — https://localhost:7123 from the default "https"
// profile in Properties/launchSettings.json. Proxying to the HTTP port
// would hand the browser a redirect to another origin and break /api.
// ---------------------------------------------------------------------------

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const BACKEND_URL = "https://localhost:7123";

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
