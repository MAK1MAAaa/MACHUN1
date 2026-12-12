import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { WorkspaceApp } from "./components/WorkspaceApp";
import { connectAndroidBridge } from "./core/androidBridge";
import { isIosApp } from "./core/iosBridge";
import "./styles.css";
import "./mobile.css";
import "./workspace.css";

if (isIosApp()) document.documentElement.classList.add("machun-ios");

const root = createRoot(document.getElementById("root")!);
void connectAndroidBridge().then(
  () => root.render(<StrictMode><WorkspaceApp /></StrictMode>),
  error => root.render(<main role="alert">{error.message}</main>),
);
