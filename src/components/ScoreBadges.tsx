import { scoreBadges } from "../core/scoreBadges";
import type { SingleRating } from "../types";
import "./ScoreBadges.css";

export function ScoreBadges({ record }: { record: Pick<SingleRating, "score" | "combo" | "clear"> }) {
  return (
    <span className="score-badges" aria-label="评级与达成标记">
      {scoreBadges(record).map(({ className, label, title }) => (
        <span key={className} className={`score-badge ${className}`} title={title}>{label}</span>
      ))}
    </span>
  );
}
