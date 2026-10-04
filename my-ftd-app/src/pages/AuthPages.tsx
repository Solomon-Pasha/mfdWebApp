// ---------------------------------------------------------------------------
// AuthPages.tsx
// Login and Signup pages — the only pages accessible without a session.
// Both share the same visual shell; the only difference is the form fields
// and the action called.
// ---------------------------------------------------------------------------

import { useState } from "react";
import { useNavigate, Link } from "react-router";
import { useAuth } from "../context/AuthContext.tsx";

// -----------------------------------------------------------------------
// Login
// -----------------------------------------------------------------------

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await login(username, password);
      navigate("/characters", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell title="Sign in" subtitle="Marked for Death simulator">
      <form onSubmit={handleSubmit} style={s.form}>
        <label style={s.label}>Username</label>
        <input
          style={s.input}
          type="text"
          autoComplete="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoFocus
        />
        <label style={s.label}>Password</label>
        <input
          style={s.input}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error && <p style={s.error}>{error}</p>}
        <button style={{ ...s.btn, ...(loading ? s.btnDisabled : {}) }} disabled={loading}>
          {loading ? "Signing in…" : "Sign in"}
        </button>
      </form>
      <p style={s.switchText}>
        No account?{" "}
        <Link to="/signup" style={s.link}>Create one</Link>
      </p>
    </AuthShell>
  );
}

// -----------------------------------------------------------------------
// Signup
// -----------------------------------------------------------------------

export function SignupPage() {
  const { signup } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setLoading(true);
    try {
      await signup(username, password);
      navigate("/characters", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Signup failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell title="Create account" subtitle="Marked for Death simulator">
      <form onSubmit={handleSubmit} style={s.form}>
        <label style={s.label}>Username</label>
        <input
          style={s.input}
          type="text"
          autoComplete="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoFocus
        />
        <label style={s.label}>Password</label>
        <input
          style={s.input}
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <label style={s.label}>Confirm password</label>
        <input
          style={s.input}
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
        {error && <p style={s.error}>{error}</p>}
        <button style={{ ...s.btn, ...(loading ? s.btnDisabled : {}) }} disabled={loading}>
          {loading ? "Creating account…" : "Create account"}
        </button>
      </form>
      <p style={s.switchText}>
        Already have an account?{" "}
        <Link to="/login" style={s.link}>Sign in</Link>
      </p>
    </AuthShell>
  );
}

// -----------------------------------------------------------------------
// Shared shell
// -----------------------------------------------------------------------

function AuthShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div style={s.page}>
      <div style={s.card}>
        <p style={s.eyebrow}>{subtitle}</p>
        <h1 style={s.title}>{title}</h1>
        {children}
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------
// Styles — same dossier palette as the rest of the app
// -----------------------------------------------------------------------

const s: Record<string, React.CSSProperties> = {
  page: {
    fontFamily: "'IBM Plex Sans', -apple-system, sans-serif",
    background: "#15151A",
    color: "#E8E3D3",
    minHeight: "100vh",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "1.5rem",
  },
  card: {
    background: "#1C1C22",
    border: "1px solid #2A2A30",
    borderRadius: "8px",
    padding: "2rem",
    width: "100%",
    maxWidth: "380px",
  },
  eyebrow: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "12px",
    letterSpacing: "0.08em",
    textTransform: "uppercase",
    color: "#B08D57",
    margin: "0 0 0.25rem",
  },
  title: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "26px",
    margin: "0 0 1.5rem",
    color: "#E8E3D3",
  },
  form: {
    display: "flex",
    flexDirection: "column",
    gap: "0.5rem",
  },
  label: {
    fontSize: "11px",
    letterSpacing: "0.04em",
    textTransform: "uppercase",
    color: "#8C8A7E",
    fontFamily: "'Barlow Condensed', sans-serif",
    marginTop: "0.5rem",
  },
  input: {
    background: "#15151A",
    border: "1px solid #3A3A40",
    borderRadius: "4px",
    color: "#E8E3D3",
    fontFamily: "'IBM Plex Sans', sans-serif",
    fontSize: "14px",
    padding: "0.5rem 0.75rem",
    outline: "none",
    width: "100%",
    boxSizing: "border-box",
  },
  error: {
    color: "#D4564E",
    fontSize: "13px",
    margin: "0.25rem 0",
  },
  btn: {
    marginTop: "1rem",
    background: "#B08D57",
    color: "#15151A",
    border: "none",
    borderRadius: "4px",
    padding: "0.75rem",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "15px",
    letterSpacing: "0.03em",
    cursor: "pointer",
    width: "100%",
  },
  btnDisabled: {
    opacity: 0.6,
    cursor: "default",
  },
  switchText: {
    marginTop: "1.25rem",
    fontSize: "13px",
    color: "#7A786E",
    textAlign: "center",
  },
  link: {
    color: "#B08D57",
    textDecoration: "none",
  },
};
