import type { PreviewNote } from "../core/chartPreview";

export const noteColors = {
  TAP: "#ff3029", EX: "#ffde00", HOLD: "#ff9716", SLIDE: "#3283ff",
  FLICK: "#bfc9d4", MINE: "#6d7380", AIR: "#72f525", DOWN: "#f22bb3",
  ACTION: "#bb50ff", CRUSH: "#806bff",
};

export const flickStripe = "#46ecff";
export const airPath = "#a7ff35";

export function noteTone({ kind, critical, edge }: PreviewNote): keyof typeof noteColors {
  if (critical) return "EX";
  switch (kind) {
    case "AUL": case "AUR": return "AIR";
    case "ADL": case "ADR": case "ADW": return "DOWN";
    case "ACTION": return edge === "head" ? "AIR" : "ACTION";
    default: return kind;
  }
}
