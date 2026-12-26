import { Fragment, useContext } from "react";
import { chartKey } from "../core/b30";
import { CONSTANT_TABLE_DIFFICULTY_COLORS } from "../core/constantTable";
import { coverImageUrl } from "../core/coverUrls";
import { calculateRating, formatScore, nextGradeScore, scoreGrade, SCORE_MAX } from "../core/rating";
import { getChartLevel, type RecordsRow } from "../core/recordsView";
import { COMBO_LABELS } from "../core/scoreAchievements";
import { TOLERANCE_DIFFICULTIES } from "../core/scoreTolerance";
import { SCORE_SOURCE_LABELS } from "../core/sources";
import type { CatalogChart, SingleRating } from "../types";
import { CoverRevisionContext } from "./coverRevision";
import "./RecordList.css";

const PROGRESS_START = 1_000_000;
const PROGRESS_MARKS = [1_005_000, 1_007_500, 1_009_000];
const progress = (score: number) => Math.max(0, Math.min(100, (score - PROGRESS_START) * 100 / (SCORE_MAX - PROGRESS_START)));

function NextGrade({ record }: { record: SingleRating }) {
  const { score, constant, rating } = record;
  const target = nextGradeScore(score);
  const gain = target && constant && rating !== null ? calculateRating(target, constant) - rating : 0;
  return <div className="record-next">
    {score >= PROGRESS_START && <div className="record-next-track" aria-hidden="true">
      <i style={{ width: `${progress(score)}%` }} />
      {PROGRESS_MARKS.map(mark => <span key={mark} style={{ left: `${progress(mark)}%` }}>{scoreGrade(mark)}</span>)}
    </div>}
    <p>{target
      ? <>再加 <b>{formatScore(target - score)}</b> 分到 {scoreGrade(target)}{gain > 0 && <>，单曲 Rating <b className="record-next-gain">+{gain.toFixed(4)}</b></>}</>
      : score === SCORE_MAX ? "已达理论值" : <>已达 SSS+，距理论值 <b>{formatScore(SCORE_MAX - score)}</b> 分</>}</p>
  </div>;
}

export function RecordList({ rows, selected, showSource, disabled, actions, onToggle, onOpenSong, onTolerance }: {
  rows: readonly RecordsRow[];
  selected: string | null;
  showSource: boolean;
  disabled: boolean;
  actions?: {
    edit: (chart: CatalogChart, record?: SingleRating) => void;
    remove: (record: SingleRating) => void;
  };
  onToggle: (key: string) => void;
  onOpenSong: (chart: CatalogChart) => void;
  onTolerance: (chart: CatalogChart) => void;
}) {
  const revision = useContext(CoverRevisionContext);
  return <ul className="record-list" aria-label="成绩列表">
    {rows.map(({ chart, record }) => {
      const key = chartKey(chart);
      const expanded = key === selected;
      const cover = coverImageUrl(chart.coverUrl, revision);
      return <li key={key} data-chart-key={key} data-expanded={expanded || undefined}>
        <button type="button" className="record-list-row" aria-expanded={expanded}
          aria-controls={expanded ? "record-list-details" : undefined} onClick={() => onToggle(key)}>
          <span className="cover-image record-list-cover" aria-hidden="true">
            {cover && <img key={cover} src={cover} alt="" crossOrigin="anonymous" loading="lazy" decoding="async"
              onError={event => { event.currentTarget.style.opacity = "0"; }} />}
          </span>
          <span className="record-list-song">
            <strong>{chart.title}</strong>
            <span>
              <b style={{ color: CONSTANT_TABLE_DIFFICULTY_COLORS[chart.difficulty] }}>{chart.difficulty} {chart.constant?.toFixed(1) ?? getChartLevel(chart) ?? "—"}</b>
              {record ? <span className="record-list-score">{formatScore(record.score)}</span> : <span>未游玩</span>}
              {showSource && record && <span className="score-source">{SCORE_SOURCE_LABELS[record.source]}</span>}
            </span>
          </span>
          <span className="record-list-result">
            <strong>{record?.rating?.toFixed(4) ?? "—"}</strong>
            {record && <span>{scoreGrade(record.score)}{record.combo && ` ${COMBO_LABELS[record.combo]}`}</span>}
          </span>
        </button>
        {expanded && <div id="record-list-details" className="record-list-details">
          {record && <NextGrade record={record} />}
          <div className="record-list-actions">
            {TOLERANCE_DIFFICULTIES.includes(chart.difficulty) && <button type="button" aria-haspopup="dialog" onClick={() => onTolerance(chart)}>容错</button>}
            <button type="button" aria-haspopup="dialog" onClick={() => onOpenSong(chart)}>详情</button>
            {actions && <Fragment>
              <button type="button" aria-haspopup="dialog" disabled={disabled} onClick={() => actions.edit(chart, record)}>{record ? "修改分数" : "录入分数"}</button>
              {record && <button type="button" className="delete" aria-haspopup="dialog" disabled={disabled} onClick={() => actions.remove(record)}>删除</button>}
            </Fragment>}
          </div>
        </div>}
      </li>;
    })}
  </ul>;
}
