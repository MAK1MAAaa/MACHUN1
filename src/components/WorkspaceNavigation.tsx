import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import "./WorkspaceNavigation.css";

const PANELS = [
  { id: "b30", label: "BEST 30", icon: "M4 15.5v-4m4 4v-7m4 7v-5m4 5v-11" },
  { id: "records", label: "全部成绩", icon: "M7 5.5h9m-9 4.5h9m-9 4.5h9M4 5.5h.01M4 10h.01M4 14.5h.01" },
  { id: "constants", label: "定数表", icon: "M4 4h12v12H4zM4 10h12m-6-6v12" },
  { id: "titles", label: "称号", icon: "M10 3.5l2 2.8 3.5.6-1.9 2.8.2 3.5-3.8-1-3.8 1 .2-3.5-1.9-2.8 3.5-.6zM7.8 13l-1 3.5 3.2-1 3.2 1-1-3.5" },
] as const;

export type WorkspacePanel = (typeof PANELS)[number]["id"];

export function workspacePanelId(panel: WorkspacePanel): string {
  return `workspace-panel-${panel}`;
}

function panelIndex(panel: WorkspacePanel) {
  return PANELS.findIndex(item => item.id === panel);
}

export function useWorkspacePanels() {
  const mainRef = useRef<HTMLElement>(null);
  const [selectedPanel, selectPanel] = useState<WorkspacePanel>("b30");
  const [{ activePanel, direction }, setVisible] = useState<{
    activePanel: WorkspacePanel;
    direction?: "forward" | "backward";
  }>({ activePanel: "b30" });

  // The indicator follows the latest click while the previous panel is still visible.
  useLayoutEffect(() => {
    const main = mainRef.current;
    if (!main || selectedPanel === activePanel) return;
    const forward = panelIndex(selectedPanel) > panelIndex(activePanel);
    const showPanel = () => setVisible({ activePanel: selectedPanel, direction: forward ? "forward" : "backward" });
    if (!main.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      showPanel();
      return;
    }
    // Keep the card surface still. The outgoing content picks up from its current
    // pose even when the user changes direction halfway through an entrance.
    const parts = main.querySelectorAll<HTMLElement>(
      ":scope > :not([hidden]) :is(.b30-toolbar, .b30-preview, .workspace-section-header, .workspace-section-content)",
    );
    const exits = Array.from(parts, part => part.animate(
      { opacity: 0.16, transform: `translateX(${forward ? -10 : 10}px)` },
      { duration: 110, easing: "cubic-bezier(0.4, 0, 0.8, 0.56)", fill: "forwards", id: "panel-depart" },
    ));
    if (!exits.length) {
      showPanel();
      return;
    }
    exits[0].onfinish = showPanel;
    return () => {
      exits[0].onfinish = null;
      exits.forEach(animation => animation.cancel());
    };
  }, [activePanel, selectedPanel]);

  useLayoutEffect(() => {
    if (direction) window.scrollTo({ top: 0, behavior: "instant" });
  }, [activePanel, direction]);

  return { mainRef, selectedPanel, activePanel, selectPanel, direction };
}

const POSITION_KEY = "machun1-navigation-position";
type Position = { x: number; y: number };
type Drag = {
  id: number;
  start: Position;
  area: DOMRect;
  button: DOMRect;
  grip: Position;
  moved: boolean;
};

function clamp(value: number) {
  return Math.max(0, Math.min(1, value));
}

function snapToEdge({ area, button, grip }: Drag, clientX: number, clientY: number): Position {
  // Pick the closest edge in pixels using the circle's centre, then fit the restored pill.
  const x = clientX - area.left + (0.5 - grip.x) * button.height;
  const y = clientY - area.top + (0.5 - grip.y) * button.height;
  const left = clamp((x - button.width / 2) / Math.max(1, area.width - button.width));
  const top = clamp((y - button.height / 2) / Math.max(1, area.height - button.height));
  if (Math.min(x, area.width - x) < Math.min(y, area.height - y)) {
    return { x: x < area.width / 2 ? 0 : 1, y: top };
  }
  return { x: left, y: y < area.height / 2 ? 0 : 1 };
}

function loadPosition(): Position {
  try {
    const saved = JSON.parse(localStorage.getItem(POSITION_KEY) ?? "null");
    if (Number.isFinite(saved?.x) && Number.isFinite(saved?.y)) return { x: clamp(saved.x), y: clamp(saved.y) };
  } catch { /* Storage may be unavailable in a web view. */ }
  return { x: 1, y: 1 };
}

export function WorkspaceNavigation({ activePanel, onSelect }: {
  activePanel: WorkspacePanel;
  onSelect: (panel: WorkspacePanel) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [position, setPosition] = useState(loadPosition);
  const [motion, setMotion] = useState<"idle" | "dragging" | "settling">("idle");
  const drag = useRef<Drag | null>(null);
  const skipClick = useRef(false);
  const listId = useId();
  const navigation = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const currentItem = useRef<HTMLButtonElement>(null);

  function startDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0 || drag.current || !navigation.current) return;
    const area = navigation.current.getBoundingClientRect();
    const button = event.currentTarget.getBoundingClientRect();
    event.currentTarget.setPointerCapture(event.pointerId);
    skipClick.current = false;
    drag.current = {
      id: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      area, button, moved: false,
      grip: { x: (event.clientX - button.left) / button.width, y: (event.clientY - button.top) / button.height },
    };
  }

  function moveDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    const active = drag.current;
    if (active?.id !== event.pointerId) return;
    if (!active.moved) {
      if (Math.hypot(event.clientX - active.start.x, event.clientY - active.start.y) < 6) return;
      active.moved = true;
      setExpanded(false);
      setMotion("dragging");
    }
    // Keep the grab point under the finger as the label contracts, without measuring each frame.
    const { style } = event.currentTarget;
    style.setProperty("--drag-x", `${event.clientX - active.area.left}px - ${active.grip.x * 100}%`);
    style.setProperty("--drag-y", `${event.clientY - active.area.top}px - ${active.grip.y * 100}%`);
  }

  function endDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    const active = drag.current;
    if (active?.id !== event.pointerId) return;
    drag.current = null;
    if (!active.moved) return;
    skipClick.current = true;
    setMotion(window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "idle" : "settling");
    if (event.type !== "pointerup") return;
    const next = snapToEdge(active, event.clientX, event.clientY);
    setPosition(next);
    try { localStorage.setItem(POSITION_KEY, JSON.stringify(next)); }
    catch { /* Keep the position for the current page. */ }
  }

  useEffect(() => {
    if (!expanded) return;
    currentItem.current?.focus({ preventScroll: true });

    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !navigation.current?.contains(event.target)) setExpanded(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      setExpanded(false);
      toggle.current?.focus({ preventScroll: true });
    };
    const mobile = window.matchMedia("(max-width: 760px)");
    const closeOnDesktop = (event: MediaQueryListEvent) => {
      if (!event.matches) setExpanded(false);
    };

    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    mobile.addEventListener("change", closeOnDesktop);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
      mobile.removeEventListener("change", closeOnDesktop);
    };
  }, [expanded]);

  // Fractions of the available travel keep the button in bounds after rotation or a safe-area change.
  const placement = {
    "--nav-index": panelIndex(activePanel),
    "--nav-ratio-x": position.x,
    "--nav-ratio-y": position.y,
    "--nav-above": `${position.y}fr`,
    "--nav-below": `${1 - position.y}fr`,
  } as CSSProperties;

  return <div ref={navigation} className="workspace-navigation" data-expanded={expanded}
    style={placement} data-open-below={position.y < 0.5}
    onBlur={(event) => {
      if (expanded && event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) {
        setExpanded(false);
      }
    }}>
    <button ref={toggle} type="button" className="workspace-navigation-toggle" aria-expanded={expanded} aria-controls={listId}
      aria-label="导航" data-motion={motion}
      onAnimationEnd={event => {
        if (event.target === event.currentTarget && motion === "settling") setMotion("idle");
      }}
      onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag}
      onPointerCancel={endDrag} onLostPointerCapture={endDrag}
      onClick={event => {
        // Pointer capture can deliver a click after a drag. Keyboard activation has no click count.
        if (!skipClick.current || event.detail === 0) setExpanded(value => !value);
        skipClick.current = false;
      }}>
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d={expanded ? "M5 5l10 10M15 5L5 15" : "M4 4h4v4H4zm8 0h4v4h-4zm0 8h4v4h-4zm-8 0h4v4H4z"} />
      </svg>
      <span>导航</span>
    </button>
    <nav id={listId} className="workspace-navigation-panel" aria-label="工作台导航">
      <ul>
        {PANELS.map(({ id, label, icon }) => {
          const active = activePanel === id;
          return <li key={id}>
            <button ref={active ? currentItem : undefined} type="button" aria-controls={workspacePanelId(id)}
              aria-current={active ? "page" : undefined} onClick={() => {
                if (expanded) {
                  setExpanded(false);
                  toggle.current?.focus({ preventScroll: true });
                }
                onSelect(id);
              }}>
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d={icon} /></svg>
              {label}
            </button>
          </li>;
        })}
      </ul>
    </nav>
  </div>;
}
