import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import { getAppName } from "./lib/supabase";

// Reflect the configured app name in the document title.
document.title = `${getAppName()} — Modern Chat + Calls`;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
