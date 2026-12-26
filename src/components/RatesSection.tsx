import { useContext, useMemo, useRef, useState } from "react";
import {
  DEFAULT_RATE_FILTERS, RATE_DIFFICULTIES, RATE_METRICS,
  majorityTargets, rankRateCharts, ratePercent, rateStanding, selectRateCharts,
  type RateFilters, type RateRow, type RateStanding,
} from "../core/achievementRates";
import { catalog } from "../core/catalog";
import { rateSource } from "../core/chunirecSnapshot";
import { CONSTANT_TABLE_DIFFICULTY_COLORS } from "../core/constantTable";
import { coverImageUrl } from "../core/coverUrls";
import { getChartLevel, paginateRecords } from "../core/recordsView";
import type { CatalogChart, SingleRating } from "../types";
import { CoverRevisionContext } from "./coverRevision";
import { RecordsPagination } from "./RecordsPagination";
import { WorkspaceSection } from "./WorkspaceSection";
import "./RatesSection.css";

const format = new Intl.NumberFormat("en-US").format;
const percent = (value: number) => value.toFixed(2) + "%";

function Standing({ standing, metric }: { standing: RateStanding; metric: RateFilters["metric"] }) {
  if (standing.state === "unplayed") return <span className="rate-mine" data-state="unplayed">未游玩</span>;
  const label = RATE_METRICS.find(item => item.key === metric)!.label;
  if (standing.state === "achieved") return <span className="rate-mine" data-state="achieved">✓ {label}</span>;
  return <span className="rate-mine" data-state="missed">{standing.gap === null ? `未 ${label}` : <>差 <b>{format(standing.gap)}</b></>}</span>;
}

function RateLegend() {
  return <span className="rate-legend" aria-hidden="true">{RATE_METRICS.map(({ key, label }) => <span key={key} data-metric={key}>{label}</span>)}</span>;
}

function RateItem({ row, record, metric, expanded, onToggle, onOpenSong }: {
  row: RateRow;
  record?: SingleRating;
  metric: RateFilters["metric"];
  expanded: boolean;
  onToggle: () => void;
  onOpenSong: (chart: CatalogChart) => void;
}) {
  const { chart, counts, key, rank } = row;
  const cover = coverImageUrl(chart.coverUrl, useContext(CoverRevisionContext));
  const level = chart.constant?.toFixed(1) ?? "Lv. " + getChartLevel(chart);
  return <li className="rate-item" data-chart-key={key} data-expanded={expanded || undefined}>
    <span className="rate-rank" data-top={rank !== undefined && rank <= 3 || undefined}>{rank ? String(rank).padStart(2, "0") : "—"}</span>
    <button type="button" className="rate-cover cover-image" aria-label={`查看歌曲详情：${chart.title}`} onClick={() => onOpenSong(chart)}>
      {cover && <img key={cover} src={cover} alt="" loading="lazy" decoding="async" crossOrigin="anonymous"
        onError={event => { event.currentTarget.style.opacity = "0"; }} />}
    </button>
    <button type="button" className="rate-row" aria-expanded={counts ? expanded : undefined}
      onClick={counts ? onToggle : () => onOpenSong(chart)}>
      <span className="rate-song">
        <strong>{chart.title}</strong>
        <span className="rate-meta">
          <b style={{ color: CONSTANT_TABLE_DIFFICULTY_COLORS[chart.difficulty] }}>{chart.difficulty} {level}</b>
          <span>{counts ? format(counts.players) + " 人" : "暂无统计"}</span>
        </span>
      </span>
      <span className="rate-stack" aria-hidden="true">{counts && RATE_METRICS.map(({ key }) =>
        <i key={key} data-metric={key} style={{ width: ratePercent(counts, key) + "%" }} />)}</span>
      <span className="rate-values">
        {RATE_METRICS.map(({ key, label }) => {
          const value = counts && ratePercent(counts, key);
          return <span className="rate-value" key={key} data-selected={key === metric || undefined}>
            <span className="records-sr-only">{label}</span>
            {value === undefined ? "—" : percent(value)}
            {expanded && counts && <span className="rate-players">{format(counts[key])} 人</span>}
          </span>;
        })}
      </span>
      <span className="rate-result">
        {record && <span className="rate-score"><span className="records-sr-only">我的成绩 </span>{format(record.score)}</span>}
        <Standing standing={rateStanding(record, metric)} metric={metric} />
      </span>
      {counts && <svg aria-hidden="true" className="rate-expand" viewBox="0 0 16 16"><path d="m3 6 5 5 5-5" /></svg>}
    </button>
    {expanded && counts &&
      <dl className="rate-details">
        {RATE_METRICS.map(({ key, label }) => <div key={key} data-selected={key === metric || undefined}>
          <dt>{label}</dt>
          <dd><b>{percent(ratePercent(counts, key))}</b>{format(counts[key])} 人</dd>
        </div>)}
      </dl>
    }
  </li>;
}

export default function RatesSection({ scores, onOpenSong }: {
  scores: Readonly<Record<string, SingleRating>>;
  onOpenSong: (chart: CatalogChart) => void;
}) {
  const [selection, setSelection] = useState(DEFAULT_RATE_FILTERS);
  const [requestedPage, setPage] = useState(1);
  const [expanded, setExpanded] = useState<string>();
  const controls = useRef<HTMLDivElement>(null);
  const { charts, filters, levels, constants } = useMemo(() => selectRateCharts(catalog, selection), [catalog, selection]);
  const { rows, count, median } = useMemo(() => rankRateCharts(charts, filters), [charts, filters]);
  const targets = useMemo(() => majorityTargets(rows, filters.metric, scores), [rows, filters.metric, scores]);
  const achieved = rows.filter(row => rateStanding(scores[row.key], filters.metric).state === "achieved").length;
  const metricLabel = RATE_METRICS.find(item => item.key === filters.metric)!.label;
  const coverRevision = useContext(CoverRevisionContext);
  const pagination = paginateRecords(rows, requestedPage);
  const { page, pageCount } = pagination;

  function update(patch: Partial<RateFilters>) {
    setExpanded(undefined);
    setPage(1);
    setSelection({ ...filters, ...patch });
  }

  function changePage(next: number) {
    setExpanded(undefined);
    setPage(next);
    if (controls.current && controls.current.getBoundingClientRect().top < 0) {
      controls.current.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }

  return <WorkspaceSection id="rates-title" title="达成率" className="rates-section" headingAction={
    <span className="rates-source">{rateSource.name} · {rateSource.date.replaceAll("-", ".")}</span>
  }>
    <div className="rates-controls" ref={controls}>
      <div className="rates-filters">
        <select className="records-filter" aria-label="达成率难度" value={filters.difficulty}
          onChange={event => update({ difficulty: event.target.value as RateFilters["difficulty"] })}>
          <option value="">全部难度</option>
          {RATE_DIFFICULTIES.map(d => <option key={d}>{d}</option>)}
        </select>
        <select className="records-filter" aria-label="达成率等级" value={filters.level}
          onChange={event => update({ level: event.target.value, constant: "" })}>
          <option value="">全部等级</option>
          {levels.map(level => <option key={level} value={level}>{level}</option>)}
        </select>
        <select className="records-filter" aria-label="达成率定数" value={filters.constant}
          onChange={event => update({ constant: event.target.value })}>
          <option value="">全部定数</option>
          {constants.map(constant => <option key={constant} value={constant}>{constant === "?" ? "待定" : constant}</option>)}
        </select>
      </div>
      <div className="rates-metrics" role="group" aria-label="达成目标">
        {RATE_METRICS.map(({ key, label }) => <button type="button" key={key} aria-pressed={key === filters.metric}
          onClick={() => { if (filters.metric !== key) update({ metric: key }); }}>{label}</button>)}
      </div>
    </div>
    <aside className="rates-overview">
      <div className="rates-summary" role="status">
        <h3>{filters.level || "全部"} 谱面的 {metricLabel} 达成率中位数</h3>
        <strong>{median === null ? "—" : percent(median)}</strong>
        <p>{count === rows.length ? `${format(count)} 张谱面` : `${format(count)} / ${format(rows.length)} 张有统计`}，你已达成 <b>{format(achieved)}</b> 张</p>
      </div>
      {targets.length > 0 && <div className="rates-targets">
        <h3>多数人已达成，你还差 <small>{metricLabel} 达成率从高到低</small></h3>
        <ul>{targets.slice(0, 7).map(({ chart, key, percent: value, standing }) => {
          const cover = coverImageUrl(chart.coverUrl, coverRevision);
          return <li key={key}><button type="button" aria-haspopup="dialog" onClick={() => onOpenSong(chart)} title={chart.title}>
            <span className="cover-image" aria-hidden="true">{cover && <img key={cover} src={cover} alt="" loading="lazy" decoding="async" crossOrigin="anonymous"
              onError={event => { event.currentTarget.style.opacity = "0"; }} />}</span>
            <strong>{chart.title}</strong>
            <span className="rates-target-meta"><b style={{ color: CONSTANT_TABLE_DIFFICULTY_COLORS[chart.difficulty] }}>{chart.difficulty} {chart.constant?.toFixed(1) ?? "Lv. " + getChartLevel(chart)}</b>
              <Standing standing={standing} metric={filters.metric} /></span>
            <span className="rates-target-percent">{value.toFixed(1)}%</span>
          </button></li>;
        })}</ul>
      </div>}
    </aside>
    <div className="rates-table">
    <div className="rates-table-heading">
      <RateLegend />
      <span className="rates-columns" aria-hidden="true">{RATE_METRICS.map(({ key, label }) =>
        <span key={key} data-selected={key === filters.metric || undefined}>{label}</span>)}</span>
      <button className="rates-order" type="button" onClick={() => update({ ascending: !filters.ascending })}>
        {filters.ascending ? "升序 ↑" : "降序 ↓"}
      </button>
    </div>
    <ol className="rates-list" aria-label="达成率排行" key={page}>
      {pagination.rows.map(row => <RateItem key={row.key} row={row} record={scores[row.key]} metric={filters.metric}
        expanded={row.key === expanded} onToggle={() => setExpanded(row.key === expanded ? undefined : row.key)} onOpenSong={onOpenSong} />)}
    </ol>
    {!rows.length && <p className="rates-empty">暂无符合条件的谱面</p>}
    {pageCount > 1 && <RecordsPagination label="达成率分页" page={page} pageCount={pageCount} changePage={changePage} />}
    </div>
  </WorkspaceSection>;
}
