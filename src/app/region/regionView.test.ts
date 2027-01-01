import { afterEach, describe, expect, it, vi } from "vitest";
import { catalog } from "../../core/catalog";
import { DEFAULT_CONSTANT_TABLE_FILTERS, restoreConstantFilters } from "../../core/catalog/constantTable";
import { EMPTY_RECORDS_FILTERS, type RecordsFilters, restoreRecordsFilters } from "../../features/records/recordsView";
import { consumeRegionView, saveRegionView, type RegionView } from "./regionView";

const charts = [14.0, 14.2, 15.1].map(constant => ({
  ...catalog[0], difficulty: "MAS" as const, version: "VERSE", genre: "原创",
  level: String(Math.floor(constant)), constant,
}));

describe("region switches", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("transfers the active panel once, only to its destination, even without motion", () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      setItem: (key: string, value: string) => storage.set(key, value),
      getItem: (key: string) => storage.get(key),
      removeItem: (key: string) => storage.delete(key),
    });
    const view: RegionView = { panel: "records", filters: EMPTY_RECORDS_FILTERS, filtersExpanded: true, showTolerance: true };
    saveRegionView("cn", false, view);
    expect(consumeRegionView("cn")).toEqual({ animate: false, view });
    expect(consumeRegionView("cn")).toBeUndefined();
    saveRegionView("jp", true, view);
    expect(consumeRegionView("cn")).toBeUndefined();
    expect(consumeRegionView("jp")).toBeUndefined();
    saveRegionView("jp", true, null);
    expect(consumeRegionView("jp")).toEqual({ animate: true, view: null });
    const op: RegionView = { panel: "overpower", scope: { field: "level", value: "15+" }, query: "2739", sort: "remaining" };
    saveRegionView("jp", false, op);
    expect(consumeRegionView("jp")).toEqual({ animate: false, view: op });
    expect(consumeRegionView("jp")).toBeUndefined();
    const rates: RegionView = {
      panel: "rates", filters: { difficulty: "EXP", level: "14", constant: "14.0", metric: "sssPlus", ascending: true },
    };
    saveRegionView("cn", true, rates);
    expect(consumeRegionView("cn")).toEqual({ animate: true, view: rates });
  });

  it("resets unavailable choices before checking the remaining constant", () => {
    const filters: RecordsFilters = {
      ...EMPTY_RECORDS_FILTERS, query: "GIGA", difficulty: "MAS", level: "14", constant: "14.2",
      genre: "ORIGINAL", version: "MATE PLUS", source: "rin", sort: "score-ascending",
    };
    expect(restoreRecordsFilters(charts, ["lxns"], filters)).toEqual({ ...filters, genre: "", version: "", source: "" });
    const shared: RecordsFilters = { ...filters, genre: "原创", version: "VERSE", source: "lxns", constant: "14.3" };
    expect(restoreRecordsFilters(charts, ["lxns"], shared)).toEqual({ ...shared, constant: "" });
  });

  it("rebuilds all constants from the new catalog and respects an intentionally empty selection", () => {
    const saved = { ...DEFAULT_CONSTANT_TABLE_FILTERS, level: "14", selectionMode: "all" as const, constants: ["14.0", "14.1"] };
    expect(restoreConstantFilters(charts, saved)).toEqual({ ...saved, constants: ["14.0", "14.2"] });
    expect(restoreConstantFilters(charts, { ...saved, level: "15+" })).toEqual(DEFAULT_CONSTANT_TABLE_FILTERS);
    const single = { ...DEFAULT_CONSTANT_TABLE_FILTERS, constants: ["15.8"] };
    expect(restoreConstantFilters(charts, single)).toEqual(DEFAULT_CONSTANT_TABLE_FILTERS);
    expect(restoreConstantFilters(charts, { ...single, level: "15" }).constants).toEqual([]);
    expect(restoreConstantFilters(charts, { ...single, constants: [] }).constants).toEqual([]);
  });
});
