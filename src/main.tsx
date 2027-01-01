import { StrictMode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { regionArrival } from "./app/region/RegionSwitcher";
import { WorkspaceApp } from "./app/WorkspaceApp";
import { connectAndroidBridge, isAndroidApp } from "./platform/android/bridge";
import { isIosApp } from "./platform/ios/bridge";
import "./styles/variables.css";
import "./styles/base.css";
import "./styles/shell.css";
import "./styles/controls.css";
import "./styles/sources.css";
import "./styles/records.css";
import "./styles/overlays.css";
import "./styles/responsive.css";
import "./styles/mobile.css";
import "./styles/workspace.css";

if (isIosApp()) document.documentElement.classList.add("machun-ios");

// WebKit can keep focus-visible on a field or a dialog button after a tap.
document.addEventListener("pointerdown", () => document.documentElement.classList.remove("keyboard-nav"), true);
document.addEventListener("keydown", event => {
  if (event.key === "Tab" || event.key.startsWith("Arrow")) document.documentElement.classList.add("keyboard-nav");
}, true);

const root = createRoot(document.getElementById("root")!);
const render = () => root.render(
  <StrictMode>
    <WorkspaceApp />
  </StrictMode>,
);

// Commit the destination header before the browser paints the new document.
void connectAndroidBridge().then(
  () => {
    if (isAndroidApp()) document.documentElement.classList.add("machun-android");
    if (regionArrival) flushSync(render); else render();
  },
  error => root.render(<main role="alert">{error.message}</main>),
);
