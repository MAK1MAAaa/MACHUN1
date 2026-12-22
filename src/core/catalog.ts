import catalogData from "../data/catalog.json";
import sources from "../data/catalog-sources.json";
import jpCatalogData from "../data/jp/catalog.json";
import archivedJpCovers from "../data/jp/archived-covers.json";
import songAliases from "../data/song-aliases.json";
import type { CatalogSnapshot } from "../accountTypes";
import { isDifficulty, type CatalogChart } from "../types";
import { installChartReleaseDates } from "./chartReleaseDates";
import { normalizeSearchText } from "./search";

export let CATALOG_DATE = sources.date;
export let CATALOG_VERSION = sources.version;
export let CATALOG_GAME_VERSION = sources.versionName;
export let CATALOG_DISPLAY_NAME = sources.gameTitle;

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export function isCatalogChart(value: unknown): value is CatalogChart {
  if (!value || typeof value !== "object") return false;
  const chart = value as Record<string, unknown>;
  const validLevel = typeof chart.level === "string" && /^[1-9]\d?\+?$/.test(chart.level);
  return (
    typeof chart.id === "string" &&
    chart.id.length > 0 &&
    typeof chart.title === "string" &&
    chart.title.length > 0 &&
    isDifficulty(chart.difficulty) &&
    (chart.noteDesigner === undefined || (typeof chart.noteDesigner === "string" && chart.noteDesigner.trim().length > 0)) &&
    (chart.level === undefined || validLevel) &&
    (chart.constant === null ? validLevel
      : typeof chart.constant === "number" && Number.isFinite(chart.constant) && chart.constant > 0) &&
    typeof chart.genre === "string" &&
    chart.genre.trim().length > 0 &&
    typeof chart.version === "string" &&
    chart.version.trim().length > 0 &&
    Array.isArray(chart.nickname) &&
    chart.nickname.every((nickname) => typeof nickname === "string") &&
    typeof chart.coverUrl === "string" &&
    (chart.coverUrl === "" || /^https:\/\//.test(chart.coverUrl)) &&
    (chart.bpm === null || (typeof chart.bpm === "number" && Number.isFinite(chart.bpm) && chart.bpm > 0)) &&
    typeof chart.notes === "object" &&
    chart.notes !== null &&
    isNonNegativeInteger((chart.notes as Record<string, unknown>).total) &&
    isNonNegativeInteger((chart.notes as Record<string, unknown>).tap) &&
    isNonNegativeInteger((chart.notes as Record<string, unknown>).hold) &&
    isNonNegativeInteger((chart.notes as Record<string, unknown>).slide) &&
    isNonNegativeInteger((chart.notes as Record<string, unknown>).air) &&
    isNonNegativeInteger((chart.notes as Record<string, unknown>).flick)
  );
}

export function validateCatalog(value: unknown): CatalogChart[] {
  if (!Array.isArray(value)) {
    throw new Error("曲库格式无效");
  }

  const seen = new Set<string>();
  return value.map((item) => {
    if (!isCatalogChart(item)) {
      throw new Error("曲库包含无效谱面");
    }
    const key = `${item.id}:${item.difficulty}`;
    if (seen.has(key)) {
      throw new Error(`曲库包含重复谱面：${key}`);
    }
    seen.add(key);
    return item;
  });
}

const aliasesById: Record<string, { title: string; aliases: string[] }> = songAliases;

function loadBundledCatalog(data: unknown): CatalogChart[] {
  // Each region has its own original nicknames, shared by all difficulties of a song.
  const merged = new Map<string, string[]>();
  return validateCatalog(data).map(chart => {
    const extra = aliasesById[chart.id];
    if (!extra || extra.title !== chart.title) return chart;
    let nickname = merged.get(chart.id);
    if (!nickname) {
      const known = new Set(chart.nickname.map(normalizeSearchText));
      nickname = chart.nickname.concat(extra.aliases.filter(alias => !known.has(normalizeSearchText(alias))));
      merged.set(chart.id, nickname);
    }
    return { ...chart, nickname };
  });
}

export const bundledJpCatalog = loadBundledCatalog(jpCatalogData);
const coverBySongId = new Map<string, string>(Object.entries(archivedJpCovers));
for (const { id, coverUrl } of bundledJpCatalog) coverBySongId.set(id, coverUrl);
export const bundledCnCatalog = loadBundledCatalog(catalogData).map(chart => ({
  ...chart,
  coverUrl: coverBySongId.get(chart.id) ?? "",
}));
export let catalog = bundledCnCatalog;

export let catalogByKey: Map<string, CatalogChart> = new Map(
  catalog.map((chart) => [`${chart.id}:${chart.difficulty}`, chart] as const),
);

/** Install the regional catalog before mounting its workspace. */
export function installCatalogSnapshot(snapshot: Omit<CatalogSnapshot, "details">): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(snapshot.date) || typeof snapshot.version !== "string" || !snapshot.version) throw new Error("曲库版本无效");
  const validated = snapshot.charts === bundledCnCatalog || snapshot.charts === bundledJpCatalog
    ? snapshot.charts : validateCatalog(snapshot.charts);
  if (!validated.length) throw new Error("数据库曲库为空");
  catalog = validated;
  catalogByKey = new Map(catalog.map(chart => [`${chart.id}:${chart.difficulty}`, chart]));
  CATALOG_DATE = snapshot.date;
  CATALOG_VERSION = snapshot.version;
  CATALOG_GAME_VERSION = snapshot.gameVersion ?? sources.versionName;
  CATALOG_DISPLAY_NAME = snapshot.displayName ?? sources.gameTitle;
  installChartReleaseDates(snapshot.releaseDates);
}
