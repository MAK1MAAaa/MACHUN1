import type { Difficulty } from "./catalog";

export const SCORE_SOURCES = ["manual", "rin", "otogame", "lxns", "munet"] as const;

export type ScoreSource = (typeof SCORE_SOURCES)[number];

export type ComboStatus = "fc" | "aj" | "ajc";
export type FullChainStatus = "fchain" | "gold" | "platinum";
export const CLEAR_STATUSES = ["failed", "clear", "hard", "brave", "absolute", "catastrophy"] as const;
export type ClearStatus = (typeof CLEAR_STATUSES)[number];

export interface ScoreAchievements {
  combo?: ComboStatus;
  fullChain?: FullChainStatus;
  clear?: ClearStatus;
}

export interface SingleRating extends ScoreAchievements {
  id: string;
  title: string;
  difficulty: Difficulty;
  constant: number | null;
  score: number;
  rating: number | null;
  updatedAt: string;
  source: ScoreSource;
}
