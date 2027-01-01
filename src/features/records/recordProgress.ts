import { calculateRating, scoreGrade, SCORE_MAX, S_SCORE_MINIMUM, SSS_SCORE_MINIMUM, SSS_PLUS_SCORE_MINIMUM } from "../../core/score/rating";

// Show three readable grade ticks around the score, zooming in on the last 10,000 points at SS.
function scoreScale(score: number) {
  if (score >= 1_000_000) return [1_000_000, 1_005_000, SSS_SCORE_MINIMUM, SSS_PLUS_SCORE_MINIMUM, SCORE_MAX];
  if (score >= 950_000) return [950_000, S_SCORE_MINIMUM, 990_000, 1_000_000, 1_005_000];
  if (score >= 800_000) return [800_000, 900_000, 925_000, 950_000, S_SCORE_MINIMUM];
  if (score >= 600_000) return [600_000, 700_000, 800_000, 900_000, 950_000];
  return [0, 500_000, 600_000, 700_000, 800_000];
}

export function recordProgress(score: number, constant: number | null) {
  const [start, first, second, third, end] = scoreScale(score);
  const percent = (value: number) => (value - start) * 100 / (end - start);
  const thresholds = [first, second, third];
  const target = thresholds.find(value => value > score);
  return {
    percent: percent(score),
    marks: thresholds.map(value => ({ grade: scoreGrade(value), percent: percent(value) })),
    next: target === undefined ? null : {
      grade: scoreGrade(target),
      points: target - score,
      gain: constant === null ? null : (calculateRating(target, constant) - calculateRating(score, constant)).toFixed(4),
    },
  };
}
