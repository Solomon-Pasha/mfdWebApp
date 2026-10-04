// ---------------------------------------------------------------------------
// AuthContext.tsx
// Provides the current user and auth actions to the whole app. On mount,
// calls GET /api/auth/me to restore session state from the httpOnly cookie
// (the browser sends it automatically — we never read it from JS). All
// child components access the current user via useAuth().
// ---------------------------------------------------------------------------

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export interface AuthUser {
  id: string;
  username: string;
  isAdmin: boolean;
  createdAt: string;
}

interface AuthState {
  user: AuthUser | null;
  loading: boolean; // true while the initial /me check is running
  login: (username: string, password: string) => Promise<void>;
  signup: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

const API = "/api/auth";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  // Restore session on mount — if the browser has a valid session cookie
  // the server will return the user, otherwise 401 (expected, not an error).
  useEffect(() => {
    fetch(`${API}/me`, { credentials: "include" })
      .then(async (r) => {
        if (r.ok) setUser(await r.json());
      })
      .finally(() => setLoading(false));
  }, []);

  async function login(username: string, password: string) {
    const r = await fetch(`${API}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ username, password }),
    });
    if (!r.ok) {
      const body = await r.json().catch(() => null);
      throw new Error(body?.message ?? `Login failed (${r.status})`);
    }
    setUser(await r.json());
  }

  async function signup(username: string, password: string) {
    const r = await fetch(`${API}/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ username, password }),
    });
    if (!r.ok) {
      const body = await r.json().catch(() => null);
      throw new Error(body?.message ?? `Signup failed (${r.status})`);
    }
    setUser(await r.json());
  }

  async function logout() {
    await fetch(`${API}/logout`, { method: "POST", credentials: "include" });
    setUser(null);
  }

  return (
    <AuthContext.Provider value={{ user, loading, login, signup, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
