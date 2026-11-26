import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/fonts";
import "./styles/theme.css";
import "./brand.css";
import "./tenor.css";
import { App } from "./App";
import { installKeyboardHandling } from "./lib/softKeyboard";
import { installSquircles } from "./lib/squircle";

installKeyboardHandling();
installSquircles();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
