import { useNavigate, useParams } from "react-router";
import CharacterCreator from "../components/CharacterCreator";
import { useAuth } from "../context/AuthContext.tsx";

export default function CharacterEditPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();

  const isNew = !id || id === "new";

  return (
    <CharacterCreator
      ownerId={user!.id}
      characterId={isNew ? undefined : id}
      onCreated={() => navigate("/characters")}
      onSaved={() => navigate("/characters")}
    />
  );
}
