// ---------------------------------------------------------------------------
// App.tsx
// Routes:
//   /login              -> LoginPage    (public)
//   /signup             -> SignupPage   (public)
//   /characters         -> MainScreen  (protected)
//   /characters/new|:id -> CharacterEditPage (protected)
//   /skills/new|:id     -> SkillEditPage (protected)
//   /jutsu/new|:id      -> JutsuEditPage (protected)
//   /combat/new         -> CombatSetupPage (protected)
//   /combat/:id         -> CombatBoardPage (protected)
//   /combat/:id/summary -> CombatSummaryPage (protected) — after "End fight"
//   /                   -> redirect to /characters
// ---------------------------------------------------------------------------

import { Navigate, Route, BrowserRouter, Routes } from "react-router";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { LoginPage, SignupPage } from "./pages/AuthPages";
import MainScreen from "./pages/MainScreen";
import CharacterEditPage from "./pages/CharacterEditPage";
import SkillEditPage from "./pages/SkillEditPage";
import JutsuEditPage from "./pages/JutsuEditPage";
import CombatSetupPage from "./pages/CombatSetupPage";
import CombatBoardPage from "./pages/CombatBoardPage";
import CombatSummaryPage from "./pages/CombatSummaryPage";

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
