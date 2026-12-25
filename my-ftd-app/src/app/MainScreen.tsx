// ---------------------------------------------------------------------------
// MainScreen.tsx
// Tab shell for the base screen:
//   Characters (CharacterList)
//   Skills     (SkillList)
//   Jutsu      (JutsuList)
//   Stunts     (StuntList — stunts and bloodlines)
//   Items      (ItemList)
//   Social     (SocialPage — friend code, friends, sharing)
//   Combat     (start a new combat)
//   Admin      (AdminPage — accounts; admins only, last in the row)
// The active tab lives in the URL (?tab=combat) so other pages can link
// straight back to a tab, e.g. combat setup's back link. A non-admin who
// opens ?tab=admin gets the default tab, as an unknown tab would.
// ---------------------------------------------------------------------------

import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import CharacterList from "../features/characters/pages/CharacterList";
import SkillList from "../features/skills/pages/SkillList";
import JutsuList from "../features/jutsu/pages/JutsuList";
import StuntList from "../features/stunts/pages/StuntList";
import ItemList from "../features/items/pages/ItemList";
import SocialPage from "../features/social/pages/SocialPage";
import AdminPage from "../features/admin/pages/AdminPage";
import { adminTabVisible } from "../features/admin/lib/adminUsers";
import { useAuth } from "../features/auth/AuthContext";

interface MainScreenProps {
  apiBaseUrl?: string;
}

type Tab = "characters" | "skills" | "jutsu" | "stunts" | "items" | "social" | "combat" | "admin";

const TABS: { id: Tab; label: string }[] = [
  { id: "characters", label: "Characters" },
  { id: "skills",     label: "Skills"     },
  { id: "jutsu",      label: "Jutsu"      },
  { id: "stunts",     label: "Stunts"     },
  { id: "items",      label: "Items"      },
  { id: "social",     label: "Social"     },
  { id: "combat",     label: "Combat"     },
  { id: "admin",      label: "Admin"      },
];

export default function MainScreen({ apiBaseUrl = "/api" }: MainScreenProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, logout } = useAuth();
  const visibleTabs = TABS.filter(t => t.id !== "admin" || adminTabVisible(user));
  const tabParam = searchParams.get("tab");
  const activeTab: Tab = visibleTabs.some(t => t.id === tabParam) ? (tabParam as Tab) : "characters";
  const setActiveTab = (tab: Tab) =>
    setSearchParams(tab === "characters" ? {} : { tab }, { replace: true });
  const [skillsRefreshKey] = useState(0);
  const [jutsuRefreshKey] = useState(0);
  const navigate = useNavigate();

  async function handleLogout() {
    await logout();
    navigate("/login", { replace: true });
  }

  return (
    <div style={styles.page}>
      <nav style={styles.tabBar}>
        <div style={styles.tabs}>
          {visibleTabs.map(({ id, label }) => (
            <button
              key={id}
              style={{
                ...styles.tab,
                ...(activeTab === id ? styles.tabActive : styles.tabInactive),
              }}
              onClick={() => setActiveTab(id)}
              aria-selected={activeTab === id}
              role="tab"
            >
              {label}
            </button>
          ))}
        </div>
        <div style={styles.userBar}>
          <span style={styles.username}>{user?.username}</span>
          <button style={styles.logoutBtn} onClick={handleLogout}>Sign out</button>
        </div>
      </nav>

      <div style={styles.tabContent}>
        {activeTab === "characters" && <CharacterList apiBaseUrl={apiBaseUrl} />}
        {activeTab === "skills" && (
          <SkillList apiBaseUrl={apiBaseUrl} refreshKey={skillsRefreshKey} />
        )}
        {activeTab === "jutsu" && (
          <JutsuList apiBaseUrl={apiBaseUrl} refreshKey={jutsuRefreshKey} />
        )}
        {activeTab === "stunts" && <StuntList apiBaseUrl={apiBaseUrl} />}
        {activeTab === "items" && <ItemList apiBaseUrl={apiBaseUrl} />}
        {activeTab === "social" && <SocialPage apiBaseUrl={apiBaseUrl} />}
        {activeTab === "admin" && <AdminPage apiBaseUrl={apiBaseUrl} />}
        {activeTab === "combat" && (
          <div style={styles.combatPanel}>
            <p style={styles.combatEyebrow}>Combat simulator</p>
            <h2 style={styles.combatTitle}>Run a combat</h2>
            <p style={styles.combatDesc}>
              Set up a map, place characters, and track the fight turn-by-turn.
              Canonical combats can be applied to character sheets; theoretical
              combats are sandboxed.
            </p>
            <button
              style={styles.combatBtn}
              onClick={() => navigate("/combat/new")}
            >
              New combat →
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    fontFamily: "'IBM Plex Sans', -apple-system, sans-serif",
    background: "#15151A",
    color: "#E8E3D3",
    minHeight: "100vh",
  },
  tabBar: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    borderBottom: "1px solid #2A2A30",
    padding: "0 1.5rem",
  },
  tabs: {
    display: "flex",
    flexWrap: "wrap", // eight tabs for an admin: wrap rather than push "Sign out" off
  },
  tab: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "15px",
    letterSpacing: "0.04em",
    padding: "0.85rem 1.1rem",
    border: "none",
    borderBottom: "2px solid transparent",
    background: "transparent",
    cursor: "pointer",
    transition: "color 0.15s, border-color 0.15s",
  },
  tabActive: {
    color: "#E8E3D3",
    borderBottomColor: "#B08D57",
  },
  tabInactive: {
    color: "#5C5A50",
    borderBottomColor: "transparent",
  },
  tabContent: {
    padding: "2rem 1.5rem",
  },
  userBar: {
    display: "flex",
    alignItems: "center",
    gap: "0.75rem",
  },
  username: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "12px",
    color: "#7A786E",
  },
  logoutBtn: {
    background: "transparent",
    border: "1px solid #3A3A40",
    borderRadius: "4px",
    color: "#8C8A7E",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "13px",
    padding: "0.3rem 0.75rem",
    whiteSpace: "nowrap",
    cursor: "pointer",
  },
  combatPanel: {
    maxWidth: "480px",
  },
  combatEyebrow: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "12px",
    letterSpacing: "0.06em",
    color: "#5C5A50",
    margin: "0 0 0.25rem",
    textTransform: "uppercase",
  },
  combatTitle: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "28px",
    margin: "0 0 0.75rem",
    color: "#E8E3D3",
    fontWeight: 400,
  },
  combatDesc: {
    fontSize: "14px",
    color: "#8C8A7E",
    lineHeight: 1.6,
    margin: "0 0 1.5rem",
  },
  combatBtn: {
    background: "#B08D57",
    color: "#15151A",
    border: "none",
    borderRadius: "4px",
    padding: "0.7rem 1.25rem",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "15px",
    cursor: "pointer",
  },
};
