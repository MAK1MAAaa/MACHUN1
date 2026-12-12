import { COMBO_DESCRIPTIONS } from "../core/scoreAchievements";
import { BADGE_COLORS, scoreBadges, type ScoreBadge } from "../core/scoreBadges";
import type { SingleRating } from "../types";
import "./ScoreBadges.css";

function Badge({ badge, className, title }: { badge: ScoreBadge; className: string; title: string }) {
  const { color, borderColor, background } = BADGE_COLORS[badge.kind];
  const fill = typeof background === "string" ? background : `linear-gradient(110deg, ${background.join(", ")})`;
  return <span className={`score-badge ${className}`} title={title}
    style={{ color, borderColor, background: fill }}>{badge.label}</span>;
}

export function ScoreBadges({ record }: { record: Pick<SingleRating, "score" | "combo" | "fullChain" | "clear"> }) {
  const { grade, lamp, chain } = scoreBadges(record);
  return (
    <span className="score-badges" aria-label="评级与达成标记">
      <Badge badge={grade} className={grade.kind === "high" ? "score-grade score-grade-high" : "score-grade"} title={`评级 ${grade.label}`} />
      {lamp && <Badge badge={lamp} className={`score-${record.combo ? "combo" : "clear"}-${lamp.kind}`}
        title={record.combo ? COMBO_DESCRIPTIONS[record.combo] : `通关状态 ${lamp.label}`} />}
      {chain && <Badge badge={chain} className={`score-chain-${chain.kind}`} title={chain.label} />}
    </span>
  );
}
