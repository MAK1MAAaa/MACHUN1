import { useContext, useImperativeHandle, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { chartKey } from "../core/b30";
import { CATALOG_GAME_VERSION, catalog } from "../core/catalog";
import { CONSTANT_TABLE_DIFFICULTY_COLORS } from "../core/constantTable";
import { coverImageUrl } from "../core/coverUrls";
import { formatScore } from "../core/rating";
import { getRecordsFilterOptions } from "../core/recordsView";
import type { WorkspaceRegion } from "../core/regions";
import { formatVersionTitleName, getOfficialTitlePreview } from "../core/titlePreviews";
import {
  buildTitleProgress, groupTitleChartsByDistance, groupTitleChartsByLevel, titleScoreGap, TITLE_DIFFICULTIES, TITLE_PLATES,
  type TitleChartProgress, type TitleDifficulty, type TitlePlate,
} from "../core/titleProgress";
import type { CatalogChart, SingleRating } from "../types";
import type { RegionViewProps } from "./RegionSwitcher";
import { WorkspaceSection } from "./WorkspaceSection";
import { CoverRevisionContext } from "./coverRevision";
import "./ConstantTableSection.css";
import "./TitleSection.css";

const difficultyLabels: Record<TitleDifficulty, string> = { MAS: "紫谱", EXP: "红谱", ADV: "黄谱", BAS: "绿谱" };

const PLATE_REQUIREMENTS: Record<TitlePlate, string> = { SPIRIT: "达到 S", TRIBUTE: "达到 SSS", LEGEND: "达成 ALL JUSTICE" };
const ACHIEVED_PREVIEW = 24;

function TitleCard({ entry: { chart, achieved }, caption, onOpenSong }: {
  entry: TitleChartProgress;
  caption?: ReactNode;
  onOpenSong: (chart: CatalogChart) => void;
}) {
  const coverUrl = coverImageUrl(chart.coverUrl, useContext(CoverRevisionContext));
  const status = achieved ? "已达成" : "未达成";
  return <li className="constant-table-card" data-chart-key={chartKey(chart)} data-achieved={achieved}
    style={{ "--constant-difficulty-color": CONSTANT_TABLE_DIFFICULTY_COLORS[chart.difficulty] } as CSSProperties}>
    <button type="button" className="constant-table-cover" aria-label={`查看歌曲详情：${chart.title}，${chart.difficulty}，${status}`}
      title={`${chart.title} · ${chart.difficulty} · ${status}`} aria-haspopup="dialog" onClick={() => onOpenSong(chart)}>
      <span className="constant-table-cover-placeholder" aria-hidden="true">NO COVER</span>
      {coverUrl && <img key={coverUrl} src={coverUrl} alt="" crossOrigin="anonymous" loading="lazy" onError={event => { event.currentTarget.style.opacity = "0"; }} />}
      {achieved && <span className="title-cover-achieved" aria-hidden="true" />}
    </button>
    {caption && <span className="title-card-caption">{caption}</span>}
  </li>;
}

export function TitleSection({ region, scores, onOpenSong, initialView, viewRef }: RegionViewProps<"titles"> & {
  region: WorkspaceRegion;
  scores: Record<string, SingleRating>;
  onOpenSong: (chart: CatalogChart) => void;
}) {
  const [order, setOrder] = useState<"distance" | "level">("distance");
  const [showAchieved, setShowAchieved] = useState(false);
  const currentVersion = CATALOG_GAME_VERSION;
  const versions = useMemo(() => getRecordsFilterOptions(catalog.filter(chart => chart.difficulty !== "ULT")).versions, [catalog]);
  const defaultVersion = region === "jp" ? versions.filter(version => version !== currentVersion).at(-1) ?? currentVersion : currentVersion;
  const [selectedVersion, setSelectedVersion] = useState(initialView && versions.includes(initialView.version) ? initialView.version : defaultVersion);
  const [difficulty, setDifficulty] = useState<TitleDifficulty>(initialView && TITLE_DIFFICULTIES.includes(initialView.difficulty) ? initialView.difficulty : "MAS");
  const [plate, setPlate] = useState<TitlePlate>(initialView && TITLE_PLATES.includes(initialView.plate) ? initialView.plate : "SPIRIT");
  const [failedPreview, setFailedPreview] = useState<string>();
  const version = versions.includes(selectedVersion) ? selectedVersion : versions[0] ?? "";
  useImperativeHandle(viewRef, () => ({ panel: "titles" as const, version, difficulty, plate }), [version, difficulty, plate]);
  const { groups, earned } = useMemo(() => buildTitleProgress(catalog, scores, version, plate), [catalog, scores, version, plate]);
  const selectedGroup = groups.find(group => group.difficulty === difficulty);
  const distance = useMemo(() => selectedGroup && groupTitleChartsByDistance(selectedGroup.entries, scores), [selectedGroup, scores]);
  const levelGroups = useMemo(() => selectedGroup ? groupTitleChartsByLevel(selectedGroup.entries) : [], [selectedGroup]);
  const progressPreview = region === "jp" && version === currentVersion;
  const preview = progressPreview ? undefined : getOfficialTitlePreview(version, plate);
  const useTierBadge = progressPreview || version === "X-VERSE" || version === "X-VERSE-X" || version === "MATE";
  const titleName = preview?.name ?? (region === "jp" || useTierBadge
    ? formatVersionTitleName(version, plate) : `${plate} OF ${version}`);

  return <WorkspaceSection id="titles-title" title="称号" className="constant-table-section title-section"
    headingAction={<select className="constant-table-filter-select" aria-label="称号版本" value={version} disabled={!versions.length}
      onChange={event => setSelectedVersion(event.target.value)}>
      {versions.map(value => <option key={value} value={value}>{value}</option>)}
    </select>}>
    {version && <div className="title-plate" data-earned={earned}>
      <div className="title-plate-face" role="status">
        {preview && failedPreview !== preview.url
          ? <img className="title-plate-preview" key={preview.url} src={preview.url} alt={preview.name}
            width={304} height={37} decoding="async"
            onError={() => setFailedPreview(preview.url)} />
          : <strong className="title-plate-name" data-plate={useTierBadge ? plate : undefined}>{titleName}</strong>}
        <span className="title-plate-state">{progressPreview ? "完成条件" : "称号"}{earned ? "已达成" : "未达成"}</span>
      </div>
      {selectedGroup && distance && <div className="title-plate-progress">
        <p><span>全部 {difficulty} {PLATE_REQUIREMENTS[plate]}</span>
          <span className="title-difficulty-progress" title="已达成 / 谱面总数"><b>{selectedGroup.achieved}</b>/{selectedGroup.entries.length}</span></p>
        <div className="title-progress-track" aria-hidden="true">
          <i style={{ flexGrow: distance.achieved.length }} /><i style={{ flexGrow: distance.near.length }} /><i style={{ flexGrow: distance.unplayed.length }} />
        </div>
        <p className="title-progress-legend">
          <span>已达成 {distance.achieved.length}</span><span>已游玩未达成 {distance.near.length}</span><span>未游玩 {distance.unplayed.length}</span>
        </p>
      </div>}
    </div>}
    <div className="constant-table-filters" role="group" aria-label="称号筛选">
      <div className="title-plates" role="group" aria-label="称号档位">
        {TITLE_PLATES.map(value => <button key={value} type="button" className="constant-table-chip" aria-pressed={plate === value}
          onClick={() => setPlate(value)}>{value}</button>)}
      </div>
      <select aria-label="称号难度" value={difficulty}
        onChange={event => setDifficulty(event.target.value as TitleDifficulty)}>
        {TITLE_DIFFICULTIES.map(value => <option key={value} value={value}>{value} {difficultyLabels[value]}</option>)}
      </select>
    </div>
    <div className="constant-table-results" data-difficulty={selectedGroup?.difficulty} aria-label="称号进度">
      {selectedGroup && distance
        ? <>
          <button type="button" className="title-order" onClick={() => setOrder(order === "distance" ? "level" : "distance")}>
            {order === "distance" ? "改为按等级分组" : "改为按分差排序"}
          </button>
          {order === "level"
            ? levelGroups.map(group => <div key={group.level ?? "unknown"} className="constant-table-group" data-level={group.level ?? "unknown"}>
              <h3><strong>{group.level ?? "等级未知"}</strong><span>共 {group.entries.length} 张</span></h3>
              <ol className="constant-table-grid" aria-label={`${difficulty} ${group.level ?? "等级未知"} 称号谱面`}>
                {group.entries.map(entry => <TitleCard key={chartKey(entry.chart)} entry={entry} onOpenSong={onOpenSong} />)}
              </ol>
            </div>)
            : <>
              {distance.near.length > 0 && <div className="constant-table-group" data-stage="near">
                <h3><span>离达成最近</span></h3>
                <ol className="constant-table-grid" aria-label="离达成最近的谱面">
                  {distance.near.map(entry => {
                    const gap = titleScoreGap(entry.record, plate);
                    return <TitleCard key={chartKey(entry.chart)} entry={entry} onOpenSong={onOpenSong}
                      caption={gap === null ? <><span>分数</span><b>{formatScore(entry.record.score)}</b></> : <><span>差</span><b>{formatScore(gap)}</b></>} />;
                  })}
                </ol>
              </div>}
              {distance.unplayed.length > 0 && <div className="constant-table-group" data-stage="unplayed">
                <h3><span>未游玩 {distance.unplayed.length}</span></h3>
                <ol className="constant-table-grid" aria-label="未游玩的谱面">
                  {distance.unplayed.map(entry => <TitleCard key={chartKey(entry.chart)} entry={entry} onOpenSong={onOpenSong}
                    caption={<span>定数 {entry.chart.constant?.toFixed(1) ?? "待定"}</span>} />)}
                </ol>
              </div>}
              {distance.achieved.length > 0 && <div className="constant-table-group" data-stage="achieved">
                <h3><span className="title-achieved-heading">已达成 {distance.achieved.length}</span>
                  {distance.achieved.length > ACHIEVED_PREVIEW && <button type="button" className="title-order" aria-expanded={showAchieved}
                    onClick={() => setShowAchieved(!showAchieved)}>{showAchieved ? "收起" : "展开"}</button>}</h3>
                <ol className="constant-table-grid" aria-label="已达成的谱面">
                  {distance.achieved.slice(0, showAchieved ? undefined : ACHIEVED_PREVIEW).map(entry =>
                    <TitleCard key={chartKey(entry.chart)} entry={entry} onOpenSong={onOpenSong} />)}
                </ol>
              </div>}
            </>}
        </>
        : <p className="constant-table-empty">当前筛选下没有谱面。</p>}
    </div>
  </WorkspaceSection>;
}
