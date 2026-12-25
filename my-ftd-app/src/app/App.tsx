// ---------------------------------------------------------------------------
// app/App.tsx
// Routes:
//   /login              -> LoginPage    (public)
//   /signup             -> SignupPage   (public)
//   /characters         -> MainScreen  (protected)
//   /characters/new|:id -> CharacterEditPage (protected)
//   /skills/new|:id     -> SkillEditPage (protected)
//   /jutsu/new|:id      -> JutsuEditPage (protected)
//   /stunts/new|:id     -> StuntEditPage (protected) — stunts and bloodlines
//   /items/new|:id      -> ItemEditPage (protected)
//   /combat/new         -> CombatSetupPage (protected)
//   /combat/:id         -> CombatBoardPage (protected)
//   /combat/:id/summary -> CombatSummaryPage (protected) — after "End fight"
//   /                   -> redirect to /characters
// ---------------------------------------------------------------------------

import { Navigate, Route, BrowserRouter, Routes } from "react-router";
import { AuthProvider, useAuth } from "../features/auth/AuthContext";
import { LoginPage, SignupPage } from "../features/auth/AuthPages";
import MainScreen from "./MainScreen";
import CharacterEditPage from "../features/characters/pages/CharacterEditPage";
import SkillEditPage from "../features/skills/pages/SkillEditPage";
import JutsuEditPage from "../features/jutsu/pages/JutsuEditPage";
import StuntEditPage from "../features/stunts/pages/StuntEditPage";
import ItemEditPage from "../features/items/pages/ItemEditPage";
import CombatSetupPage from "../features/combat/pages/CombatSetupPage";
import CombatBoardPage from "../features/combat/pages/CombatBoardPage";
import CombatSummaryPage from "../features/combat/pages/CombatSummaryPage";

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <LoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function LoadingScreen() {
  return (
    <div style={{
      background: "#15151A", minHeight: "100vh",
      display: "flex", alignItems: "center", justifyContent: "center",
      fontFamily: "'Barlow Condensed', sans-serif",
      color: "#5C5A50", fontSize: "16px", letterSpacing: "0.05em",
    }}>
      Loading…
    </div>
  );
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/login"   element={<LoginPage />} />
      <Route path="/signup"  element={<SignupPage />} />

      <Route path="/" element={<Navigate to="/characters" replace />} />
      <Route path="/characters"      element={<ProtectedRoute><MainScreen /></ProtectedRoute>} />
      <Route path="/characters/new"  element={<ProtectedRoute><CharacterEditPage /></ProtectedRoute>} />
      <Route path="/characters/:id"  element={<ProtectedRoute><CharacterEditPage /></ProtectedRoute>} />
      <Route path="/skills/new"      element={<ProtectedRoute><SkillEditPage /></ProtectedRoute>} />
      <Route path="/skills/:id"      element={<ProtectedRoute><SkillEditPage /></ProtectedRoute>} />
      <Route path="/jutsu/new"       element={<ProtectedRoute><JutsuEditPage /></ProtectedRoute>} />
      <Route path="/jutsu/:id"       element={<ProtectedRoute><JutsuEditPage /></ProtectedRoute>} />
      <Route path="/stunts/new"      element={<ProtectedRoute><StuntEditPage /></ProtectedRoute>} />
      <Route path="/stunts/:id"      element={<ProtectedRoute><StuntEditPage /></ProtectedRoute>} />
      <Route path="/items/new"       element={<ProtectedRoute><ItemEditPage /></ProtectedRoute>} />
      <Route path="/items/:id"       element={<ProtectedRoute><ItemEditPage /></ProtectedRoute>} />
      <Route path="/combat/new"      element={<ProtectedRoute><CombatSetupPage /></ProtectedRoute>} />
      <Route path="/combat/:id"      element={<ProtectedRoute><CombatBoardPage /></ProtectedRoute>} />
      <Route path="/combat/:id/summary" element={<ProtectedRoute><CombatSummaryPage /></ProtectedRoute>} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  );
}
