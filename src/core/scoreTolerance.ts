import { SCORE_MAX, SSS_PLUS_SCORE_MINIMUM, SSS_SCORE_MINIMUM } from "./rating";
import type { Difficulty } from "../types";

export const AJ_LOW = 1_009_700;
export const AJ_HIGH = 1_009_900;
export const TOLERANCE_DIFFICULTIES: readonly Difficulty[] = ["EXP", "MAS", "ULT"];

export function formatToleranceRange(min: number, max: number) {
  return min === max ? String(min) : `${min}–${max}`;
}

// All deductions are counted in JUSTICE units. Round only the final score.
const JUSTICE_LOSS = 10_000;
const ATTACK_COST = 51;
const MISS_COST = 101;

export function ajScore(total: number, justice: number): number {
  return SCORE_MAX - Math.ceil(JUSTICE_LOSS * justice / total);
}

function justiceBudget(total: number, target: number) {
  return Math.floor((SCORE_MAX - target) * total / JUSTICE_LOSS);
}

export function justiceRange(total: number) {
  // The upper endpoint is inclusive, including scores just below AJ_HIGH + 1.
  return {
    min: justiceBudget(total, AJ_HIGH + 1) + 1,
    max: justiceBudget(total, AJ_LOW),
  };
}

export function scoreTolerance(total: number, justice: number, misses = 0) {
  function limits(target: number) {
    const remaining = justiceBudget(total, target) - justice - MISS_COST * misses;
    if (remaining < 0) return null;
    return { attack: Math.floor(remaining / ATTACK_COST), miss: Math.floor(remaining / MISS_COST) };
  }
  return { sss: limits(SSS_SCORE_MINIMUM), sssPlus: limits(SSS_PLUS_SCORE_MINIMUM) };
}
