import { useContext } from "react";
import { coverImageUrl } from "../core/coverUrls";
import { formatScore, SSS_PLUS_SCORE_MINIMUM, SSS_SCORE_MINIMUM } from "../core/rating";
import { getChartLevel, type RecordsRow } from "../core/recordsView";
import { formatToleranceRange, justiceRange, scoreTolerance } from "../core/scoreTolerance";
import type { CatalogChart } from "../types";
import { CoverRevisionContext } from "./coverRevision";
import { VirtualRecordRows } from "./VirtualRecordRows";
import "./ScoreToleranceTable.css";

const targets = [
  { key: "sss", grade: "SSS", score: SSS_SCORE_MINIMUM },
  { key: "sssPlus", grade: "SSS+", score: SSS_PLUS_SCORE_MINIMUM },
] as const;

function summarize(total: number) {
  if (!total) return;
  const { min, max } = justiceRange(total);
  if (min > max) return;
  const low = scoreTolerance(total, max);
  const high = scoreTolerance(total, min);
  return {
    justice: formatToleranceRange(min, max),
    limits: targets.map(({ key, grade }) => ({
      grade,
      attack: formatToleranceRange(low[key]!, high[key]!),
    })),
  };
}

export function ScoreToleranceTable({ active, rows, onOpen }: {
  active: boolean;
  rows: RecordsRow[];
  onOpen: (chart: CatalogChart) => void;
}) {
  const revision = useContext(CoverRevisionContext);
  if (!rows.length) return <p className="tolerance-empty" role="status">暂无匹配谱面</p>;
  return (
    <div className="tolerance-table" role="group" aria-label="谱面容错表">
      <div className="tolerance-head">
        <span>乐曲</span><span>小 J</span>
        {targets.map(({ grade, score }) => (
          <span className="tolerance-pair" key={grade}>
            <b>{grade} <small>{formatScore(score)}</small></b>
          </span>
        ))}
      </div>
      <VirtualRecordRows active={active} rows={rows} list={{ className: "tolerance-rows", label: "容错谱面" }}>
        {({ chart }) => {
          const { title, difficulty, constant, notes: { total } } = chart;
          const url = coverImageUrl(chart.coverUrl, revision);
          const summary = summarize(total);
          return (
            <button type="button" className="tolerance-row" aria-haspopup="dialog"
              aria-label={`计算 ${title} ${difficulty} 容错`}
              aria-description={summary ? `小 J ${summary.justice}，` + summary.limits.map(({ grade, attack }) =>
                `${grade} ATTACK 上限 ${attack}`).join("，") : "输入物量"}
              onClick={() => onOpen(chart)}>
              <span className="tolerance-track">
                <span className="cover-image" aria-hidden="true">
                  {url && <img key={url} src={url} alt="" crossOrigin="anonymous" loading="lazy" decoding="async"
                    onError={event => { event.currentTarget.style.opacity = "0"; }} />}
                </span>
                <span>
                  <strong title={title}>{title}</strong>
                  <span className="tolerance-info">
                    <b className={`diff-tag ${difficulty.toLowerCase()}`}>{difficulty} {constant?.toFixed(1) ?? getChartLevel(chart)}</b>
                    {total > 0 && <span>{formatScore(total)} NOTES</span>}
                  </span>
                </span>
              </span>
              {summary ? <>
                <span className="tolerance-justice"><small>小 J</small>{summary.justice}</span>
                <span className="tolerance-limits">
                  {summary.limits.map(({ grade, attack }) => (
                    <span className="tolerance-pair" key={grade}>
                      <b>{grade}</b>
                      <span>{attack}<small>ATK</small></span>
                    </span>
                  ))}
                </span>
              </> : <span className="tolerance-unknown">输入物量</span>}
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="m6 3 5 5-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          );
        }}
      </VirtualRecordRows>
    </div>
  );
}
