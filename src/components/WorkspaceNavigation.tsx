import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { workspaceRegion } from "../core/regions";
import "./WorkspaceNavigation.css";

const regionalPanels = {
  cn: { id: "overpower", label: "OP", icon: "M13.5 2 4 13h7l-.5 9L20 10h-7z" },
  jp: { id: "rates", label: "达成率", icon: "m5 19 14-14M9 6.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0m11 11a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0" },
} as const;
export const regionalPanel = regionalPanels[workspaceRegion].id;

const PANELS = [
  { id: "b30", label: "BEST 30", icon: "M4 19v-6m5.3 6V8m5.4 11v-9M20 19V4" },
  { id: "records", label: "全部成绩", icon: "M4 5.5h.5M4 12h.5M4 18.5h.5M9 5.5h11M9 12h11M9 18.5h11" },
  { id: "constants", label: "定数表", icon: "M6 3.5h12a2.5 2.5 0 0 1 2.5 2.5v12a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 18V6A2.5 2.5 0 0 1 6 3.5ZM12 4v16M4 12h16" },
  { id: "titles", label: "称号", icon: "m12 2 3 4.2 5 1.6-3.1 4.1.2 5.2-5.1-1.7-5.1 1.7.2-5.2L4 7.8l5-1.6L12 2Zm-3.5 15-1 5 4.5-2 4.5 2-1-5" },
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
  const index = panelIndex(activePanel);
  // BEST 30 occupies roughly the same space as a four-character label.
  const layout = {
    "--nav-count": PANELS.length,
    "--nav-index": index,
    "--nav-letters": Math.min(PANELS[index].label.length, 4),
  } as CSSProperties;

  return <nav className="workspace-navigation-panel" aria-label="工作台导航" style={layout}>
    <ul>
      {PANELS.map(({ id, label, icon }) => {
        const active = activePanel === id;
        return <li key={id} className={active ? "is-current" : undefined}>
          <button type="button" aria-label={label} title={active ? undefined : label}
            aria-controls={workspacePanelId(id)} aria-current={active ? "page" : undefined}
            onClick={() => onSelect(id)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={icon} /></svg>
            <span>{label}</span>
          </button>
        </li>;
      })}
    </ul>
  </nav>;
}
