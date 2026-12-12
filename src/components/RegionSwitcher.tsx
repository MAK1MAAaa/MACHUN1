import { useEffect, useState } from "react";
import { selectWorkspaceRegion, workspaceRegion, type WorkspaceRegion } from "../core/regions";

const regions: ReadonlyArray<{ id: WorkspaceRegion; label: string }> = [
  { id: "cn", label: "国服" },
  { id: "jp", label: "日服" },
];

// Only the destination crosses the document boundary. Ordinary loads and reloads skip the transition.
const TRANSITION_KEY = "machun1-region-transition";
export const REGION_EXIT_MS = 300;
function consumeArrival() {
  try {
    const destination = sessionStorage.getItem(TRANSITION_KEY);
    sessionStorage.removeItem(TRANSITION_KEY);
    return destination === workspaceRegion;
  } catch { return false; }
}
export const regionArrival = consumeArrival();

export function useRegionTransition() {
  const [destination, setDestination] = useState<WorkspaceRegion>();

  useEffect(() => {
    if (!destination) return;
    const timer = window.setTimeout(() => {
      try { sessionStorage.setItem(TRANSITION_KEY, destination); }
      catch { /* Navigation still works when session storage is disabled. */ }
      selectWorkspaceRegion(destination);
    }, REGION_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [destination]);

  function switchRegion(region: WorkspaceRegion) {
    if (destination || region === workspaceRegion) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) selectWorkspaceRegion(region);
    else setDestination(region);
  }

  return { destination, switchRegion };
}

interface RegionSwitcherProps {
  disabled?: boolean;
  destination?: WorkspaceRegion;
  onSelect?: (region: WorkspaceRegion) => void;
}

export function RegionSwitcher({ disabled = false, destination, onSelect = selectWorkspaceRegion }: RegionSwitcherProps) {
  return <div className="region-switcher" role="group" aria-label="工作台区服" data-region={destination ?? workspaceRegion}>
    {regions.map(({ id, label }) => <button key={id} type="button" aria-pressed={id === workspaceRegion}
      disabled={disabled && id !== workspaceRegion} onClick={() => onSelect(id)}>{label}</button>)}
  </div>;
}
