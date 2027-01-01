import { scoreBadges } from "../../core/score/badges";
import { cssBackground } from "../../core/score/colors";
import type { SingleRating } from "../../types/score";
import "./ScoreBadges.css";

export function ScoreBadges({ record }: { record: Pick<SingleRating, "score" | "combo" | "clear"> }) {
  return (
    <span className="score-badges" aria-label="评级与达成标记">
      {scoreBadges(record).map(({ className, label, title, sparkles, colors: { color, border, background } }) => (
        <span key={className} className={`score-badge ${className}`} title={title} data-sparkles={sparkles || undefined}
          style={{ color, borderColor: border, background: cssBackground(background) }}>{label}</span>
      ))}
    </span>
  );
}
