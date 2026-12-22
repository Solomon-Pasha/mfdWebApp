// ---------------------------------------------------------------------------
// AuthContext.tsx
// Provides the current user and auth actions to the whole app. On mount,
// calls GET /api/auth/me to restore session state from the httpOnly cookie
// (the browser sends it automatically — we never read it from JS). All
// child components access the current user via useAuth().
//
// Passwords never leave the browser in plaintext: login and signup send
// clientPasswordHash() (features/auth/passwordHash.ts). The one exception is a single
// upgrade login for accounts created before that change — the server answers
// 409 "legacy-password", and we resend once with the plaintext so it can
// verify the old hash and re-store the account under the new scheme.
// ---------------------------------------------------------------------------

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { clientPasswordHash } from "./passwordHash";
import { api, ApiError } from "../../shared/api";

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
    api<AuthUser>(`${API}/me`)
      .then(setUser)
      .catch(() => { /* not signed in */ })
      .finally(() => setLoading(false));
  }, []);

  async function login(username: string, password: string) {
    const passwordHash = await clientPasswordHash(username, password);
    const post = (body: object) => api<AuthUser>(`${API}/login`, { body, fallback: "Login failed." });
    try {
      setUser(await post({ username, passwordHash }));
    } catch (err) {
      // Pre-hashing account: one plaintext login so the server can upgrade it.
      if (!(err instanceof ApiError && err.reason === "legacy-password")) throw err;
      setUser(await post({ username, passwordHash, legacyPassword: password }));
    }
  }

  async function signup(username: string, password: string) {
    // The server only ever sees the hash, so it can't check the length.
    if (password.length < 8) throw new Error("Password must be at least 8 characters.");
    const passwordHash = await clientPasswordHash(username, password);
    setUser(await api<AuthUser>(`${API}/signup`, { body: { username, passwordHash }, fallback: "Signup failed." }));
  }

  async function logout() {
    await api(`${API}/logout`, { method: "POST" }).catch(() => { /* signed out either way */ });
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
