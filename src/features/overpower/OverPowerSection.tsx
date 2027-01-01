import { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { CatalogChart } from "../../types/catalog";
import type { ComboStatus, SingleRating } from "../../types/score";
import { chartKey } from "../../core/catalog/chartKey";
import { catalog } from "../../core/catalog";
import { coverImageUrl } from "../../shared/images/jackets";
import { buildOverPower, formatOp, projectOverPower, type OverPowerEntry, type OverPowerFilter } from "../../core/score/overPower";
import { formatScore, SCORE_MAX, SSS_SCORE_MINIMUM, SSS_PLUS_SCORE_MINIMUM } from "../../core/score/rating";
import { getChartLevel } from "../../core/catalog/levels";
import { getChartFilterOptions } from "../../core/catalog/filters";
import { COMBO_LABELS } from "../../core/score/achievements";
import { normalizeSearchText } from "../../core/catalog/search";
import { CloseButton } from "../../shared/ui/CloseButton";
import type { RegionViewProps } from "../../app/region/regionView";
import { VirtualRecordRows } from "../../shared/ui/VirtualRecordRows";
import { WorkspaceSection } from "../../shared/ui/WorkspaceSection";
import "./OverPowerSection.css";

const scopeLabels = { version: "版本", genre: "分类", level: "等级" };
const sorts = {
  value: { label: "当前 OP", by: (entry: OverPowerEntry) => entry.value },
  remaining: { label: "可提升", by: (entry: OverPowerEntry) => entry.maximum - entry.value },
  progress: { label: "达成率", by: (entry: OverPowerEntry) => entry.value / entry.maximum },
};
function percentage(value: number, maximum: number) {
  return maximum ? formatOp(value / maximum * 100) + "%" : "—";
}

function Cover({ chart }: { chart: CatalogChart }) {
  const url = coverImageUrl(chart.coverUrl);
  return <span className="cover-image" aria-hidden="true">
    {url && <img key={url} alt="" src={url} loading="lazy" decoding="async" onError={e => { e.currentTarget.style.opacity = "0"; }} />}
  </span>;
}

interface Props extends RegionViewProps<"overpower"> {
  active: boolean;
  scores: Record<string, SingleRating>;
  nicknameOverrides: Record<string, string[]>;
}

export function OverPowerSection({ active, scores, nicknameOverrides, initialView, viewRef }: Props) {
  const options = useMemo(() => {
    const charts = catalog.filter(chart => chart.constant !== null);
    const { versions, genres } = getChartFilterOptions(charts);
    // OP 的等级选项保留谱面原级别，不将 16 并入 15+。
    const levels = [...new Set(charts.map(getChartLevel).filter(level => level !== null))]
      .sort((a, b) => parseInt(b) - parseInt(a) || b.length - a.length);
    return { version: versions.reverse(), genre: genres, level: levels };
  }, []);
  const [scope, setScope] = useState<OverPowerFilter>(() => {
    const saved = initialView?.scope;
    const field = saved?.field === "genre" || saved?.field === "level" ? saved.field : "version";
    return { field, value: saved && options[field].includes(saved.value) ? saved.value : "" };
  });
  const [query, setQuery] = useState(typeof initialView?.query === "string" ? initialView.query : "");
  const [sort, setSort] = useState<keyof typeof sorts>(
    initialView?.sort === "remaining" || initialView?.sort === "progress" ? initialView.sort : "value",
  );
  useImperativeHandle(viewRef, () => ({ panel: "overpower" as const, scope, query, sort }), [scope, query, sort]);
  const [dialog, setDialog] = useState<OverPowerEntry | "rules">();
  const summary = useMemo(() => buildOverPower(catalog, scores, scope), [scores, scope]);
  const scopeName = !scope.value ? "全曲" : scope.field === "level" ? "Lv. " + scope.value : scope.value;
  const rows = useMemo(() => {
    const text = normalizeSearchText(query);
    const { by } = sorts[sort];
    return summary.entries.filter(({ chart }) => {
      return !text || chart.id === text || [chart.title, ...chart.nickname, ...(nicknameOverrides[chart.id] ?? [])]
        .some(name => normalizeSearchText(name).includes(text));
    }).sort((a, b) => Number(b.chart.id === text) - Number(a.chart.id === text)
      || by(b) - by(a) || Number(!!b.record) - Number(!!a.record) || b.maximum - a.maximum);
  }, [query, sort, summary, nicknameOverrides]);

  return <WorkspaceSection id="overpower-title" title="OVER POWER" className="overpower-section"
    headingAction={<button type="button" className="op-rules-button" onClick={() => setDialog("rules")}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8" /><path d="M7.8 7.5a2.25 2.25 0 1 1 3.4 1.95C10.3 10 10 10.25 10 11.4M10 14v.1" /></svg>
      计算规则
    </button>}>
    <div className="op-filters" role="group" aria-label="OP 范围">
      <select className="records-filter" aria-label="OP 筛选方式" value={scope.field}
        onChange={e => setScope({ field: e.target.value as OverPowerFilter["field"], value: "" })}>
        {Object.entries(scopeLabels).map(([field, label]) => <option key={field} value={field}>按{label}</option>)}
      </select>
      <select className="records-filter" aria-label={"OP " + scopeLabels[scope.field]} value={scope.value}
        onChange={e => setScope({ ...scope, value: e.target.value })}>
        <option value="">全部{scopeLabels[scope.field]}</option>
        {options[scope.field].map(item => <option key={item} value={item}>{scope.field === "level" ? "Lv. " + item : item}</option>)}
      </select>
    </div>
    <div className="op-summary">
      <div className="op-summary-top">
        <span>{scopeName} OP</span>
        <span>达成率</span>
      </div>
      <div className="op-summary-values">
        <strong>{formatOp(summary.value)}</strong>
        <strong>{percentage(summary.value, summary.maximum)}</strong>
      </div>
      <div className="op-progress" aria-hidden="true"><span style={{ width: summary.maximum ? percentage(summary.value, summary.maximum) : 0 }} /></div>
      <div className="op-summary-meta">
        <span>已游玩 <b>{formatScore(summary.played)} / {formatScore(summary.entries.length)}</b> 首</span>
        <span>理论值 <b>{formatScore(summary.maximum)}</b></span>
      </div>
    </div>

    <label className="op-search record-search records-filter-search">
      <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="6" /><path d="m13 13 4.5 4.5" /></svg>
      <input type="search" aria-label="搜索 OP 乐曲" placeholder="曲名/别名/ID" value={query}
        onChange={e => setQuery(e.target.value)} />
    </label>
    <div className="op-list-heading">
      <span>共 {formatScore(rows.length)} 首</span>
      <label>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5h14M3 10h10M3 15h6" /></svg>
        <select aria-label="OP 降序排序" value={sort} onChange={e => setSort(e.target.value as keyof typeof sorts)}>
          {Object.entries(sorts).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
    </div>
    <VirtualRecordRows active={active} rows={rows} list={{ className: "op-list", label: "OP 乐曲" }}>
      {entry => {
        const { chart, record, value, maximum } = entry;
        return <button type="button" className="op-row" onClick={() => setDialog(entry)}>
          <Cover chart={chart} />
          <span className="op-song">
            <strong>{chart.title}</strong>
            <span>
              <span className={"diff-tag " + chart.difficulty.toLowerCase()}>{chart.difficulty} {chart.constant?.toFixed(1)}</span>
              {record ? formatScore(record.score) : "未游玩"}
              {record?.combo && <b>{COMBO_LABELS[record.combo]}</b>}
            </span>
          </span>
          <span className="op-contribution">
            <strong>{sort === "progress" ? percentage(value, maximum) : sort === "remaining" ? "+" + formatOp(maximum - value) : formatOp(value)}</strong>
            <span>{sort === "value" ? "/ " + formatOp(maximum) : formatOp(value) + " OP"}</span>
          </span>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 4 4 4-4 4" /></svg>
        </button>;
      }}
    </VirtualRecordRows>
    {!rows.length && <p className="op-empty">没有符合条件的乐曲</p>}

    {dialog === "rules" ? <OpDialog title="计算规则" onClose={() => setDialog(undefined)}>
      <dl className="op-rules">
        <dt>单曲贡献</dt>
        <dd>每首歌只计入筛选范围内 OP 最高的一张谱面，常规谱和 ULT 一起比较。按等级筛选时，同曲同等级的多张谱面也只计一次。</dd>
        <dt>分数与加成</dt>
        <dd>使用当前区服的谱面定数。不超过 1,007,500 分时，单谱 Rating 保留完整精度后乘以 5。超过该分数后，每多 1 分增加 0.0015 OP。</dd>
        <dd>达到 S 后，FC 加 0.5，AJ 加 1。满分按 AJC 计算，额外加 0.25。</dd>
        <dt>理论值与达成率</dt>
        <dd>单谱理论值为（定数 + 3）× 5。每首歌取筛选范围内的最高定数。理论值按本地曲库全部解锁估算，达成率为当前 OP 除以理论值。</dd>
        <dt>试算</dt>
        <dd>点选乐曲可试算。预计总值分别保留同谱最高分和最佳连击标记，再比较该曲原有贡献。试算不会写入成绩。</dd>
      </dl>
    </OpDialog> : dialog && <OpDialog title="OP 试算" chart={dialog.chart} onClose={() => setDialog(undefined)}>
      <OpTrial entry={dialog} scores={scores} total={summary.value} scopeName={scopeName} />
    </OpDialog>}
  </WorkspaceSection>;
}

function OpDialog({ title, chart, onClose, children }: {
  title: string;
  chart?: CatalogChart;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    const previousOverflow = document.body.style.overflow;
    element.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      element.close();
      document.body.style.overflow = previousOverflow;
    };
  }, []);
  return <dialog ref={dialog} className="op-dialog" aria-label={chart ? chart.title + " " + title : title}
    onCancel={e => { e.preventDefault(); onClose(); }}
    onClick={e => {
      if (e.target !== e.currentTarget) return;
      const box = e.currentTarget.getBoundingClientRect();
      if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) onClose();
    }}>
    <header>
      {chart && <Cover chart={chart} />}
      <div>{chart && <span>{title}</span>}<h2>{chart?.title ?? title}</h2></div>
      <CloseButton autoFocus label={"关闭" + (chart ? " " : "") + title} onClick={onClose} />
    </header>
    {children}
  </dialog>;
}

function OpTrial({ entry, scores, total, scopeName }: {
  entry: OverPowerEntry;
  scores: Props["scores"];
  total: number;
  scopeName: string;
}) {
  const [chart, setChart] = useState(entry.chart);
  const record = scores[chartKey(chart)];
  const [input, setInput] = useState(String(record?.score ?? SSS_SCORE_MINIMUM));
  const [combo, setCombo] = useState<ComboStatus | undefined>(record?.combo);
  const score = Number(input);
  const valid = /^\d+$/.test(input) && score <= SCORE_MAX;
  const selected = score === SCORE_MAX ? "ajc" : combo === "ajc" ? "aj" : combo;
  const result = valid && projectOverPower(entry, chart, record, score, selected);
  return <>
    {entry.charts.length === 1
      ? <span className={"op-single diff-tag " + chart.difficulty.toLowerCase()}>{chart.difficulty} {chart.constant?.toFixed(1)}</span>
      : <div className="op-segments op-charts" role="group" aria-label="试算谱面">
        {entry.charts.map(item => <button type="button" key={item.difficulty} aria-pressed={item === chart}
          className={item.difficulty.toLowerCase()} onClick={() => {
            if (item === chart) return;
            const saved = scores[chartKey(item)];
            setChart(item);
            setInput(String(saved?.score ?? SSS_SCORE_MINIMUM));
            setCombo(saved?.combo);
          }}>{item.difficulty}<span>{item.constant?.toFixed(1)}</span></button>)}
      </div>}
    <div className="op-trial-label"><label htmlFor="op-score">试算分数</label><span>当前成绩 {record ? formatScore(record.score) : "未游玩"}</span></div>
    <div className="op-input">
      <input id="op-score" aria-label="试算分数" type="text" inputMode="numeric" value={input} aria-invalid={!valid}
        onChange={e => setInput(e.target.value.normalize("NFKC").replace(/[,\s]/g, ""))} onFocus={e => e.target.select()} />
      <button type="button" onClick={() => setInput(String(SSS_SCORE_MINIMUM))}>SSS</button>
      <button type="button" onClick={() => setInput(String(SSS_PLUS_SCORE_MINIMUM))}>SSS+</button>
      <button type="button" onClick={() => setInput(String(SCORE_MAX))}>满分</button>
    </div>
    <div className="op-segments" role="group" aria-label="连击标记">
      {([undefined, "fc", "aj", "ajc"] as const).map(status => <button type="button" key={status ?? "none"}
        aria-pressed={selected === status} disabled={selected === "ajc" && status !== "ajc"}
        onClick={() => {
          if (status === "ajc") setInput(String(SCORE_MAX));
          else setCombo(status);
        }}>{status ? COMBO_LABELS[status] : "无"}</button>)}
    </div>
    <div className="op-trial-result" aria-live="polite">
      {result ? <>
        <div><span>单谱 OP / {formatOp(result.trial.maximum)}</span><span>达成率</span></div>
        <div><strong>{result.trial.value.toFixed(4)}</strong><strong>{percentage(result.trial.value, result.trial.maximum)}</strong></div>
        <div className="op-breakdown"><span>分数 {result.trial.scorePower.toFixed(4)}</span><span>加成 +{result.trial.bonus.toFixed(2)}</span></div>
        <div className="op-forecast"><span>预计 {scopeName} OP</span><span><b>{formatOp(total + result.gain)}</b><b>+{result.gain.toFixed(4)}</b></span></div>
      </> : <p role="alert">请输入 0 到 1,010,000 之间的整数</p>}
    </div>
  </>;
}
