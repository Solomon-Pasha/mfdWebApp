// ---------------------------------------------------------------------------
// StuntEditPage.tsx
// Route wrapper for the stunt creator: /stunts/new and /stunts/:id
// (rules: Stunts). Saving returns to the Stunts tab of the main screen.
// ---------------------------------------------------------------------------

import { useNavigate, useParams } from "react-router";
import EditGuard from "../../../shared/EditGuard";
import StuntCreator from "../components/StuntCreator";

export default function StuntEditPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isNew = !id || id === "new";
  const stuntId = isNew ? undefined : parseInt(id, 10);

  return (
    <div style={{ fontFamily: "'IBM Plex Sans', sans-serif", background: "#15151A", color: "#E8E3D3", minHeight: "100vh", padding: "1.5rem" }}>
      <EditGuard url={stuntId === undefined ? null : `/api/stunts/${stuntId}`} noun="stunt">
        <StuntCreator
          stuntId={stuntId}
          onSaved={() => navigate("/characters?tab=stunts")}
        />
      </EditGuard>
    </div>
  );
}
