import { useNavigate, useParams } from "react-router";
import JutsuCreator from "../components/JutsuCreator";
import { useAuth } from "../context/AuthContext.tsx";

export default function JutsuEditPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();

  const isNew = !id || id === "new";
  const jutsuId = isNew ? undefined : parseInt(id, 10);

  return (
    <div style={{ fontFamily: "'IBM Plex Sans', sans-serif", background: "#15151A", color: "#E8E3D3", minHeight: "100vh", padding: "1.5rem" }}>
      <JutsuCreator
        jutsuId={jutsuId}
        creatorId={isNew ? user!.id : undefined}
        onCreated={() => navigate("/characters")}
        onSaved={() => navigate("/characters")}
      />
    </div>
  );
}
