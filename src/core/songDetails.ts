import detailData from "../data/song-chart-details.json";
import { isDifficulty, type CatalogChart } from "../types";
import { catalog } from "./catalog";

export type SongChartDetail = Pick<CatalogChart, "id" | "difficulty" | "level" | "constant" | "noteDesigner">
  & { notes?: CatalogChart["notes"] };

function indexSongCharts(details: readonly SongChartDetail[]): Map<string, SongChartDetail[]> {
  const next = new Map<string, SongChartDetail[]>();
  const seen = new Set<string>();
  // Catalog charts take precedence over detail-only rows from old snapshots.
  for (const chart of [...catalog, ...details]) {
    const { id, difficulty, level, constant } = chart;
    if (!id || !isDifficulty(difficulty)
      || (constant === null ? !level : !Number.isFinite(constant) || constant <= 0)) throw new Error("详情谱面无效");
    const key = `${id}:${difficulty}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const rows = next.get(id) ?? [];
    rows.push(chart);
    next.set(id, rows);
  }
  return next;
}

let chartsBySong = indexSongCharts(detailData as SongChartDetail[]);

export function getSongCharts(id: string): readonly SongChartDetail[] {
  return chartsBySong.get(id) ?? [];
}

export function installSongChartDetails(details: SongChartDetail[]): void {
  chartsBySong = indexSongCharts(details);
}
