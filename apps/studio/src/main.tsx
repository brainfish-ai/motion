import "@fontsource-variable/geist";
import "@fontsource-variable/jetbrains-mono";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles/base.css";
import "./styles/bot.css";
import "./styles/studio.css";
import "./styles/code.css";
import "./styles/play.css";
import "./styles/models.css";
import "./styles/launcher.css";
import "./styles/viewport.css";
import "./styles/publish.css";
import "./styles/film.css";

if (new URLSearchParams(window.location.search).get("harness") === "render") {
  void import("./viewport3d/harness").then(({ installHarness }) => installHarness());
} else {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
