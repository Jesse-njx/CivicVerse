import "./lib/basePath"; // first: patches URL handling when served under a path prefix
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import { applyPrefs, useUI } from "./state/ui";
import { PANE } from "./lib/api";

applyPrefs(useUI.getState());
// Live demo panes are half a screen wide: render the app slightly smaller there (rem-based, so it all scales).
if (PANE) document.documentElement.classList.add("in-pane");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
