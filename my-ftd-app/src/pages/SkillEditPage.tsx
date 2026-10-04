// ---------------------------------------------------------------------------
// SkillEditPage.tsx
// Route wrapper around SkillCreator. Reads the :id route param —
// "new" means create mode, anything else is treated as an existing
// skill's integer id to edit. Navigates back to /characters (Skills tab)
// on success.
// ---------------------------------------------------------------------------

import { useNavigate, useParams } from "react-router";
import SkillCreator from "../components/SkillCreator";

export default function SkillEditPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const isNew = !id || id === "new";
  const skillId = isNew ? undefined : parseInt(id, 10);

  return (
    <div style={styles.page}>
      <SkillCreator
        skillId={skillId}
        onCreated={() => navigate("/characters")}
        onSaved={() => navigate("/characters")}
      />
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    fontFamily: "'IBM Plex Sans', -apple-system, sans-serif",
    background: "#15151A",
    color: "#E8E3D3",
    minHeight: "100vh",
    padding: "2rem 1.5rem",
  },
};
