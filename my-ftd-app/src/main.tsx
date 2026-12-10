// ---------------------------------------------------------------------------
// main.tsx
// React entry point — mounts <App /> into the #root div from index.html.
// ---------------------------------------------------------------------------

import React from "react";
import ReactDOM from "react-dom/client";
import App from "./app/App";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Could not find #root element in index.html");
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
