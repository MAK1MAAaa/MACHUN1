import { useContext, useImperativeHandle, useMemo, useState, type CSSProperties } from "react";
import { chartKey } from "../core/b30";
import { CATALOG_GAME_VERSION, catalog } from "../core/catalog";
import { CONSTANT_TABLE_DIFFICULTY_COLORS } from "../core/constantTable";
import { coverImageUrl } from "../core/coverUrls";
import { formatScore } from "../core/rating";
import { getRecordsFilterOptions } from "../core/recordsView";
import type { WorkspaceRegion } from "../core/regions";
import { cssBackground, RATING_GRADIENTS } from "../core/scoreColors";
import { formatVersionTitleName, getOfficialTitlePreview } from "../core/titlePreviews";
import {
  buildTitleProgress, groupTitleChartsByLevel, groupTitleChartsByProgress,
  TITLE_DIFFICULTIES, TITLE_PLATES, TITLE_SCORE_TARGETS,
  type TitleChartProgress, type TitleDifficulty, type TitlePlate,
} from "../core/titleProgress";
import type { CatalogChart, SingleRating } from "../types";
import type { RegionViewProps } from "./RegionSwitcher";
import { WorkspaceSection } from "./WorkspaceSection";
import { CoverRevisionContext } from "./coverRevision";
import "./ConstantTableSection.css";
import "./TitleSection.css";

const difficultyLabels: Record<TitleDifficulty, string> = { MAS: "紫谱", EXP: "红谱", ADV: "黄谱", BAS: "绿谱" };
const requirements = { SPIRIT: "达到 S", TRIBUTE: "达到 SSS", LEGEND: "达成 AJ 或 AJC" };
const plateBackgrounds: Record<TitlePlate, string> = {
  SPIRIT: "linear-gradient(115deg, #b8c4d5, #edf2fa, #b3bfcf)",
  TRIBUTE: "linear-gradient(115deg, #ffca52, #fff5ad, #ffc549)",
  LEGEND: cssBackground(RATING_GRADIENTS.rainbow),
};

function chartMetric({ chart, score, achieved }: TitleChartProgress, target: number | null) {
  if (achieved) return null;
  if (score === undefined) return <span className="title-chart-meta">定数 {chart.constant?.toFixed(1) ?? "未知"}</span>;
  if (target === null) return <span className="title-chart-meta">{formatScore(score)}</span>;
  return <span className="title-chart-meta">差 <strong>{formatScore(target - score)}</strong></span>;
}

export function TitleSection({ region, scores, onOpenSong, initialView, viewRef }: RegionViewProps<"titles"> & {
  region: WorkspaceRegion;
  scores: Record<string, SingleRating>;
  onOpenSong: (chart: CatalogChart) => void;
}) {
  const coverRevision = useContext(CoverRevisionContext);
  const currentVersion = CATALOG_GAME_VERSION;
  const versions = useMemo(() => getRecordsFilterOptions(catalog.filter(chart => chart.difficulty !== "ULT")).versions, [catalog]);
  const defaultVersion = region === "jp" ? versions.filter(version => version !== currentVersion).pop() ?? currentVersion : currentVersion;
  const [selectedVersion, setSelectedVersion] = useState(initialView && versions.includes(initialView.version) ? initialView.version : defaultVersion);
  const [difficulty, setDifficulty] = useState<TitleDifficulty>(initialView && TITLE_DIFFICULTIES.includes(initialView.difficulty) ? initialView.difficulty : "MAS");
  const [plate, setPlate] = useState<TitlePlate>(initialView && TITLE_PLATES.includes(initialView.plate) ? initialView.plate : "SPIRIT");
  const [groupByLevel, setGroupByLevel] = useState(initialView?.groupByLevel === true);
  const [failedPreview, setFailedPreview] = useState<string>();
  const difficultyStyle = { "--constant-difficulty-color": CONSTANT_TABLE_DIFFICULTY_COLORS[difficulty] } as CSSProperties;
  const plateStyle = { backgroundImage: plateBackgrounds[plate] };
  const version = versions.includes(selectedVersion) ? selectedVersion : versions[0] ?? "";
  useImperativeHandle(viewRef, () => ({ panel: "titles" as const, version, difficulty, plate, groupByLevel }), [version, difficulty, plate, groupByLevel]);
  const { groups, earned } = useMemo(() => buildTitleProgress(catalog, scores, version, plate), [catalog, scores, version, plate]);
  const selectedGroup = groups.find(group => group.difficulty === difficulty);
  const { remaining, unplayed, achieved } = useMemo(() => groupTitleChartsByProgress(selectedGroup?.entries ?? []), [selectedGroup]);
  const levelGroups = useMemo(() => groupByLevel && selectedGroup ? groupTitleChartsByLevel(selectedGroup.entries) : [], [groupByLevel, selectedGroup]);
  const progressPreview = region === "jp" && version === currentVersion;
  const preview = progressPreview ? undefined : getOfficialTitlePreview(version, plate);
  const useTierBadge = progressPreview || version === "X-VERSE" || version === "X-VERSE-X" || version === "MATE";
  const titleName = preview?.name ?? (region === "jp" || useTierBadge
    ? formatVersionTitleName(version, plate) : `${plate} OF ${version}`);
  const progressGroups = [
    { id: "remaining", name: plate === "LEGEND" ? "已游玩未达成" : "离达成最近", entries: remaining },
    { id: "unplayed", name: "未游玩", entries: unplayed },
    { id: "achieved", name: "已达成", entries: achieved },
  ];

  function renderCharts(entries: TitleChartProgress[], name: string) {
    return <ol className="constant-table-grid" aria-label={`${difficulty} ${name} 称号谱面`}>
      {entries.map(entry => {
        const { chart, achieved, score } = entry;
        const coverUrl = coverImageUrl(chart.coverUrl, coverRevision);
        const status = achieved ? "已达成" : score === undefined ? "未游玩" : "未达成";
        const key = chartKey(chart);
        return <li key={key} className="constant-table-card" data-chart-key={key} data-achieved={achieved}>
          <button type="button" className="constant-table-cover" aria-label={`查看歌曲详情：${chart.title}，${chart.difficulty}，${status}`}
            title={`${chart.title} · ${chart.difficulty} · ${status}`} aria-haspopup="dialog" onClick={() => onOpenSong(chart)}>
            <span className="constant-table-cover-placeholder" aria-hidden="true">NO COVER</span>
            {coverUrl && <img key={coverUrl} src={coverUrl} alt="" crossOrigin="anonymous" loading="lazy" onError={event => { event.currentTarget.style.opacity = "0"; }} />}
            {groupByLevel && achieved && <span className="title-cover-achieved" aria-hidden="true" />}
          </button>
          {!groupByLevel && chartMetric(entry, TITLE_SCORE_TARGETS[plate])}
        </li>;
      })}
    </ol>;
  }

  return <WorkspaceSection id="titles-title" title="称号" className="constant-table-section title-section"
    headingAction={<select className="constant-table-filter-select title-version" aria-label="称号版本" value={version}
      disabled={!versions.length} onChange={event => setSelectedVersion(event.target.value)}>
      {versions.map(value => <option key={value} value={value}>{value}</option>)}
    </select>}>
    {version && <div className="title-summary" role="status">
      <div className="title-plate" data-earned={earned}>
        {preview && failedPreview !== preview.url
          ? <img className="title-plate-preview" key={preview.url} src={preview.url} alt={preview.name}
            width={608} height={74} decoding="async"
            onError={() => setFailedPreview(preview.url)} />
          : <strong className="title-plate-name" data-plate={plate} style={plateStyle}>{titleName}</strong>}
        <span className="title-plate-state">{progressPreview ? "完成条件" : "称号"}{earned ? "已达成" : "未达成"}</span>
      </div>
      <div className="title-progress">
        <div className="title-progress-heading">
          <span>全部 {difficulty} {requirements[plate]}</span>
          <span className="title-difficulty-progress">{achieved.length}/{selectedGroup?.entries.length ?? 0}</span>
        </div>
        <div className="title-progress-track" aria-hidden="true">
          {achieved.length > 0 && <span className="is-achieved" style={{ flexGrow: achieved.length }} />}
          {remaining.length > 0 && <span className="is-remaining" style={{ flexGrow: remaining.length }} />}
          {unplayed.length > 0 && <span style={{ flexGrow: unplayed.length }} />}
        </div>
        <div className="title-progress-counts">
          <span>已达成 {achieved.length}</span>
          <span>已游玩未达成 {remaining.length}</span>
          <span>未游玩 {unplayed.length}</span>
        </div>
      </div>
    </div>}
    <div className="title-filters" role="group" aria-label="称号筛选">
      <div className="title-plates" role="group" aria-label="称号档位">
        {TITLE_PLATES.map(value => <button key={value} type="button" aria-pressed={plate === value}
          style={plate === value ? plateStyle : undefined}
          onClick={() => setPlate(value)}>{value}</button>)}
      </div>
      <select className="constant-table-filter-select" aria-label="称号难度" value={difficulty} style={difficultyStyle}
        onChange={event => setDifficulty(event.target.value as TitleDifficulty)}>
        {TITLE_DIFFICULTIES.map(value => <option key={value} value={value} style={{ color: CONSTANT_TABLE_DIFFICULTY_COLORS[value] }}>
          {value} {difficultyLabels[value]}
        </option>)}
      </select>
    </div>
    <div className="constant-table-results" data-difficulty={difficulty} aria-label="称号进度" style={difficultyStyle}>
      <button type="button" className="title-group-toggle" onClick={() => setGroupByLevel(value => !value)}>
        {groupByLevel ? "改为按进度分组" : "改为按等级分组"}
      </button>
      {!selectedGroup ? <p className="constant-table-empty">当前筛选下没有谱面。</p>
        : groupByLevel ? levelGroups.map(group => <div key={group.level ?? "unknown"} className="constant-table-group" data-level={group.level ?? "unknown"}>
          <h3><strong>{group.level ?? "等级未知"}</strong><span>{group.entries.length} 张</span></h3>
          {renderCharts(group.entries, group.level ?? "等级未知")}
        </div>)
        : progressGroups.filter(group => group.entries.length).map(({ id, name, entries }) =>
          <div className="title-progress-group" key={id} data-group={id}>
            <h3>{name}{id !== "remaining" && ` ${entries.length}`}</h3>
            {renderCharts(entries, name)}
          </div>)}
    </div>
  </WorkspaceSection>;
}
