export async function waitForFonts(): Promise<void> {
  if (!document.fonts) return;
  await new Promise<void>(resolve => {
    const timeout = window.setTimeout(resolve, 3000);
    const finish = () => { window.clearTimeout(timeout); resolve(); };
    document.fonts.ready.then(finish, finish);
  });
}

export function gradientFill(
  context: CanvasRenderingContext2D,
  colors: readonly string[],
  x: number,
  y: number,
  width: number,
  height: number,
): CanvasGradient {
  const gradient = context.createLinearGradient(x, y, x + width, y + height);
  colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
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
    [0.11, 0.24, 0.14, "rgba(255, 255, 255, 0.92)"],
    [0.89, 0.22, 0.13, "rgba(255, 255, 255, 0.92)"],
    [0.15, 0.78, 0.1, "rgba(255, 255, 255, 0.76)"],
    [0.86, 0.76, 0.11, "rgba(255, 255, 255, 0.82)"],
    [0.24, 0.16, 0.07, "rgba(255, 255, 255, 0.65)"],
    [0.77, 0.84, 0.07, "rgba(255, 255, 255, 0.65)"],
  ];
  for (const [rx, ry, rFactor, fill] of stars) {
    const outer = Math.max(4, unit * rFactor);
    drawFourPointStar(context, x + width * rx, y + height * ry, outer, outer * 0.32, fill);
  }
  context.restore();
}
