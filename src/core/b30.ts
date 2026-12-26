import type { Difficulty, SingleRating } from "../types";
import { calculateRating, SSS_PLUS_SCORE_MINIMUM, SSS_SCORE_MINIMUM } from "./rating";

export const B30_SIZE = 30;

export type RankedScore = SingleRating & {
  difficulty: Extract<Difficulty, "EXP" | "MAS" | "ULT">;
  constant: number;
  rating: number;
};

export function chartKey(record: Pick<SingleRating, "id" | "difficulty">): string {
  return `${record.id}:${record.difficulty}`;
}

export function isRankedScore(record: SingleRating): record is RankedScore {
  const { difficulty, constant, rating } = record;
  return (difficulty === "EXP" || difficulty === "MAS" || difficulty === "ULT")
    && constant !== null && constant >= 13 && rating !== null;
}

export function compareRatings(left: RankedScore, right: RankedScore): number {
  return (
    right.rating - left.rating ||
    right.score - left.score ||
    right.constant - left.constant ||
    left.title.localeCompare(right.title, "zh-CN") ||
    chartKey(left).localeCompare(chartKey(right))
  );
}

export function rankScores(scores: Iterable<SingleRating>): RankedScore[] {
  return Array.from(scores).filter(isRankedScore).sort(compareRatings);
}

export function getB30(scores: Iterable<SingleRating>): RankedScore[] {
  return rankScores(scores).slice(0, B30_SIZE);
}

export function getB30Summary(scores: Iterable<SingleRating>): {
  count: number;
  average: number;
} {
  const b30 = getB30(scores);
  const ratingSum = b30.reduce((sum, record) => sum + record.rating, 0);
  return {
    count: b30.length,
    average: ratingSum / B30_SIZE,
  };
}

const GAIN_TARGETS = [1_000_000, 1_005_000, SSS_SCORE_MINIMUM, SSS_PLUS_SCORE_MINIMUM];
const GAIN_MAX_GAP = 1_500;

export interface RatingGain {
  record: RankedScore;
  target: number;
  gap: number;
  /** Increase of the BEST 30 average once the target is reached. */
  gain: number;
}

/** Charts within reach of their next grade, ordered by how much they would raise the average. */
export function getRatingGains(scores: Iterable<SingleRating>): RatingGain[] {
  const ranked = rankScores(scores);
  const floor = ranked[B30_SIZE - 1]?.rating ?? 0;
  return ranked.flatMap((record, index) => {
    const target = GAIN_TARGETS.find(score => score > record.score);
    if (!target || target - record.score > GAIN_MAX_GAP) return [];
    const replaced = index < B30_SIZE ? record.rating : floor;
    const gain = (calculateRating(target, record.constant) - replaced) / B30_SIZE;
    return gain > 0 ? [{ record, target, gap: target - record.score, gain }] : [];
  }).sort((left, right) => right.gain - left.gain || left.gap - right.gap);
}
