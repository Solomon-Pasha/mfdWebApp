# Fated to Die frontend

React + TypeScript (Vite), run with Bun. Setup and how to start both servers
are in the [main README](../README.md).

```bash
bun install
bun run dev     # http://localhost:5173, /api goes to the backend
bun run build   # typecheck + production build
bun test        # client-side calculations (tests/)
```

`src/features/` has one folder per area (characters, skills, jutsu, stunts,
items, combat, auth), each with `pages/`, `components/` and `lib/`. Code used
by several areas is in `src/shared/`.
