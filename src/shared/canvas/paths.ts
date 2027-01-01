// Older Android WebViews lack roundRect. Our callers use a single radius or four corners.
export function roundRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number | [number, number, number, number],
): void {
  if (context.roundRect) return context.roundRect(x, y, width, height, radius);
  const r = typeof radius === "number" ? Math.min(radius, width / 2, height / 2) : 0;
  const [tl, tr, br, bl] = typeof radius === "number" ? [r, r, r, r] : radius;
  context.moveTo(x + tl, y);
  context.arcTo(x + width, y, x + width, y + height, tr);
  context.arcTo(x + width, y + height, x, y + height, br);
  context.arcTo(x, y + height, x, y, bl);
  context.arcTo(x, y, x + width, y, tl);
  context.closePath();
}
