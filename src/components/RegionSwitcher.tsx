import { useEffect, useRef, useState, type Ref } from "react";
import { selectWorkspaceRegion, workspaceRegion } from "../core/regions";
import type { WorkspaceRegion } from "../types/workspace";
import { consumeRegionView, saveRegionView, type RegionView } from "../core/regionView";

const regions: ReadonlyArray<{ id: WorkspaceRegion; label: string }> = [
  { id: "cn", label: "国服" },
  { id: "jp", label: "日服" },
];

export const REGION_EXIT_MS = 300;
const arrival = consumeRegionView(workspaceRegion);
export const regionArrival = arrival?.animate ?? false;
export const initialRegionView = arrival?.view;

export interface RegionViewProps<Panel extends RegionView["panel"]> {
  initialView?: Extract<RegionView, { panel: Panel }>;
  viewRef?: Ref<RegionView>;
}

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
    {regions.map(({ id, label }) => <button key={id} type="button" aria-pressed={id === workspaceRegion}
      disabled={disabled && id !== workspaceRegion} onClick={() => onSelect(id)}>{label}</button>)}
  </div>;
}
