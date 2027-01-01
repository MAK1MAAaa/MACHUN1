import { CATALOG_DISPLAY_NAME } from "../../../core/catalog";

export function exportVersionName(): string {
  return CATALOG_DISPLAY_NAME.replace("中二节奏 ", "中二节奏");
}

export function drawExportBrand(context: CanvasRenderingContext2D, x: number, centerY: number): number {
  const title = exportVersionName();
  context.save();
  context.textAlign = "left";
  context.textBaseline = "middle";
  context.fillStyle = "#4338ca";
  context.font = '800 28px "Plus Jakarta Sans", "Noto Sans SC", "PingFang SC", sans-serif';
  const titleWidth = context.measureText(title).width;
  context.fillText(title, x, centerY);
  context.restore();
  return titleWidth;
}
