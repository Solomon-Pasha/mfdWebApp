// ---------------------------------------------------------------------------
// ItemEditPage.tsx
// Route wrapper for the item creator: /items/new and /items/:id. Saving
// returns to the Items tab of the main screen.
// ---------------------------------------------------------------------------

import { useNavigate, useParams } from "react-router";
import ItemCreator from "../components/ItemCreator";

export default function ItemEditPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  return (
    <div style={{ fontFamily: "'IBM Plex Sans', sans-serif", background: "#15151A", color: "#E8E3D3", minHeight: "100vh", padding: "1.5rem" }}>
      <ItemCreator itemId={id ? parseInt(id, 10) : undefined} onSaved={() => navigate("/characters?tab=items")} />
    </div>
  );
}
