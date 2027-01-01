import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { catalog, catalogByKey } from "../../core/catalog";
import { getSongCharts } from "../../core/catalog/songDetails";
import type { CatalogChart } from "../../types/catalog";
import type { SingleRating } from "../../types/score";
import { SongDetailsDialog } from "./SongDetailsDialog";

it("offers a calculator on every available EXP, MAS and ULT even without a chart preview pack", () => {
  const chart = catalogByKey.get("6:BAS")!;
  const html = renderToStaticMarkup(createElement(SongDetailsDialog, {
    region: "cn", chart, charts: getSongCharts(chart.id), scores: {}, aliases: [], onClose: vi.fn(),
  }));
  expect([...html.matchAll(/aria-label="([A-Z]+) 容错计算"/g)].map(match => match[1])).toEqual(["EXP", "MAS", "ULT"]);
  expect(html.match(/容错<\/button>/g)).toHaveLength(3);
});

it("keeps manual entry available for missing totals and excludes absent difficulties", () => {
  const chart = catalogByKey.get("180:MAS")!;
  const expert = catalogByKey.get("180:EXP")!;
  const html = renderToStaticMarkup(createElement(SongDetailsDialog, {
    region: "jp", chart, charts: [{ ...chart, constant: null, level: "15" }, { ...expert, notes: undefined }],
    scores: {}, aliases: [], onClose: vi.fn(),
  }));
  expect(html).toContain('aria-label="EXP 容错计算"');
  expect(html).toContain('aria-label="MAS 容错计算"');
  expect(html).not.toContain('aria-label="ULT 容错计算"');
});

describe("song details BPM", () => {
  it.each([
    { bpm: 180, expected: "180" },
    { bpm: 182.5, expected: "182.5" },
    { bpm: null, expected: "—" },
  ])("displays $expected for BPM $bpm without inventing missing data", ({ bpm, expected }) => {
    const chart = { ...catalog[0], bpm };
    const html = renderToStaticMarkup(createElement(SongDetailsDialog, {
      region: "cn", chart, charts: [chart], scores: {}, aliases: [], onClose: vi.fn(),
    }));

    expect(html).toContain(`BPM</dt><dd>${expected}</dd>`);
  });
});

it("keeps the score for an unknown constant without inventing absent charts or a release date", () => {
  const chart: CatalogChart = { ...catalog[0], id: "unknown-release", difficulty: "BAS", level: "4", constant: null };
  const record: SingleRating = {
    id: chart.id, title: chart.title, difficulty: "BAS", constant: null, rating: null,
    score: 1_009_000, combo: "aj", source: "rin", updatedAt: "2026-11-01T00:00:00.000Z",
  };
  const html = renderToStaticMarkup(createElement(SongDetailsDialog, {
    region: "jp", chart, charts: [chart], scores: { [`${chart.id}:BAS`]: record }, aliases: [], onClose: vi.fn(),
  }));
  expect(html).toContain('class="song-details-region">日服</span>');
  expect([...html.matchAll(/song-details-difficulty">([A-Z]+)</g)].map(match => match[1])).toEqual(["BAS"]);
  expect(html).not.toContain("Lv.");
  expect(html).toContain('aria-label="BAS 定数">—</span>');
  expect(html).toContain('aria-label="BAS 成绩">1,009,000');
  expect(html).toContain("ALL JUSTICE");
  expect(html).not.toContain("song-details-release-date");
});

it.each(["fchain", "gold", "platinum"] as const)("hides %s in song details while keeping the grade and combo", fullChain => {
  const chart = catalogByKey.get("2537:MAS")!;
  const record: SingleRating = {
    id: chart.id, title: chart.title, difficulty: chart.difficulty, constant: chart.constant, rating: 17.1,
    score: 1_009_806, combo: "aj", fullChain, source: "rin", updatedAt: "2026-11-01T00:00:00.000Z",
  };
  const html = renderToStaticMarkup(createElement(SongDetailsDialog, {
    region: "cn", chart, charts: [chart], scores: { [`${chart.id}:MAS`]: record }, aliases: [], onClose: vi.fn(),
  }));
  expect(html).toContain("评级 SSS+");
  expect(html).toContain("score-combo-aj");
  expect(html).not.toContain("FCHAIN");
  expect(html).not.toContain("score-chain-");
});

it("distinguishes a missing credit from an absent chart and skips BAS and ADV", () => {
  const chart = catalogByKey.get("2537:MAS")!;
  const charts = getSongCharts(chart.id).map(c => c.difficulty === "MAS" ? { ...c, noteDesigner: undefined } : c);
  const html = renderToStaticMarkup(createElement(SongDetailsDialog, {
    region: "cn", chart, charts, scores: {}, aliases: [], onClose: vi.fn(),
  }));
  expect(html.match(/song-details-designer/g)).toHaveLength(2);
  expect(html).toContain("みぞれヤナギ");
  expect(html).toContain("暂未收录");
  expect(html).not.toContain("song-details-ult");
  expect([...html.matchAll(/song-details-difficulty">([A-Z]+)</g)].map(match => match[1])).toEqual(["BAS", "ADV", "EXP", "MAS"]);
});

it("shows the original release under the version even when opened from a later ULT chart", () => {
  const chart = catalogByKey.get("6:ULT")!;
  const html = renderToStaticMarkup(createElement(SongDetailsDialog, {
    region: "cn", chart, charts: getSongCharts(chart.id), scores: {}, aliases: [], onClose: vi.fn(),
  }));
  expect(html).toContain('class="song-details-region">国服</span>');
  expect(html.match(/<time /g)).toHaveLength(1);
  expect(html).toContain(`版本</dt><dd>${chart.version}<time`);
  expect(html).toContain('dateTime="2022-09-08"');
  expect(html).toContain('>2022/09/08</time>');
  expect(html).not.toContain("Lv.");
  const ultima = html.match(/<li class="song-details-chart song-details-ult">(.*?)<\/li>/)?.[1];
  expect(ultima).toContain('aria-label="ULT 定数">13.7</span>');
  expect(ultima).not.toContain("<time");
  expect(ultima).toContain("SUILOUYA　COLORS");
});
