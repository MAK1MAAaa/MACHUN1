import type { SingleRating } from "../types";
import { scoreGrade } from "./rating";
import { CLEAR_LABELS, COMBO_DESCRIPTIONS, COMBO_LABELS } from "./scoreAchievements";
import { GRADE_COLORS, LAMP_COLORS, scoreTier, type ScoreColors } from "./scoreColors";

export interface ScoreBadge {
  label: string;
  title: string;
  className: string;
  colors: ScoreColors;
  sparkles?: boolean;
}

export function scoreBadges({ score, combo, clear }: Pick<SingleRating, "score" | "combo" | "clear">): ScoreBadge[] {
  const grade = scoreGrade(score);
  const tier = scoreTier(score);
  const badges: ScoreBadge[] = [{
    label: grade, title: `评级 ${grade}`, className: score >= 1_000_000 ? "score-grade score-grade-high" : "score-grade",
    colors: GRADE_COLORS[tier], sparkles: tier === "max",
  }];
  if (combo) {
    badges.push({
      label: COMBO_LABELS[combo], title: COMBO_DESCRIPTIONS[combo], className: `score-combo-${combo}`,
      colors: LAMP_COLORS[combo], sparkles: combo === "ajc",
    });
  } else if (clear) {
    badges.push({
      label: CLEAR_LABELS[clear], title: `通关状态 ${CLEAR_LABELS[clear]}`, className: `score-clear-${clear}`,
      colors: LAMP_COLORS[clear],
    });
  }
  return badges;
}
