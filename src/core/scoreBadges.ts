import type { ClearStatus, ComboStatus, FullChainStatus, ScoreAchievements } from "../types";
import { scoreGrade } from "./rating";
import { CHAIN_LABELS, CLEAR_LABELS, COMBO_LABELS } from "./scoreAchievements";

type BadgeKind = "grade" | "high" | ClearStatus | ComboStatus | FullChainStatus;
export interface ScoreBadge {
  label: string;
  kind: BadgeKind;
}

interface BadgeColors {
  color: string;
  borderColor: string;
  background: string | readonly string[];
}

export const AJ_COLORS = ["#f472b6", "#fbbf24", "#34d399", "#38bdf8", "#a78bfa"] as const;
export const FC_COLOR = "#d1fae5";
const chain = { color: "#0369a1", borderColor: "#7dd3fc", background: "#e0f2fe" };

export const BADGE_COLORS: Record<BadgeKind, BadgeColors> = {
  grade: { color: "#475569", borderColor: "#cbd5e1", background: "#f1f5f9" },
  high: { color: "#92400e", borderColor: "#fcd34d", background: "#fef3c7" },
  fc: { color: "#047857", borderColor: "#6ee7b7", background: FC_COLOR },
  aj: { color: "#0f172a", borderColor: "#93c5fd", background: AJ_COLORS },
  ajc: { color: "#0f172a", borderColor: "#a78bfa", background: AJ_COLORS },
  failed: { color: "#64748b", borderColor: "#cbd5e1", background: "#f1f5f9" },
  clear: { color: "#047857", borderColor: "#86efac", background: "#ecfdf5" },
  hard: { color: "#be123c", borderColor: "#fda4af", background: "#fff1f2" },
  brave: { color: "#6d28d9", borderColor: "#c4b5fd", background: "#f5f3ff" },
  absolute: { color: "#1d4ed8", borderColor: "#93c5fd", background: "#eff6ff" },
  catastrophy: { color: "#a16207", borderColor: "#fcd34d", background: "#fefce8" },
  fchain: chain,
  gold: { color: "#a16207", borderColor: "#fcd34d", background: "#fef9c3" },
  platinum: chain,
};

export function scoreBadges({ score, combo, clear, fullChain }: ScoreAchievements & { score: number }): {
  grade: ScoreBadge;
  lamp?: ScoreBadge;
  chain?: ScoreBadge;
} {
  return {
    grade: { label: scoreGrade(score), kind: score >= 1_000_000 ? "high" : "grade" },
    lamp: combo ? { label: COMBO_LABELS[combo], kind: combo }
      : clear ? { label: CLEAR_LABELS[clear], kind: clear } : undefined,
    chain: fullChain ? { label: CHAIN_LABELS[fullChain], kind: fullChain } : undefined,
  };
}
