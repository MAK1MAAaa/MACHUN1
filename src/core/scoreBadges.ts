import type { ClearStatus, ComboStatus, SingleRating } from "../types";
import { scoreGrade } from "./rating";
import { CLEAR_LABELS, COMBO_DESCRIPTIONS, COMBO_LABELS } from "./scoreAchievements";

export const AJ_COLORS = ["#f472b6", "#fbbf24", "#34d399", "#38bdf8", "#a78bfa"] as const;

interface BadgeColors {
  color: string;
  border: string;
  background: string | readonly string[];
}

const colors: Record<"grade" | "high" | ComboStatus | ClearStatus, BadgeColors> = {
  grade: { color: "#475569", border: "#cbd5e1", background: "#f1f5f9" },
  high: { color: "#92400e", border: "#fcd34d", background: "#fef3c7" },
  fc: { color: "#047857", border: "#6ee7b7", background: "#d1fae5" },
  aj: { color: "#0f172a", border: "#93c5fd", background: AJ_COLORS },
  ajc: { color: "#0f172a", border: "#a78bfa", background: AJ_COLORS },
  failed: { color: "#64748b", border: "#cbd5e1", background: "#f1f5f9" },
  clear: { color: "#047857", border: "#86efac", background: "#ecfdf5" },
  hard: { color: "#be123c", border: "#fda4af", background: "#fff1f2" },
  brave: { color: "#6d28d9", border: "#c4b5fd", background: "#f5f3ff" },
  absolute: { color: "#1d4ed8", border: "#93c5fd", background: "#eff6ff" },
  catastrophy: { color: "#a16207", border: "#fcd34d", background: "#fefce8" },
};

export interface ScoreBadge {
  label: string;
  title: string;
  className: string;
  colors: BadgeColors;
  sparkles?: boolean;
}

export function scoreBadges({ score, combo, clear }: Pick<SingleRating, "score" | "combo" | "clear">): ScoreBadge[] {
  const grade = scoreGrade(score);
  const high = score >= 1_000_000;
  const badges: ScoreBadge[] = [{
    label: grade, title: `评级 ${grade}`, className: high ? "score-grade score-grade-high" : "score-grade",
    colors: high ? colors.high : colors.grade,
  }];
  if (combo) {
    badges.push({
      label: COMBO_LABELS[combo], title: COMBO_DESCRIPTIONS[combo], className: `score-combo-${combo}`,
      colors: colors[combo], sparkles: combo === "ajc",
    });
  } else if (clear) {
    badges.push({
      label: CLEAR_LABELS[clear], title: `通关状态 ${CLEAR_LABELS[clear]}`, className: `score-clear-${clear}`,
      colors: colors[clear],
    });
  }
  return badges;
}
