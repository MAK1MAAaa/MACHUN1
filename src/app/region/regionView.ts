import type { Ref } from "react";
import type { TitlePlate } from "../../types/catalog";
import type { WorkspaceRegion } from "../../types/workspace";
import type { RateFilters } from "../../features/achievement-rates/achievementRates";
import type { ConstantTableFilters } from "../../core/catalog/constantTable";
import type { OverPowerFilter } from "../../core/score/overPower";
import type { RecordsFilters } from "../../features/records/recordsView";
import type { TitleDifficulty } from "../../features/titles/titleProgress";

export type RegionView =
  | { panel: "overpower"; scope: OverPowerFilter; query: string; sort: "value" | "remaining" | "progress" }
  | { panel: "rates"; filters: RateFilters }
  | { panel: "records"; filters: RecordsFilters; filtersExpanded: boolean; showTolerance?: boolean }
  | { panel: "constants"; filters: ConstantTableFilters; showScores: boolean }
  | { panel: "titles"; version: string; difficulty: TitleDifficulty; plate: TitlePlate; groupByLevel?: boolean };

export interface RegionViewProps<Panel extends RegionView["panel"]> {
  initialView?: Extract<RegionView, { panel: Panel }>;
  viewRef?: Ref<RegionView>;
}

const TRANSITION_KEY = "machun1-region-transition";

// A switch replaces the document. Only the active panel's controls cross that boundary.
export function saveRegionView(destination: WorkspaceRegion, animate: boolean, view: RegionView | null) {
  try {
    sessionStorage.setItem(TRANSITION_KEY, JSON.stringify({ destination, animate, view }));
  } catch { /* Navigation still works when session storage is disabled. */ }
}

export function consumeRegionView(region: WorkspaceRegion) {
  try {
    const saved = sessionStorage.getItem(TRANSITION_KEY);
    if (!saved) return;
    sessionStorage.removeItem(TRANSITION_KEY);
    const { destination, animate, view } = JSON.parse(saved) as {
      destination: WorkspaceRegion; animate: boolean; view: RegionView | null;
    };
    if (destination !== region) return;
    const valid = view?.panel === "titles" || view?.panel === "overpower"
      || ((view?.panel === "records" || view?.panel === "constants" || view?.panel === "rates")
        && view.filters && typeof view.filters === "object");
    return { animate: animate === true, view: valid ? view : null };
  } catch { return; }
}
