import type { CatalogChart, Difficulty, ScoreAchievements, ScoreSource, SingleRating } from "../types";
import { B30_SIZE, chartKey, compareRatings, getB30, isRankedScore, rankScores, type RankedScore } from "./b30";
import { SCORE_SOURCE_LABELS } from "./sources";
import { scoreBadges, type ScoreBadge } from "./scoreBadges";
import { mergeScoreAchievements } from "./scoreAchievements";
import { drawExportBrand } from "./exportBrand";
import { drawSparkles, roundRect, scoreFill, waitForFonts } from "./exportCanvas";
import { loadExportCovers } from "./exportCovers";
import { GAME_VERSION_ORDER } from "./recordsView";
import { CATALOG_GAME_VERSION } from "./catalog";
import { buildOverPower, formatOp, sumOverPower, type OverPowerEntry } from "./overPower";

export interface B30ExportSlot extends ScoreAchievements {
  rank: number;
  id: string;
  title: string;
  difficulty: RankedScore["difficulty"];
  constant: number;
  score: number;
  rating: number;
  coverUrl: string;
  source: ScoreSource;
}

export interface B30ExportV3 {
  schemaVersion: 3;
  type: "machun1-b30";
  catalogVersion: string;
  exportedAt: string;
  summary: {
    filled: number;
    average: number;
  };
  b30: Array<B30ExportSlot | null>;
}

export interface AjB30Export extends Omit<B30ExportV3, "type"> {
  type: "machun1-aj-b30";
}

export interface OpB30ExportSlot extends Omit<B30ExportSlot, "rating" | "difficulty"> {
  difficulty: Difficulty;
  op: number;
  maximum: number;
}

export interface OpB30Export extends Omit<B30ExportV3, "type" | "summary" | "b30"> {
  type: "machun1-op-b30";
  summary: { filled: number; total: number; average: number };
  b30: Array<OpB30ExportSlot | null>;
}

export function createOpB30Export(
  scores: Record<string, SingleRating>,
  charts: readonly CatalogChart[],
  catalogVersion: string,
  exportedAt = new Date().toISOString(),
): OpB30Export {
  // Rank distinct songs with the same unrounded contributions and tie-break as the OP page.
  const ranked = buildOverPower(charts, scores).entries
    .filter((entry): entry is OverPowerEntry & { record: SingleRating } => !!entry.record)
    .sort((a, b) => b.value - a.value || b.maximum - a.maximum)
    .slice(0, B30_SIZE);
  const total = sumOverPower(ranked);
  const b30 = Array.from({ length: B30_SIZE }, (_, index): OpB30ExportSlot | null => {
    const entry = ranked[index];
    if (!entry || entry.chart.constant === null) return null;
    const { chart, record } = entry;
    return {
      rank: index + 1, id: chart.id, title: chart.title, difficulty: chart.difficulty,
      constant: entry.chart.constant, coverUrl: chart.coverUrl, score: record.score, source: record.source,
      op: entry.value, maximum: entry.maximum, ...mergeScoreAchievements(record, {}),
    };
  });
  return {
    schemaVersion: 3, type: "machun1-op-b30", catalogVersion, exportedAt,
    summary: { filled: ranked.length, total, average: total / B30_SIZE }, b30,
  };
}

export interface B50Export {
  schemaVersion: 3;
  type: "machun1-b50";
  catalogVersion: string;
  exportedAt: string;
  summary: {
    filled: number;
    average: number;
    oldFilled: number;
    newFilled: number;
    oldAverage: number;
    newAverage: number;
  };
  old30: Array<B30ExportSlot | null>;
  new20: Array<B30ExportSlot | null>;
}

export function createB50Export(
  scores: Iterable<SingleRating>,
  charts: Map<string, CatalogChart>,
  catalogVersion: string,
  exportedAt = new Date().toISOString(),
): B50Export {
  const currentGameVersionIndex = GAME_VERSION_ORDER.findIndex(version => version === CATALOG_GAME_VERSION);
  const oldVersions = new Set<string>(GAME_VERSION_ORDER.slice(0, Math.max(0, currentGameVersionIndex)));
  const old = new Map<string, RankedScore>();
  const fresh = new Map<string, RankedScore>();
  for (const record of scores) {
    if (!isRankedScore(record)) continue;
    const key = chartKey(record);
    const chart = charts.get(key);
    if (!chart) continue;
    const version = chart.version.normalize("NFKC").trim().toUpperCase();
    if (version !== CATALOG_GAME_VERSION && !oldVersions.has(version)) continue;
    const group = version === CATALOG_GAME_VERSION ? fresh : old;
    const previous = group.get(key);
    if (!previous) group.set(key, record);
    else {
      const best = compareRatings(record, previous) < 0 ? record : previous;
      group.set(key, { ...best, ...mergeScoreAchievements(previous, record) });
    }
  }
  const oldRanked = [...old.values()].sort(compareRatings).slice(0, 30);
  const newRanked = [...fresh.values()].sort(compareRatings).slice(0, 20);
  const slots = (records: RankedScore[], count: number): Array<B30ExportSlot | null> => Array.from({ length: count }, (_, index) => {
    const record = records[index];
    return record ? { rank: index + 1, id: record.id, title: record.title, difficulty: record.difficulty,
      constant: record.constant, score: record.score, rating: record.rating,
      coverUrl: charts.get(chartKey(record))!.coverUrl, source: record.source,
      ...mergeScoreAchievements(record, {}) } : null;
  });
  const oldTotal = oldRanked.reduce((sum, record) => sum + record.rating, 0);
  const newTotal = newRanked.reduce((sum, record) => sum + record.rating, 0);
  return {
    schemaVersion: 3, type: "machun1-b50", catalogVersion, exportedAt,
    summary: { filled: oldRanked.length + newRanked.length, average: (oldTotal + newTotal) / 50,
      oldFilled: oldRanked.length, newFilled: newRanked.length, oldAverage: oldTotal / 30, newAverage: newTotal / 20 },
    old30: slots(oldRanked, 30), new20: slots(newRanked, 20),
  };
}

export function createB30Export(
  scores: Iterable<SingleRating>,
  charts: Map<string, CatalogChart>,
  catalogVersion: string,
  exportedAt = new Date().toISOString(),
): B30ExportV3 {
  const ranked = getB30(scores);
  const total = ranked.reduce((sum, record) => sum + record.rating, 0);
  const b30 = Array.from({ length: B30_SIZE }, (_, index): B30ExportSlot | null => {
    const record = ranked[index];
    if (!record) return null;
    return {
      rank: index + 1,
      id: record.id,
      title: record.title,
      difficulty: record.difficulty,
      constant: record.constant,
      score: record.score,
      rating: record.rating,
      coverUrl: charts.get(chartKey(record))?.coverUrl ?? "",
      source: record.source,
      ...mergeScoreAchievements(record, {}),
    };
  });

  return {
    schemaVersion: 3,
    type: "machun1-b30",
    catalogVersion,
    exportedAt,
    summary: {
      filled: ranked.length,
      average: total / B30_SIZE,
    },
    b30,
  };
}

export function createAjB30Export(
  scores: Iterable<SingleRating>,
  charts: Map<string, CatalogChart>,
  catalogVersion: string,
  exportedAt = new Date().toISOString(),
): AjB30Export {
  const ajScores = Array.from(scores).filter((record) => record.combo === "aj" || record.combo === "ajc");
  return { ...createB30Export(ajScores, charts, catalogVersion, exportedAt), type: "machun1-aj-b30" };
}

export interface B30CandidatesExport extends B30ExportV3 {
  candidates: Array<B30ExportSlot | null>;
}

export function createB30CandidatesExport(
  scores: Iterable<SingleRating>,
  charts: Map<string, CatalogChart>,
  catalogVersion: string,
): B30CandidatesExport {
  const ranked = rankScores(scores);
  const data = createB30Export(ranked, charts, catalogVersion);
  const candidates = Array.from({ length: 20 }, (_, index): B30ExportSlot | null => {
    const record = ranked[B30_SIZE + index];
    if (!record) return null;
    return {
      rank: B30_SIZE + index + 1,
      id: record.id,
      title: record.title,
      difficulty: record.difficulty,
      constant: record.constant,
      score: record.score,
      rating: record.rating,
      coverUrl: charts.get(chartKey(record))?.coverUrl ?? "",
      source: record.source,
      ...mergeScoreAchievements(record, {}),
    };
  });
  return { ...data, candidates };
}

const DIFFICULTY_GRADIENTS: Record<Difficulty, readonly [string, string]> = {
  BAS: ["#22b773", "#047857"],
  ADV: ["#eca51c", "#b45309"],
  EXP: ["#f43f5e", "#be123c"],
  MAS: ["#8b5cf6", "#5b21b6"],
  ULT: ["#27272a", "#09090b"],
};

const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  BAS: "BASIC",
  ADV: "ADVANCED",
  EXP: "EXPERT",
  MAS: "MASTER",
  ULT: "ULTIMA",
};

function roundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  context.beginPath();
  roundRect(context, x, y, width, height, radius);
}

function titleLines(
  context: CanvasRenderingContext2D,
  title: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const characters = Array.from(title);
  const lines: string[] = [];
  let current = "";

  for (let index = 0; index < characters.length; index += 1) {
    const candidate = `${current}${characters[index]}`;
    if (context.measureText(candidate).width <= maxWidth) {
      current = candidate;
      continue;
    }
    if (lines.length === maxLines - 1) {
      let finalLine = `${current}${characters.slice(index).join("")}`;
      while (finalLine && context.measureText(`${finalLine}…`).width > maxWidth) {
        finalLine = finalLine.slice(0, -1);
      }
      lines.push(`${finalLine}…`);
      return lines;
    }
    if (current) lines.push(current);
    current = characters[index];
  }

  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

function drawCover(
  context: CanvasRenderingContext2D,
  image: HTMLImageElement | null | undefined,
  x: number,
  y: number,
  size: number,
): void {
  roundedRect(context, x, y, size, size, 8);
  context.save();
  context.clip();
  if (image) {
    const scale = Math.max(size / image.naturalWidth, size / image.naturalHeight);
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    context.drawImage(image, x + (size - width) / 2, y + (size - height) / 2, width, height);
  } else {
    const fallback = context.createLinearGradient(x, y, x + size, y + size);
    fallback.addColorStop(0, "#e9edf3");
    fallback.addColorStop(1, "#d7dfe9");
    context.fillStyle = fallback;
    context.fillRect(x, y, size, size);
    context.fillStyle = "#7d9db2";
    context.font = '700 12px Inter, "PingFang SC", sans-serif';
    context.textAlign = "center";
    context.fillText("NO COVER", x + size / 2, y + size / 2 + 4);
  }
  context.restore();
}

function drawCardBadge(
  context: CanvasRenderingContext2D,
  { label, colors, sparkles }: ScoreBadge,
  x: number,
  y: number,
  width: number,
): void {
  const height = 28;
  roundedRect(context, x, y, width, height, 7);
  context.fillStyle = scoreFill(context, colors.background, x, y, width, height);
  context.fill();
  context.strokeStyle = colors.border;
  context.lineWidth = 1.5;
  context.stroke();
  if (sparkles) drawSparkles(context, x, y, width, height);
  context.font = '800 17px "JetBrains Mono", ui-monospace, "SFMono-Regular", monospace';
  context.fillStyle = colors.color;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(label, x + width / 2, y + height / 2, width - 12);
}

function drawFilledCard(
  context: CanvasRenderingContext2D,
  slot: B30ExportSlot | OpB30ExportSlot,
  image: HTMLImageElement | null | undefined,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  context.save();
  roundedRect(context, x, y, width, height, 12);
  context.clip();
  const [gradStart, gradEnd] = DIFFICULTY_GRADIENTS[slot.difficulty];
  const cardBg = context.createLinearGradient(x, y, x + width, y + height - 39);
  cardBg.addColorStop(0, gradStart);
  cardBg.addColorStop(1, gradEnd);
  context.fillStyle = cardBg;
  context.fillRect(x, y, width, height);

  // Subtle luminous top-right sheen
  const sheen = context.createLinearGradient(x + width * 0.4, y, x + width, y + height * 0.65);
  sheen.addColorStop(0, "rgba(255, 255, 255, 0.14)");
  sheen.addColorStop(1, "rgba(255, 255, 255, 0)");
  context.fillStyle = sheen;
  context.fillRect(x, y, width, height - 39);

  context.fillStyle = "#ffffff";
  context.fillRect(x, y + height - 39, width, 39);
  context.fillStyle = "#e2e8f0";
  context.fillRect(x, y + height - 39, width, 1);

  const sourceLabel = SCORE_SOURCE_LABELS[slot.source];
  context.font = '800 10px "Plus Jakarta Sans", "PingFang SC", sans-serif';
  const sourceWidth = context.measureText(sourceLabel).width + 16;
  roundedRect(context, x + 8, y + 6, sourceWidth, 18, 9);
  context.fillStyle = "rgba(15, 23, 42, 0.34)";
  context.fill();
  context.strokeStyle = "rgba(255, 255, 255, 0.28)";
  context.lineWidth = 1;
  context.stroke();
  context.textAlign = "left";
  context.fillStyle = "#ffffff";
  context.fillText(sourceLabel, x + 16, y + 19);
  context.font = '900 15px "JetBrains Mono", ui-monospace, "SFMono-Regular", monospace';
  context.textAlign = "right";
  context.fillText(`#${String(slot.rank).padStart(2, "0")}`, x + width - 10, y + 20);

  const coverSize = height - 42;
  roundedRect(context, x + 8, y + 30, coverSize + 4, coverSize + 4, 10);
  context.fillStyle = "rgba(255, 255, 255, 0.96)";
  context.fill();
  drawCover(context, image, x + 10, y + 32, coverSize);
  const contentX = x + coverSize + 24;
  const contentWidth = width - coverSize - 36;
  context.textAlign = "left";
  context.fillStyle = "#ffffff";
  context.font = '800 20px "Plus Jakarta Sans", "Noto Sans SC", "PingFang SC", sans-serif';
  context.fillText(titleLines(context, slot.title, contentWidth, 1)[0] ?? "", contentX, y + 54);
  const score = slot.score.toLocaleString("en-US");
  if ("op" in slot) {
    context.font = '900 44px "JetBrains Mono", ui-monospace, monospace';
    context.fillText(formatOp(slot.op), contentX, y + 104, contentWidth - 116);
    context.font = '700 18px "JetBrains Mono", ui-monospace, monospace';
    context.fillStyle = "rgba(255, 255, 255, 0.88)";
    context.textAlign = "right";
    context.fillText(`/ ${formatOp(slot.maximum)} OP`, x + width - 12, y + 102, 110);
    context.textAlign = "left";
  } else {
    let scoreSize = 40;
    do {
      context.font = `900 ${scoreSize}px "JetBrains Mono", ui-monospace, "SFMono-Regular", monospace`;
      if (context.measureText(score).width <= contentWidth) break;
      scoreSize--;
    } while (scoreSize > 28);
    context.fillText(score, contentX, y + 104);
  }
  context.fillStyle = "rgba(255, 255, 255, 0.92)";
  context.font = '800 13px "Plus Jakarta Sans", "PingFang SC", sans-serif';
  context.fillText(`${DIFFICULTY_LABELS[slot.difficulty]} ${slot.constant.toFixed(1)}`, contentX, y + 133);
  context.textAlign = "right";
  if ("op" in slot) {
    context.font = '800 18px "JetBrains Mono", ui-monospace, monospace';
    context.fillText(score, x + width - 12, y + 133);
  } else {
    context.font = '800 12px "JetBrains Mono", ui-monospace, "SFMono-Regular", monospace';
    context.fillText(`Rating: ${slot.rating.toFixed(4)}`, x + width - 12, y + 133);
  }

  const badgeGap = 8;
  const badgeWidth = (contentWidth - badgeGap) / 2;
  scoreBadges(slot).forEach((badge, index) => {
    drawCardBadge(context, badge, contentX + index * (badgeWidth + badgeGap), y + height - 33, badgeWidth);
  });
  context.restore();
  roundedRect(context, x, y, width, height, 12);
  context.strokeStyle = "rgba(15, 23, 42, 0.14)";
  context.lineWidth = 1.25;
  context.stroke();
}

function drawEmptyCard(
  context: CanvasRenderingContext2D,
  rank: number,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  roundedRect(context, x, y, width, height, 12);
  context.fillStyle = "rgba(255, 255, 255, 0.72)";
  context.fill();
  context.strokeStyle = "#cbd5e1";
  context.lineWidth = 1.5;
  context.setLineDash([7, 7]);
  context.stroke();
  context.setLineDash([]);
  context.fillStyle = "#94a3b8";
  context.font = '800 13px "JetBrains Mono", ui-monospace, "SFMono-Regular", monospace';
  context.textAlign = "right";
  context.fillText(`#${String(rank).padStart(2, "0")}`, x + width - 12, y + 22);
  context.fillStyle = "#94a3b8";
  context.font = '800 13px "Plus Jakarta Sans", "PingFang SC", sans-serif';
  context.textAlign = "center";
  context.fillText("EMPTY SLOT", x + width / 2, y + height / 2 + 5);
}

export interface GeneratedB30Png {
  blob: Blob;
  filename: string;
  missingCovers: number;
}

export interface B30PngOptions {
  nickname?: string;
  coverRevision?: number;
}

function exportNickname(context: CanvasRenderingContext2D, value: string | undefined, maxWidth: number): string {
  const nickname = value?.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim() || "神秘游客";
  if (context.measureText(nickname).width <= maxWidth) return nickname;
  const characters = Array.from(nickname);
  while (characters.length && context.measureText(`${characters.join("")}…`).width > maxWidth) characters.pop();
  return `${characters.join("")}…`;
}

function drawOpSummary(context: CanvasRenderingContext2D, summary: OpB30Export["summary"], right: number) {
  context.save();
  context.textAlign = "right";
  for (const [label, value] of [["平均 OP", summary.average], ["合计 OP", summary.total]] as const) {
    const text = formatOp(value);
    context.font = '900 52px "JetBrains Mono", ui-monospace, monospace';
    context.fillStyle = "#0f172a";
    context.fillText(text, right, 85);
    right -= context.measureText(text).width + 18;
    context.font = '800 26px "Plus Jakarta Sans", "PingFang SC", sans-serif';
    context.fillStyle = "#536481";
    context.fillText(label, right, 81);
    right -= context.measureText(label).width + 56;
  }
  context.restore();
  return right;
}

export async function generateB30Png(data: B30ExportV3 | B30CandidatesExport | AjB30Export | OpB30Export | B50Export, options: B30PngOptions = {}): Promise<GeneratedB30Png> {
  const canvas = document.createElement("canvas");
  const withCandidates = "candidates" in data;
  const isB50 = data.type === "machun1-b50";
  const isAj = data.type === "machun1-aj-b30";
  const isOp = data.type === "machun1-op-b30";
  const slots = isB50 ? [...data.old30, ...data.new20] : withCandidates ? [...data.b30, ...data.candidates] : data.b30;
  const columns = 5;
  const rows = Math.ceil(slots.length / columns);
  const width = 2360;
  const margin = 40;
  const columnGap = 14;
  const rowGap = 12;
  const headerHeight = 132;
  const cardHeight = 188;
  const cardWidth = (width - margin * 2 - columnGap * (columns - 1)) / columns;
  const candidateGap = withCandidates ? 64 : 0;
  const b50SectionHeight = 48;
  const b50OldTop = headerHeight + b50SectionHeight;
  const b50NewHeading = b50OldTop + cardHeight * 6 + rowGap * 5 + 24;
  const b50NewTop = b50NewHeading + b50SectionHeight;
  const height = isB50 ? b50NewTop + cardHeight * 4 + rowGap * 3 + margin
    : headerHeight + cardHeight * rows + rowGap * (rows - 1) + margin + candidateGap;
  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext("2d");
  if (!context) throw new Error("当前浏览器不支持 Canvas 图片导出");
  const [, covers] = await Promise.all([
    waitForFonts(),
    loadExportCovers(slots.map(slot => slot?.coverUrl ?? ""), { revision: options.coverRevision }),
  ]);

  const canvasBg = context.createLinearGradient(0, 0, width, height);
  canvasBg.addColorStop(0, "#f6f8ff");
  canvasBg.addColorStop(0.5, "#f2f5fc");
  canvasBg.addColorStop(1, "#f7f4fb");
  context.fillStyle = canvasBg;
  context.fillRect(0, 0, width, height);

  // Top prismatic accent bar
  const accentBar = context.createLinearGradient(0, 0, width, 0);
  accentBar.addColorStop(0, "#4f46e5");
  accentBar.addColorStop(0.5, "#0ea5e9");
  accentBar.addColorStop(1, "#7c3aed");
  context.fillStyle = accentBar;
  context.fillRect(0, 0, width, 6);

  context.textAlign = "left";
  context.fillStyle = "#0f172a";
  const brandWidth = drawExportBrand(context, margin, headerHeight / 2);
  const nicknameX = margin + brandWidth + 28;
  const title = isB50 ? "B50" : isAj ? "AJ B30" : isOp ? "OP B30" : withCandidates ? "B30 + C20" : "B30";
  const average = isOp ? "" : data.summary.average.toFixed(4);
  context.font = '900 48px "Plus Jakarta Sans", "PingFang SC", sans-serif';
  const titleAndGapWidth = context.measureText(`${title}  `).width;
  context.font = '900 52px "JetBrains Mono", ui-monospace, "SFMono-Regular", monospace';
  const titleRight = isOp ? drawOpSummary(context, data.summary, width - margin)
    : width - margin - context.measureText(average).width;
  context.font = '800 44px "Plus Jakarta Sans", "Noto Sans SC", "PingFang SC", sans-serif';
  const nickname = exportNickname(context, options.nickname, titleRight - nicknameX - 32 - titleAndGapWidth);
  context.fillText(nickname, nicknameX, 85);
  const titleX = nicknameX + context.measureText(nickname).width + 32;
  context.fillStyle = isAj ? "#b45309" : "#4f46e5";
  context.font = '900 48px "Plus Jakarta Sans", "PingFang SC", sans-serif';
  context.fillText(title, titleX, 85);
  if (!isOp) {
    context.fillStyle = "#0f172a";
    context.font = '900 52px "JetBrains Mono", ui-monospace, "SFMono-Regular", monospace';
    context.fillText(average, titleX + titleAndGapWidth, 85);
  }

  if (isB50) {
    const sectionHeading = (label: string, average: number, y: number) => {
      context.save();
      context.strokeStyle = "#cbd5e1"; context.lineWidth = 2;
      context.beginPath(); context.moveTo(margin, y + 1); context.lineTo(width - margin, y + 1); context.stroke();
      context.textAlign = "left"; context.fillStyle = "#0f172a";
      context.font = '900 30px "Plus Jakarta Sans", "PingFang SC", sans-serif';
      context.fillText(label, margin, y + 34);
      const averageX = margin + context.measureText(label).width + 20;
      context.font = '800 30px "JetBrains Mono", ui-monospace, "SFMono-Regular", monospace';
      context.fillStyle = "#4f46e5"; context.fillText(average.toFixed(4), averageX, y + 34);
      context.restore();
    };
    sectionHeading("OLD 30", data.summary.oldAverage, headerHeight);
    sectionHeading("NEW 20", data.summary.newAverage, b50NewHeading);
  } else if (withCandidates) {
    const separatorY = headerHeight + (B30_SIZE / columns) * (cardHeight + rowGap) - rowGap + (rowGap + candidateGap) / 2;
    const label = "B31–B50";
    context.font = '800 16px "Plus Jakarta Sans", "PingFang SC", sans-serif';
    const labelGap = context.measureText(label).width / 2 + 24;
    context.strokeStyle = "#cbd5e1";
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(margin, separatorY);
    context.lineTo(width / 2 - labelGap, separatorY);
    context.moveTo(width / 2 + labelGap, separatorY);
    context.lineTo(width - margin, separatorY);
    context.stroke();
    context.fillStyle = "#4f46e5";
    context.textAlign = "center";
    context.fillText(label, width / 2, separatorY + 6);
  }

  slots.forEach((slot, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const x = margin + column * (cardWidth + columnGap);
    const y = isB50 ? index < 30
      ? b50OldTop + row * (cardHeight + rowGap)
      : b50NewTop + Math.floor((index - 30) / columns) * (cardHeight + rowGap)
      : headerHeight + row * (cardHeight + rowGap) + (index >= B30_SIZE ? candidateGap : 0);
    if (slot) drawFilledCard(context, slot, covers.get(slot.coverUrl), x, y, cardWidth, cardHeight);
    else drawEmptyCard(context, isB50 && index >= 30 ? index - 30 + 1 : index + 1, x, y, cardWidth, cardHeight);
  });

  try {
    const blob = await new Promise<Blob>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error(`${isB50 ? "B50" : "B30"} 图片生成超时，请重试。`)), 30_000);
      try {
        canvas.toBlob((result) => {
          window.clearTimeout(timeout);
          if (result) resolve(result);
          else reject(new Error(`${isB50 ? "B50" : "B30"} 图片生成失败`));
        }, "image/png");
      } catch (error) {
        window.clearTimeout(timeout);
        reject(error);
      }
    });

    return {
      blob,
      filename: `${data.type}${withCandidates ? "-candidates20" : ""}-${data.exportedAt.slice(0, 10)}.png`,
      missingCovers: [...covers.values()].filter((image) => image === null).length,
    };
  } finally {
    // Release the large backing buffer after encoding, including failed exports.
    canvas.width = 0;
    canvas.height = 0;
  }
}
