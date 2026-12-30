import { isDifficulty, type CatalogChart, type ScoreSource, type WorkspaceRegion } from "../types";
import { DEFAULT_CONSTANT_TABLE_FILTERS, type ConstantTableFilters } from "./constantTable";
import {
  EMPTY_RECORDS_FILTERS, getAvailableChartConstants, reconcileRecordsChartFilters,
  resolveChartLevelSelection, type RecordsFilters,
} from "./recordsView";
import type { TitleDifficulty, TitlePlate } from "./titleProgress";

export type RegionView =
  | { panel: "overpower" | "rates" }
  | { panel: "records"; filters: RecordsFilters; page: number; filtersExpanded: boolean; showTolerance?: boolean }
  | { panel: "constants"; filters: ConstantTableFilters; showScores: boolean }
  | { panel: "titles"; version: string; difficulty: TitleDifficulty; plate: TitlePlate; groupByLevel?: boolean };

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
    // Only the navigation slot is shared. OP and achievement rates have unrelated filters.
    if (view?.panel === "overpower" || view?.panel === "rates") {
      const target: RegionView = { panel: region === "cn" ? "overpower" : "rates" };
      return { animate: animate === true, view: target };
    }
    const valid = view?.panel === "titles"
      || ((view?.panel === "records" || view?.panel === "constants") && view.filters && typeof view.filters === "object");
    return { animate: animate === true, view: valid ? view : null };
  } catch { return; }
}

function restoreChartFilters(charts: readonly CatalogChart[], saved: RecordsFilters | ConstantTableFilters) {
  const difficulty: RecordsFilters["difficulty"] = isDifficulty(saved.difficulty) && charts.some(c => c.difficulty === saved.difficulty)
    ? saved.difficulty : "";
  return {
    difficulty,
    level: saved.level,
    genre: charts.some(c => c.genre === saved.genre) ? saved.genre : "",
    version: charts.some(c => c.version === saved.version) ? saved.version : "",
  };
}

export function restoreRecordsFilters(charts: readonly CatalogChart[], sources: readonly ScoreSource[], saved: RecordsFilters): RecordsFilters {
  const sort = saved.sort;
  return reconcileRecordsChartFilters(charts, {
    ...restoreChartFilters(charts, saved),
    constant: saved.constant || "",
    query: typeof saved.query === "string" ? saved.query : "",
    source: saved.source && sources.includes(saved.source) ? saved.source : "",
    includeUnplayed: typeof saved.includeUnplayed === "boolean" ? saved.includeUnplayed : EMPTY_RECORDS_FILTERS.includeUnplayed,
    sort: sort === "rating-ascending" || sort === "score-ascending" || sort === "score-descending" ? sort : EMPTY_RECORDS_FILTERS.sort,
  });
}

export function restoreConstantFilters(charts: readonly CatalogChart[], saved: ConstantTableFilters): ConstantTableFilters {
  const filters = restoreChartFilters(charts, saved);
  filters.level = resolveChartLevelSelection(charts, filters.difficulty, filters.level);
  const available = getAvailableChartConstants(charts, filters);
  if (saved.selectionMode === "all" && filters.level && available.length) {
    return { ...filters, selectionMode: "all", constants: available };
  }
  // Preserve an explicitly empty selection. The initial 14.0 is only valid for some levels.
  const selection = saved.selectionMode === "all" ? undefined : saved.constants?.[0];
  const constants = selection && available.includes(selection) ? [selection]
    : saved.constants?.length ? DEFAULT_CONSTANT_TABLE_FILTERS.constants.filter(value => available.includes(value)) : [];
  return { ...filters, selectionMode: "single", constants };
}
