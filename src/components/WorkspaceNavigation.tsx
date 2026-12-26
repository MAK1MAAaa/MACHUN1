import { useLayoutEffect, useRef, useState } from "react";
import { workspaceRegion } from "../core/regions";
import "./WorkspaceNavigation.css";

const regionalPanels = {
  cn: { id: "overpower", label: "OP", icon: "M11.5 2 4 11h5l-.5 7L16 9h-5z" },
  jp: { id: "rates", label: "达成率", icon: "M4.5 15.5l11-11M8 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M16 14a2 2 0 1 1-4 0 2 2 0 1 1 4 0" },
} as const;
export const regionalPanel = regionalPanels[workspaceRegion].id;

const PANELS = [
  { id: "b30", label: "BEST 30", icon: "M4 15.5v-4m4 4v-7m4 7v-5m4 5v-11" },
  { id: "records", label: "全部成绩", icon: "M7 5.5h9m-9 4.5h9m-9 4.5h9M4 5.5h.01M4 10h.01M4 14.5h.01" },
  { id: "constants", label: "定数表", icon: "M3 16h14M5.5 16v-4m3 4V8m3 8V5m3 11v-6" },
  { id: "titles", label: "称号", icon: "M10 3.5l2 2.8 3.5.6-1.9 2.8.2 3.5-3.8-1-3.8 1 .2-3.5-1.9-2.8 3.5-.6zM7.8 13l-1 3.5 3.2-1 3.2 1-1-3.5" },
  regionalPanels[workspaceRegion],
] as const;

export type WorkspacePanel = (typeof PANELS)[number]["id"];

export function workspacePanelId(panel: WorkspacePanel): string {
  return `workspace-panel-${panel}`;
}

function panelIndex(panel: WorkspacePanel) {
  return PANELS.findIndex(item => item.id === panel);
}

export function useWorkspacePanels(initialPanel: WorkspacePanel = "b30") {
  const [{ activePanel, direction }, setView] = useState<{
    activePanel: WorkspacePanel;
    direction?: "forward" | "backward";
  }>({ activePanel: initialPanel });
  const outgoing = useRef<{ panel: HTMLElement; bounds: DOMRect; height: number } | null>(null);

  function selectPanel(panel: WorkspacePanel) {
    if (panel === activePanel) return;
    const current = document.getElementById(workspacePanelId(activePanel));
    if (current?.animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      // Measure before the swap so WebKit need not lay out the new page twice.
      const bounds = current.getBoundingClientRect();
      const height = Math.min(window.innerHeight, bounds.bottom) - Math.max(0, bounds.top);
      if (height > 0) outgoing.current = { panel: current, bounds, height };
    }
    if (window.scrollY) window.scrollTo({ top: 0, behavior: "instant" });
    setView({ activePanel: panel, direction: panelIndex(panel) > panelIndex(activePanel) ? "forward" : "backward" });
  }

  useLayoutEffect(() => {
    const exit = outgoing.current;
    outgoing.current = null;
    if (!exit) return;

    // Freeze only the visible slice of the old list while the destination returns to the top.
    const { panel, bounds, height } = exit;
    panel.inert = true;
    panel.style.inset = `${Math.max(0, bounds.top)}px auto auto ${bounds.left}px`;
    panel.style.width = bounds.width + "px";
    panel.style.height = height + "px";
    if (bounds.top < 0) panel.scrollTop = -bounds.top;
    const departure = panel.animate([
      { opacity: 1, filter: "blur(0px)" },
      { opacity: 0, filter: "blur(4px)" },
    ], { duration: 190, easing: "cubic-bezier(0.32, 0, 0.22, 1)", fill: "forwards", id: "panel-depart" });
    function clear() {
      departure.onfinish = null;
      departure.cancel();
      panel.inert = false;
      panel.style.removeProperty("inset");
      panel.style.removeProperty("width");
      panel.style.removeProperty("height");
    }
    departure.onfinish = clear;
    return clear;
  }, [activePanel]);

  return { activePanel, selectPanel, direction };
}

export function WorkspaceNavigation({ activePanel, onSelect }: {
  activePanel: WorkspacePanel;
  onSelect: (panel: WorkspacePanel) => void;
}) {
  return <nav className="workspace-navigation" aria-label="工作台导航">
    <ul>
      {PANELS.map(({ id, label, icon }) => <li key={id}>
        <button type="button" aria-controls={workspacePanelId(id)}
          aria-current={activePanel === id ? "page" : undefined} onClick={() => onSelect(id)}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d={icon} /></svg>
          {label}
        </button>
      </li>)}
    </ul>
  </nav>;
}
