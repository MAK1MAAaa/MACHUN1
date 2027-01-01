import type { ClearStatus, ComboStatus } from "../../types/score";
import { SCORE_MAX, scoreGrade } from "./rating";

type GradientStops = readonly (readonly [percent: number, color: string])[];
export interface ScoreColors {
  background: string | GradientStops;
  color: string;
  border: string;
}

export const SCORE_GRADIENT_ANGLE = 110;
export const RATING_GRADIENTS = {
  rainbow: [[0, "#85dfff"], [24, "#baadff"], [43, "#ffb6df"], [63, "#ffed95"], [80, "#aff29e"], [100, "#72ecdd"]],
  kiwami: [[0, "#ffdf3d"], [20, "#ff9460"], [40, "#ff7bb6"], [59, "#b68aff"], [78, "#68beff"], [100, "#35edd3"]],
} as const;

export function cssBackground(background: ScoreColors["background"]): string {
  if (typeof background === "string") return background;
  const stops = background.map(([percent, color]) => `${color} ${percent}%`);
  return `linear-gradient(${SCORE_GRADIENT_ANGLE}deg, ${stops.join(", ")})`;
}

const rainbow = { background: RATING_GRADIENTS.rainbow, color: "#1e293b", border: "#a4bbef" };
const kiwami = { background: RATING_GRADIENTS.kiwami, color: "#0f172a", border: "#aa9aef" };
const clear = { background: "#ecfdf5", color: "#047857", border: "#86efac" };

export function scoreTier(score: number | undefined) {
  if (score === undefined) return "unplayed";
  if (score >= SCORE_MAX) return "max";
  switch (scoreGrade(score)) {
    case "SSS+": return "sss_plus";
    case "SSS": return "sss";
    case "SS+": return "ss_plus";
    case "SS": return "ss";
    case "S+":
    case "S": return "s";
    default: return "below_s";
  }
}

export const GRADE_COLORS: Record<ReturnType<typeof scoreTier>, ScoreColors> = {
  unplayed: { background: "#f8fafc", color: "#94a3b8", border: "#cbd5e1" },
  below_s: { background: "#f1f5f9", color: "#334155", border: "#cbd5e1" },
  s: { background: "#f3e8ff", color: "#6d28d9", border: "#d8b4fe" },
  ss: { background: "#e0e7ff", color: "#3730a3", border: "#a5b4fc" },
  ss_plus: { background: "#e0f2fe", color: "#0369a1", border: "#7dd3fc" },
  sss: rainbow,
  sss_plus: kiwami,
  max: kiwami,
};

export const LAMP_COLORS: Record<ComboStatus | ClearStatus | "unplayed", ScoreColors> = {
  unplayed: { background: "#f1f5f9", color: "#8493af", border: "#cbd5e1" },
  failed: { background: "#f1f5f9", color: "#64748b", border: "#cbd5e1" },
  clear, hard: clear, brave: clear,
  fc: rainbow, absolute: rainbow,
  aj: kiwami, ajc: kiwami, catastrophy: kiwami,
};
