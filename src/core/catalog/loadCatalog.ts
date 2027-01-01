import songAliases from "../../data/shared/song-aliases.json";
import { isDifficulty, type CatalogChart } from "../../types/catalog";
import { chartKey } from "./chartKey";
import { normalizeSearchText } from "./search";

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
    const key = chartKey(item);
    if (seen.has(key)) {
      throw new Error(`曲库包含重复谱面：${key}`);
    }
    seen.add(key);
    return item;
  });
}

const aliasesById: Record<string, { title: string; aliases: string[] }> = songAliases;

export function loadBundledCatalog(data: unknown): CatalogChart[] {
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
