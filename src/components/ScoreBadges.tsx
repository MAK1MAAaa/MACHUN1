import { scoreGrade } from "../core/rating";
import { CHAIN_LABELS, CLEAR_LABELS, COMBO_DESCRIPTIONS, COMBO_LABELS } from "../core/scoreAchievements";
import type { SingleRating } from "../types";
import "./ScoreBadges.css";

interface ScoreBadgesProps {
  record: Pick<SingleRating, "score" | "combo" | "fullChain" | "clear">;
  hideFullChain?: boolean;
}

export function ScoreBadges({ record, hideFullChain }: ScoreBadgesProps) {
  const grade = scoreGrade(record.score);
  return (
    <span className="score-badges" aria-label="评级与达成标记">
      <span className={`score-badge score-grade${record.score >= 1_000_000 ? " score-grade-high" : ""}`} title={`评级 ${grade}`}>{grade}</span>
      {record.combo && <span className={`score-badge score-combo-${record.combo}`} title={COMBO_DESCRIPTIONS[record.combo]}>{COMBO_LABELS[record.combo]}</span>}
      {!record.combo && record.clear && <span className={`score-badge score-clear-${record.clear}`} title={`通关状态 ${CLEAR_LABELS[record.clear]}`}>{CLEAR_LABELS[record.clear]}</span>}
      {!hideFullChain && record.fullChain && <span className={`score-badge score-chain-${record.fullChain}`} title={CHAIN_LABELS[record.fullChain]}>{CHAIN_LABELS[record.fullChain]}</span>}
    </span>
  );
}
