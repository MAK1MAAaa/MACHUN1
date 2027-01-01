export const B30_IMAGE_LABELS = {
  b30: "B30", candidates: "B30 + 候选20", aj: "AJ B30", op: "OP B30", b50: "B50",
};
export type B30ImageMode = keyof typeof B30_IMAGE_LABELS;
export const EXPORT_MODES = Object.keys(B30_IMAGE_LABELS) as B30ImageMode[];
export const EXPORT_TITLES: Partial<Record<B30ImageMode, string>> = {
  aj: "统计定数 13.0+ 的 AJ / AJC 谱面，按单曲 Rating 取前 30",
  op: "每首歌只计最高 OP，按贡献取前 30 首",
  b50: "当前版本曲目取 NEW 20，旧版本曲目取 OLD 30，平均 Rating 固定除以 50",
};
