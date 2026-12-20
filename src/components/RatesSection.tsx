import { useContext, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  DEFAULT_RATE_FILTERS, RATE_DIFFICULTIES, RATE_METRICS,
  rankRateCharts, ratePercent, selectRateCharts, type RateFilters, type RateRow,
} from "../core/achievementRates";
import { catalog } from "../core/catalog";
import { rateSource } from "../core/chunirecSnapshot";
import { CONSTANT_TABLE_DIFFICULTY_COLORS } from "../core/constantTable";
import { coverImageUrl } from "../core/coverUrls";
import { getChartLevel, paginateRecords } from "../core/recordsView";
import type { CatalogChart } from "../types";
import { CoverRevisionContext } from "./coverRevision";
import { RecordsPagination } from "./RecordsPagination";
import { WorkspaceSection } from "./WorkspaceSection";
import "./RatesSection.css";

const format = new Intl.NumberFormat("en-US").format;
const percent = (value: number) => value.toFixed(2) + "%";

function RateItem({ row, metric, expanded, onToggle, onOpenSong }: {
  row: RateRow;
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
      <span className="rate-values">
        {RATE_METRICS.map(({ key, label }) => {
          const value = counts && ratePercent(counts, key);
          return <span className="rate-value" key={key} data-selected={key === metric || undefined}>
            <span className="records-sr-only">{label}</span>
            {value === undefined ? "—" : percent(value)}
            {value !== undefined && <span className="rate-track"><span style={{ width: value + "%" }} /></span>}
            {expanded && counts && <span className="rate-players">{format(counts[key])} 人</span>}
          </span>;
        })}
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

export default function RatesSection({ onOpenSong }: {
  onOpenSong: (chart: CatalogChart) => void;
}) {
  const [selection, setSelection] = useState(DEFAULT_RATE_FILTERS);
  const [requestedPage, setPage] = useState(1);
  const [expanded, setExpanded] = useState<string>();
  const controls = useRef<HTMLDivElement>(null);
  const { charts, filters, levels, constants } = useMemo(() => selectRateCharts(catalog, selection), [catalog, selection]);
  const { rows, count, median } = useMemo(() => rankRateCharts(charts, filters), [charts, filters]);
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
    <span className="rates-source">数据来源{rateSource.name}</span>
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
      <div className="rates-metrics" role="group" aria-label="达成目标"
        style={{ "--metric-index": RATE_METRICS.findIndex(m => m.key === filters.metric) } as CSSProperties}>
        {RATE_METRICS.map(({ key, label }) => <button type="button" key={key} aria-pressed={key === filters.metric}
          onClick={() => { if (filters.metric !== key) update({ metric: key }); }}>{label}</button>)}
      </div>
    </div>
    <div className="rates-summary">
      <div role="status">
        <span>{format(count)}{count !== rows.length && " / " + format(rows.length)} {count === rows.length ? "张谱面" : "张有统计"}</span>
        {median !== null && <span>中位数 <b>{percent(median)}</b></span>}
      </div>
      <button className="rates-order" type="button" onClick={() => update({ ascending: !filters.ascending })}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d={filters.ascending ? "M2 3h4M2 8h8M2 13h12" : "M2 3h12M2 8h8M2 13h4"} /></svg>
        {filters.ascending ? "升序" : "降序"}
      </button>
    </div>
    <ol className="rates-list" aria-label="达成率排行" key={page}>
      {pagination.rows.map(row => <RateItem key={row.key} row={row} metric={filters.metric}
        expanded={row.key === expanded} onToggle={() => setExpanded(row.key === expanded ? undefined : row.key)} onOpenSong={onOpenSong} />)}
    </ol>
    {!rows.length && <p className="rates-empty">暂无符合条件的谱面</p>}
    {pageCount > 1 && <RecordsPagination label="达成率分页" page={page} pageCount={pageCount} changePage={changePage} />}
  </WorkspaceSection>;
}
