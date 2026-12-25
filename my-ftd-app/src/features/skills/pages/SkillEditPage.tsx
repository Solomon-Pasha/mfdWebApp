// ---------------------------------------------------------------------------
// SkillEditPage.tsx
// Route wrapper around SkillCreator. Reads the :id route param —
// "new" means create mode, anything else is treated as an existing
// skill's integer id to edit. Navigates back to /characters (Skills tab)
// on success. When editing, the Stunts panel below lists stunts that need
// or unlock this skill.
// ---------------------------------------------------------------------------

import { useNavigate, useParams } from "react-router";
import EditGuard from "../../../shared/EditGuard";
import SkillCreator from "../components/SkillCreator";
import StuntLinks from "../../stunts/components/StuntLinks";

export default function SkillEditPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const isNew = !id || id === "new";
  const skillId = isNew ? undefined : parseInt(id, 10);

  return (
    <div style={styles.page}>
      <EditGuard url={skillId === undefined ? null : `/api/skills/${skillId}`} noun="skill">
        <SkillCreator
          skillId={skillId}
          onCreated={() => navigate("/characters")}
          onSaved={() => navigate("/characters")}
        />
      </EditGuard>
      {skillId !== undefined && <StuntLinks kind="skill" skillId={skillId} />}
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
