import type { Difficulty } from "../../../types/catalog";
import type { B30ExportSlot, OpB30ExportSlot } from "../../../core/score/b30Export";
import { roundRect } from "../../../shared/canvas/paths";
import { formatOp } from "../../../core/score/overPower";
import { scoreBadges, type ScoreBadge } from "../../../core/score/badges";
import { SCORE_SOURCE_LABELS } from "../../../shared/ui/scoreSourceLabels";
import { drawSparkles, scoreFill } from "../canvas";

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

export function drawFilledCard(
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

export function drawEmptyCard(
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
