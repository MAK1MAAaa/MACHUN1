import { useContext, useImperativeHandle, useMemo, useState, type CSSProperties } from "react";
import {
  DEFAULT_RATE_FILTERS, RATE_DIFFICULTIES, RATE_METRICS,
  rankRateCharts, ratePercent, selectRateCharts, type RateFilters, type RateRow,
} from "../core/achievementRates";
import { catalog } from "../core/catalog";
import { rateSource, type RateCounts } from "../core/chunirecSnapshot";
import { CONSTANT_TABLE_DIFFICULTY_COLORS } from "../core/constantTable";
import { coverImageUrl } from "../core/coverUrls";
import { getChartLevel } from "../core/recordsView";
import { cssBackground, RATING_GRADIENTS } from "../core/scoreColors";
import type { CatalogChart, SingleRating } from "../types";
import { CoverRevisionContext } from "./coverRevision";
import type { RegionViewProps } from "./RegionSwitcher";
import { useRecordExpansion, VirtualRecordRows } from "./VirtualRecordRows";
import { WorkspaceSection } from "./WorkspaceSection";
import "./RatesSection.css";

const format = new Intl.NumberFormat("en-US").format;
const percent = (value: number) => value.toFixed(2) + "%";
const remaining = (gap?: number) => gap === undefined ? "未 AJ" : "差 " + format(gap);

const bands = [...RATE_METRICS].reverse();
const palette = {
  aj: cssBackground(RATING_GRADIENTS.rainbow),
  sssPlus: "linear-gradient(115deg, #efae19, #ffdf63, #f2af19)",
  sss: "linear-gradient(115deg, #97a6bc, #d4dce7, #9cabc0)",
  ssPlus: "linear-gradient(115deg, #b66336, #e29b66, #b86436)",
};

function RateTrack({ counts }: { counts: RateCounts }) {
  // AJ is a combo achievement, so its cumulative rate can exceed SSS+.
  const endpoints = counts.aj > counts.sssPlus ? [...bands].sort((a, b) => counts[a.key] - counts[b.key]) : bands;
  return <span className="rate-track" aria-hidden="true">
    {endpoints.map(({ key }, index) => {
      const previous = index === 0 ? 0 : counts[endpoints[index - 1].key];
      const width = (counts[key] - previous) * 100 / counts.players;
      return width > 0 && <span key={key} className="rate-band" data-metric={key}
        style={{ background: palette[key], width: width + "%" }} />;
    })}
  </span>;
}

function ChartLevel({ chart }: { chart: CatalogChart }) {
  const level = chart.constant?.toFixed(1) ?? "Lv. " + getChartLevel(chart);
  return <b style={{ color: CONSTANT_TABLE_DIFFICULTY_COLORS[chart.difficulty] }}>{chart.difficulty} {level}</b>;
}

function RateCover({ chart }: { chart: CatalogChart }) {
  const cover = coverImageUrl(chart.coverUrl, useContext(CoverRevisionContext));
  return cover ? <img key={cover} src={cover} alt="" loading="lazy" decoding="async" crossOrigin="anonymous"
    onError={event => { event.currentTarget.style.opacity = "0"; }} /> : null;
}

function Recommendations({ rows, metric, onOpenSong }: {
  rows: ReturnType<typeof rankRateCharts>["recommendations"];
  metric: typeof RATE_METRICS[number];
  onOpenSong: (chart: CatalogChart) => void;
}) {
  if (!rows.length) return null;
  return <div className="rates-recommendations">
    <div className="rates-recommend-heading">
      <h3>多数人已达成，你还差</h3>
      <span>{metric.label} 达成率从高到低</span>
    </div>
    <div className="rates-picks">
      {rows.map(({ key, chart, counts, gap }) => {
        const rate = ratePercent(counts, metric.key).toFixed(1) + "%";
        return <button type="button" key={key} className="rate-pick" onClick={() => onOpenSong(chart)}
          aria-label={`查看歌曲详情：${chart.title} ${chart.difficulty}，${metric.label} 达成率 ${rate}，${remaining(gap)}`}>
          <span className="cover-image" data-title={chart.title}><RateCover chart={chart} /></span>
          <strong>{chart.title}</strong>
          <span className="rate-pick-rate">{rate}</span>
          <span className="rate-pick-meta"><ChartLevel chart={chart} />{remaining(gap)}</span>
        </button>;
      })}
    </div>
  </div>;
}

function RateItem({ row, metric, expanded, onToggle, onOpenSong }: {
  row: RateRow;
  metric: typeof RATE_METRICS[number];
  expanded: boolean;
  onToggle: (key: string, button: HTMLButtonElement) => void;
  onOpenSong: (chart: CatalogChart) => void;
}) {
  const { chart, counts, key, rank } = row;
  return <>
    <span className="rate-rank" data-top={rank !== undefined && rank <= 3 || undefined}>{rank ? String(rank).padStart(2, "0") : "—"}</span>
    <button type="button" className="rate-cover cover-image" aria-label={`查看歌曲详情：${chart.title}`} onClick={() => onOpenSong(chart)}>
      <RateCover chart={chart} />
    </button>
    <button type="button" className="rate-row" aria-expanded={counts ? expanded : undefined}
      onClick={counts ? event => onToggle(key, event.currentTarget) : () => onOpenSong(chart)}>
      <strong className="rate-song">{chart.title}</strong>
      <span className="rate-meta">
        <ChartLevel chart={chart} />
        <span>{counts ? format(counts.players) + " 人" : "暂无统计"}</span>
      </span>
      {counts && <RateTrack counts={counts} />}
      <span className="rate-values">
        {RATE_METRICS.map(({ key, label }) =>
          <span className="rate-value" key={key} data-selected={key === metric.key || undefined}>
            <span className="records-sr-only">{label}</span>
            {counts ? percent(ratePercent(counts, key)) : "—"}
            {expanded && counts && <span className="rate-players">{format(counts[key])} 人</span>}
          </span>
        )}
      </span>
      <span className="rate-personal">
        {row.score === undefined ? "未游玩" : <>
          <b>{format(row.score)}</b>
          {row.achieved ? <span className="rate-achieved">✓ {metric.label}</span>
            : <span>{remaining(row.gap)}</span>}
        </>}
      </span>
      {counts && <svg aria-hidden="true" className="rate-expand" viewBox="0 0 16 16"><path d="m3 6 5 5 5-5" /></svg>}
    </button>
    {expanded && counts &&
      <dl className="rate-details">
        {RATE_METRICS.map(({ key, label }) => <div key={key} data-selected={key === metric.key || undefined}>
          <dt>{label}</dt>
          <dd><b>{percent(ratePercent(counts, key))}</b>{format(counts[key])} 人</dd>
        </div>)}
      </dl>
    }
  </>;
}

export default function RatesSection({ active, scores, onOpenSong, initialView, viewRef }: RegionViewProps<"rates"> & {
  active: boolean;
  scores: Readonly<Record<string, SingleRating>>;
  onOpenSong: (chart: CatalogChart) => void;
}) {
  const [selection, setSelection] = useState(initialView?.filters ?? DEFAULT_RATE_FILTERS);
  const { selection: expanded, toggleRecord, collapse } = useRecordExpansion();
  const { charts, filters, levels, constants } = useMemo(() => selectRateCharts(catalog, selection), [catalog, selection]);
  useImperativeHandle(viewRef, () => ({ panel: "rates" as const, filters }), [filters]);
  const { rows, count, median, achievedCount, recommendations } = useMemo(
    () => rankRateCharts(charts, filters, scores), [charts, filters, scores],
  );
  const metricIndex = RATE_METRICS.findIndex(m => m.key === filters.metric);
  const metric = RATE_METRICS[metricIndex];
  const scope = filters.constant === "?" ? "待定" : filters.constant || filters.level || "全部";

  function update(patch: Partial<RateFilters>) {
    collapse();
    setSelection({ ...filters, ...patch });
  }

  return <WorkspaceSection id="rates-title" title="达成率" className="rates-section" headingAction={
    <span className="rates-source">{rateSource.name}</span>
  }>
    <div className="rates-controls">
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
        style={{ "--metric-index": metricIndex } as CSSProperties}>
        {RATE_METRICS.map(({ key, label }) => <button type="button" key={key} aria-pressed={key === filters.metric}
          onClick={() => { if (filters.metric !== key) update({ metric: key }); }}>{label}</button>)}
      </div>
    </div>
    <div className="rates-overview">
      <div className="rates-stat" role="status">
        <span>{scope} 谱面的 {metric.label} 达成率中位数</span>
        <strong>{median === null ? "—" : percent(median)}</strong>
        <span>{format(count)} / {format(rows.length)} 张有统计，你已达成 <b>{format(achievedCount)}</b> 张</span>
      </div>
      <Recommendations rows={recommendations} metric={metric} onOpenSong={onOpenSong} />
    </div>
    <div className="rates-ranking">
      <div className="rates-summary">
        <div className="rates-legend" aria-hidden="true">
          {bands.map(({ key, label }) => <span key={key}>
            <i className="rate-band" data-metric={key} style={{ background: palette[key] }} />{label}
          </span>)}
          <span><i className="rate-band" data-metric="below" />&lt;SS+</span>
        </div>
        <div className="rate-values" aria-hidden="true">
          {RATE_METRICS.map(({ key, label }) => <span className="rate-value" key={key}
            data-selected={key === filters.metric || undefined}>{label}</span>)}
        </div>
        <button className="rates-order" type="button" onClick={() => update({ ascending: !filters.ascending })}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d={filters.ascending ? "M2 3h4M2 8h8M2 13h12" : "M2 3h12M2 8h8M2 13h4"} /></svg>
          {filters.ascending ? "升序" : "降序"}
        </button>
      </div>
      <VirtualRecordRows active={active} rows={rows} selection={expanded}
        list={{ className: "rates-list", label: "达成率排行", itemClassName: "rate-item", ordered: true }}>
        {row => <RateItem row={row} metric={metric}
          expanded={row.key === expanded} onToggle={toggleRecord} onOpenSong={onOpenSong} />}
      </VirtualRecordRows>
      {!rows.length && <p className="rates-empty">暂无符合条件的谱面</p>}
    </div>
  </WorkspaceSection>;
}
