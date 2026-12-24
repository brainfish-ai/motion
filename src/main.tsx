import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles/base.css";
import "./styles/bot.css";
import "./styles/studio.css";
import "./styles/nodes.css";
import "./styles/models.css";
import "./styles/launcher.css";
import "./styles/viewport.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
