import { useEffect, useRef, useState } from "react";
import { selectWorkspaceRegion, workspaceRegion } from "../../platform/region";
import { REGIONS, REGION_RULES } from "../../core/regions/rules";
import type { WorkspaceRegion } from "../../types/workspace";
import { consumeRegionView, saveRegionView, type RegionView } from "./regionView";

export const REGION_EXIT_MS = 300;
const arrival = consumeRegionView(workspaceRegion);
export const regionArrival = arrival?.animate ?? false;
export const initialRegionView = arrival?.view;

export function useRegionTransition() {
  const [destination, setDestination] = useState<WorkspaceRegion>();
  const viewRef = useRef<RegionView>(null);

  useEffect(() => {
    if (!destination) return;
    const timer = window.setTimeout(() => {
      saveRegionView(destination, true, viewRef.current);
      selectWorkspaceRegion(destination);
    }, REGION_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [destination]);

  function switchRegion(region: WorkspaceRegion) {
    if (destination || region === workspaceRegion) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      saveRegionView(region, false, viewRef.current);
      selectWorkspaceRegion(region);
    } else setDestination(region);
  }

  return { destination, switchRegion, viewRef };
}

interface RegionSwitcherProps {
  disabled?: boolean;
  destination?: WorkspaceRegion;
  onSelect?: (region: WorkspaceRegion) => void;
}

export function RegionSwitcher({ disabled = false, destination, onSelect = selectWorkspaceRegion }: RegionSwitcherProps) {
  return <div className="region-switcher" role="group" aria-label="工作台区服" data-region={destination ?? workspaceRegion}>
    {REGIONS.map(id => <button key={id} type="button" aria-pressed={id === workspaceRegion}
      disabled={disabled && id !== workspaceRegion} onClick={() => onSelect(id)}>{REGION_RULES[id].label}</button>)}
  </div>;
}
