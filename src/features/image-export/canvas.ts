import { SCORE_GRADIENT_ANGLE, type ScoreColors } from "../../core/score/colors";

export async function waitForFonts(): Promise<void> {
  if (!document.fonts) return;
  await new Promise<void>(resolve => {
    const timeout = window.setTimeout(resolve, 3000);
    const finish = () => { window.clearTimeout(timeout); resolve(); };
    document.fonts.ready.then(finish, finish);
  });
}

export function scoreFill(
  context: CanvasRenderingContext2D,
  background: ScoreColors["background"],
  x: number,
  y: number,
  width: number,
  height: number,
): string | CanvasGradient {
  if (typeof background === "string") return background;
  // CSS gradients run through the center and project the opposite corners onto that line.
  const angle = SCORE_GRADIENT_ANGLE * Math.PI / 180;
  const dx = Math.sin(angle), dy = -Math.cos(angle);
  const half = (Math.abs(width * dx) + Math.abs(height * dy)) / 2;
  const cx = x + width / 2, cy = y + height / 2;
  const gradient = context.createLinearGradient(cx - half * dx, cy - half * dy, cx + half * dx, cy + half * dy);
  for (const [percent, color] of background) gradient.addColorStop(percent / 100, color);
  return gradient;
}

function drawFourPointStar(
  context: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  fill: string,
): void {
  context.beginPath();
  for (let i = 0; i < 8; i++) {
    const angle = (Math.PI / 4) * i - Math.PI / 2;
    const radius = i % 2 === 0 ? outerR : innerR;
    const px = cx + Math.cos(angle) * radius;
    const py = cy + Math.sin(angle) * radius;
    if (i === 0) context.moveTo(px, py);
    else context.lineTo(px, py);
  }
  context.closePath();
  context.fillStyle = fill;
  context.fill();
}

export function drawSparkles(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  context.save();
  context.beginPath();
  context.rect(x, y, width, height);
  context.clip();
  const unit = Math.min(width, height);
  const stars: ReadonlyArray<readonly [number, number, number, string]> = [
    [0.09, 0.11, 0.06, "rgba(255, 255, 255, 0.94)"],
    [0.91, 0.14, 0.06, "rgba(255, 255, 255, 0.94)"],
    [0.10, 0.85, 0.06, "rgba(255, 255, 255, 0.82)"],
    [0.90, 0.88, 0.06, "rgba(255, 255, 255, 0.82)"],
    [0.20, 0.07, 0.04, "rgba(255, 255, 255, 0.70)"],
    [0.80, 0.93, 0.04, "rgba(255, 255, 255, 0.70)"],
  ];
  for (const [rx, ry, rFactor, fill] of stars) {
    const outer = Math.max(4, unit * rFactor);
    drawFourPointStar(context, x + width * rx, y + height * ry, outer, outer * 0.32, fill);
  }
  context.restore();
}
