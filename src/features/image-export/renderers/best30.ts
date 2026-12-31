import { B30_SIZE } from "../../../core/b30";
import type { AjB30Export, B30CandidatesExport, B30ExportV3, B50Export, OpB30Export } from "../../../core/b30Export";
import { formatOp } from "../../../core/overPower";
import { waitForFonts } from "../canvas";
import { loadExportCovers } from "../covers";
import { encodeImage } from "../encoder";
import type { GeneratedImage } from "../types";
import { drawExportBrand } from "./brand";
import { drawEmptyCard, drawFilledCard } from "./card";

export interface B30ImageOptions {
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

export async function generateB30Image(
  data: B30ExportV3 | B30CandidatesExport | AjB30Export | OpB30Export | B50Export,
  options: B30ImageOptions = {},
): Promise<GeneratedImage> {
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
  const [, covers] = await Promise.all([
    waitForFonts(),
    loadExportCovers(slots.map(slot => slot?.coverUrl ?? ""), { revision: options.coverRevision }),
  ]);

  const canvas = document.createElement("canvas");
  try {
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前浏览器不支持 Canvas 图片导出");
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

    const basename = `${data.type}${withCandidates ? "-candidates20" : ""}-${data.exportedAt.slice(0, 10)}`;
    const label = isB50 ? "B50" : "B30";
    const image = await encodeImage(canvas, basename, {
      failed: `${label} 图片生成失败`,
      timeout: `${label} 图片生成超时，请重试。`,
    });
    return { ...image, missingCovers: [...covers.values()].filter(cover => !cover).length };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    covers.clear();
  }
}
