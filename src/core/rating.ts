export const SCORE_MAX = 1_010_000;
export const SSS_PLUS_SCORE_MINIMUM = 1_009_000;
export const S_SCORE_MINIMUM = 975_000;
export const SSS_SCORE_MINIMUM = 1_007_500;

interface RatingAnchor {
  score: number;
  value: number;
}

export function truncateTo4(value: number): number {
  return Math.trunc(value * 10_000 + Math.sign(value) * 1e-9) / 10_000;
}

export function calculateRating(score: number, chartConstant: number): number {
  if (!Number.isInteger(score) || score < 0 || score > SCORE_MAX) {
    throw new RangeError(`分数必须是 0 到 ${SCORE_MAX} 之间的整数`);
  }
  if (!Number.isFinite(chartConstant) || chartConstant <= 0) {
    throw new RangeError("谱面定数必须是正数");
  }
  if (score < 500_000) {
    return 0;
  }

  const anchors: RatingAnchor[] = [
    { score: 500_000, value: 0 },
    { score: 800_000, value: (chartConstant - 5) / 2 },
    { score: 900_000, value: chartConstant - 5 },
    { score: S_SCORE_MINIMUM, value: chartConstant },
    { score: 990_000, value: chartConstant + 0.6 },
    { score: 1_000_000, value: chartConstant + 1 },
    { score: 1_005_000, value: chartConstant + 1.5 },
    { score: SSS_SCORE_MINIMUM, value: chartConstant + 2 },
    { score: SSS_PLUS_SCORE_MINIMUM, value: chartConstant + 2.15 },
  ];

  const cappedScore = Math.min(score, SSS_PLUS_SCORE_MINIMUM);
  for (let index = 1; index < anchors.length; index += 1) {
    const lower = anchors[index - 1];
    const upper = anchors[index];
    if (cappedScore <= upper.score) {
      const progress = (cappedScore - lower.score) / (upper.score - lower.score);
      return truncateTo4(Math.max(0, lower.value + (upper.value - lower.value) * progress));
    }
  }

  return truncateTo4(chartConstant + 2.15);
}

export function calculateChartRating(score: number, chartConstant: number | null): number | null {
  return chartConstant === null ? null : calculateRating(score, chartConstant);
}

export function formatScore(score: number): string {
  return new Intl.NumberFormat("zh-CN").format(score);
}

export function ratingTier(rating: number) {
  if (rating >= 17) return "kiwami";
  if (rating >= 16) return "rainbow";
  if (rating >= 15.25) return "platinum";
  if (rating >= 14.5) return "gold";
  if (rating >= 13.25) return "silver";
  if (rating >= 12) return "bronze";
  if (rating >= 10) return "purple";
  if (rating >= 7) return "red";
  if (rating >= 4) return "orange";
  return "green";
}

export function scoreGrade(score: number): string {
  if (score >= SSS_PLUS_SCORE_MINIMUM) return "SSS+";
  if (score >= SSS_SCORE_MINIMUM) return "SSS";
  if (score >= 1_005_000) return "SS+";
  if (score >= 1_000_000) return "SS";
  if (score >= 990_000) return "S+";
  if (score >= S_SCORE_MINIMUM) return "S";
  if (score >= 950_000) return "AAA";
  if (score >= 925_000) return "AA";
  if (score >= 900_000) return "A";
  if (score >= 800_000) return "BBB";
  if (score >= 700_000) return "BB";
  if (score >= 600_000) return "B";
  if (score >= 500_000) return "C";
  return "D";
}

const GRADE_MINIMUMS = [S_SCORE_MINIMUM, 990_000, 1_000_000, 1_005_000, SSS_SCORE_MINIMUM, SSS_PLUS_SCORE_MINIMUM];

/** The next grade boundary from S upward, or undefined at SSS+. */
export function nextGradeScore(score: number): number | undefined {
  return GRADE_MINIMUMS.find(minimum => minimum > score);
}
