// ---------------------------------------------------------------------------
// JutsuEditPage.tsx
// Route wrapper around JutsuCreator (/jutsu/new, /jutsu/:id). When editing,
// the Stunts panel below lists stunts this jutsu is a requirement for or a
// part of (combinations, "N jutsu of an element").
// ---------------------------------------------------------------------------

import { useNavigate, useParams } from "react-router";
import EditGuard from "../../../shared/EditGuard";
import JutsuCreator from "../components/JutsuCreator";
import StuntLinks from "../../stunts/components/StuntLinks";
import { useAuth } from "../../auth/AuthContext.tsx";

export default function JutsuEditPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();

  const isNew = !id || id === "new";
  const jutsuId = isNew ? undefined : parseInt(id, 10);

  return (
    <div style={{ fontFamily: "'IBM Plex Sans', sans-serif", background: "#15151A", color: "#E8E3D3", minHeight: "100vh", padding: "1.5rem" }}>
      <EditGuard url={jutsuId === undefined ? null : `/api/jutsu/${jutsuId}`} noun="jutsu">
        <JutsuCreator
          jutsuId={jutsuId}
          creatorId={isNew ? user!.id : undefined}
          onCreated={() => navigate("/characters")}
          onSaved={() => navigate("/characters")}
        />
      </EditGuard>
      {jutsuId !== undefined && <StuntLinks kind="jutsu" jutsuId={jutsuId} />}
    </div>
  );
}
