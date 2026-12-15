import { useContext, useImperativeHandle, useMemo, useState, type CSSProperties } from "react";
import { chartKey } from "../core/b30";
import { CATALOG_GAME_VERSION, catalog } from "../core/catalog";
import { CONSTANT_TABLE_DIFFICULTY_COLORS } from "../core/constantTable";
import { coverImageUrl } from "../core/coverUrls";
import { getRecordsFilterOptions } from "../core/recordsView";
import type { WorkspaceRegion } from "../core/regions";
import { formatVersionTitleName, getOfficialTitlePreview } from "../core/titlePreviews";
import {
  buildTitleProgress, groupTitleChartsByLevel, TITLE_DIFFICULTIES, TITLE_PLATES,
  type TitleDifficulty, type TitlePlate,
} from "../core/titleProgress";
import type { CatalogChart, SingleRating } from "../types";
import type { RegionViewProps } from "./RegionSwitcher";
import { WorkspaceSection } from "./WorkspaceSection";
import { CoverRevisionContext } from "./coverRevision";
import "./ConstantTableSection.css";
import "./TitleSection.css";

const difficultyLabels: Record<TitleDifficulty, string> = { MAS: "紫谱", EXP: "红谱", ADV: "黄谱", BAS: "绿谱" };

export function TitleSection({ region, scores, onOpenSong, initialView, viewRef }: RegionViewProps<"titles"> & {
  region: WorkspaceRegion;
  scores: Record<string, SingleRating>;
  onOpenSong: (chart: CatalogChart) => void;
}) {
  const coverRevision = useContext(CoverRevisionContext);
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
  const progress = selectedGroup?.entries.length ? selectedGroup.achieved / selectedGroup.entries.length : 0;
  const levelGroups = useMemo(() => selectedGroup ? groupTitleChartsByLevel(selectedGroup.entries) : [], [selectedGroup]);
  const progressPreview = region === "jp" && version === currentVersion;
  const preview = progressPreview ? undefined : getOfficialTitlePreview(version, plate);
  const useTierBadge = progressPreview || version === "X-VERSE" || version === "X-VERSE-X" || version === "MATE";
  const titleName = preview?.name ?? (region === "jp" || useTierBadge
    ? formatVersionTitleName(version, plate) : `${plate} OF ${version}`);

  return <WorkspaceSection id="titles-title" title="称号" className="constant-table-section title-section"
    headingAction={<>
      <select className="constant-table-filter-select" aria-label="称号难度" value={difficulty}
        onChange={event => setDifficulty(event.target.value as TitleDifficulty)}>
        {TITLE_DIFFICULTIES.map(value => <option key={value} value={value}>{value} {difficultyLabels[value]}</option>)}
      </select>
      {selectedGroup && <span className="title-difficulty-progress" title="已达成 / 谱面总数">
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" strokeWidth="3">
          <circle cx="12" cy="12" r="9" stroke="var(--line)" />
          <circle cx="12" cy="12" r="9" stroke="currentColor" pathLength="100" strokeDasharray="100"
            strokeDashoffset={100 * (1 - progress)} transform="rotate(-90 12 12)" />
        </svg>
        {selectedGroup.achieved}/{selectedGroup.entries.length}
      </span>}
    </>}>
    <div className="constant-table-filters" role="group" aria-label="称号筛选">
      <select aria-label="称号档位" value={plate}
        onChange={event => setPlate(event.target.value as TitlePlate)}>
        {TITLE_PLATES.map(value => <option key={value} value={value}>{value}</option>)}
      </select>
      <select aria-label="称号版本" value={version} disabled={!versions.length}
        onChange={event => setSelectedVersion(event.target.value)}>
        {versions.map(value => <option key={value} value={value}>{value}</option>)}
      </select>
    </div>
    <div className="constant-table-results" data-difficulty={selectedGroup?.difficulty} aria-label="称号进度">
      {version && <div className="title-plate" data-earned={earned} role="status">
        {preview && failedPreview !== preview.url
          ? <img className="title-plate-preview" key={preview.url} src={preview.url} alt={preview.name}
            width={304} height={37} decoding="async"
            onError={() => setFailedPreview(preview.url)} />
          : <strong className="title-plate-name" data-plate={useTierBadge ? plate : undefined}>{titleName}</strong>}
        <span className="title-plate-state">{progressPreview ? "完成条件" : "称号"}{earned ? "已达成" : "未达成"}</span>
      </div>}
      {selectedGroup
        ? levelGroups.map(group => <div key={group.level ?? "unknown"} className="constant-table-group" data-level={group.level ?? "unknown"}>
          <h3><strong>{group.level ?? "等级未知"}</strong><span>{group.entries.length} 张</span></h3>
          <ol className="constant-table-grid" aria-label={`${difficulty} ${group.level ?? "等级未知"} 称号谱面`}>
            {group.entries.map(({ chart, achieved }) => {
              const coverUrl = coverImageUrl(chart.coverUrl, coverRevision);
              const status = achieved ? "已达成" : "未达成";
              return <li key={chartKey(chart)} className="constant-table-card" data-chart-key={chartKey(chart)} data-achieved={achieved}
                style={{ "--constant-difficulty-color": CONSTANT_TABLE_DIFFICULTY_COLORS[chart.difficulty] } as CSSProperties}>
                <button type="button" className="constant-table-cover" aria-label={`查看歌曲详情：${chart.title}，${chart.difficulty}，${status}`}
                  title={`${chart.title} · ${chart.difficulty} · ${status}`} aria-haspopup="dialog" onClick={() => onOpenSong(chart)}>
                  <span className="constant-table-cover-placeholder" aria-hidden="true">NO COVER</span>
                  {coverUrl && <img key={coverUrl} src={coverUrl} alt="" crossOrigin="anonymous" loading="lazy" onError={event => { event.currentTarget.style.opacity = "0"; }} />}
                  {achieved && <span className="title-cover-achieved" aria-hidden="true" />}
                </button>
              </li>;
            })}
          </ol>
        </div>)
        : <p className="constant-table-empty">当前筛选下没有谱面。</p>}
    </div>
  </WorkspaceSection>;
}
