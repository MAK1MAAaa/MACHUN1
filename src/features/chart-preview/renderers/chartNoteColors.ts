import type { PreviewNote, PreviewPath } from "../engine/chartPreview";

export const noteColors = {
  TAP: "#ff3029", EX: "#ffde00", HOLD: "#ff9716", SLIDE: "#3283ff",
  FLICK: "#bfc9d4", MINE: "#6d7380", AIR: "#72f525", DOWN: "#f22bb3",
  ACTION: "#bb50ff", CRUSH: "#806bff",
};

export const flickStripe = "#46ecff";
export const airPath = "#a7ff35";
export const blackLineRim = "#cbc8d2";

// Explicit C2S colors use the same palette in both views. DEF retains
// the renderer's usual illuminated ACTION or CRUSH line.
const airColors: Record<string, string> = {
  AQA: "#00ffff", BLK: "#000000", BLU: "#0000ff", CYN: "#00b4b4", DGR: "#08aee2",
  GRN: "#008000", GRY: "#9ca3af", LIM: "#32cd32", ORN: "#ffa500", PNK: "#ffc0cb",
  PPL: "#800080", RED: "#ff0000", VLT: "#ee82ee", YEL: "#ffff00",
};

export function airLineColor(path: PreviewPath) {
  const color = path.airColor && airColors[path.airColor];
  if (path.kind === "DECORATION") return color || "#ecf5ff";
  return color && path.kind === "ACTION" ? color + "99" : color;
}

export function noteTone({ kind, critical, edge }: PreviewNote): keyof typeof noteColors {
  if (critical) return "EX";
  switch (kind) {
    case "AUL": case "AUR": return "AIR";
    case "ADL": case "ADR": case "ADW": return "DOWN";
    case "ACTION": return edge === "head" ? "AIR" : "ACTION";
    default: return kind;
  }
}
