import { memo, useContext, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { catalog } from "../core/catalog";
import { chartKey } from "../core/b30";
import {
  buildConstantTableGroups,
  constantTableAppearance,
  constantTableStats,
  CONSTANT_TABLE_DIFFICULTY_COLORS,
  CONSTANT_TABLE_DIFFICULTY_ORDER,
  CONSTANT_TABLE_LAMP_LABELS,
  DEFAULT_CONSTANT_TABLE_FILTERS,
  resolveConstantTableSelection,
  type ConstantTableEntry,
  type ConstantTableFilters,
  type ConstantTableGroup,
} from "../core/constantTable";
import { generateConstantTablePng } from "../core/constantTableExport";
import { coverImageUrl } from "../core/coverUrls";
import { createDownloadResource, type DownloadResource } from "../core/fileDelivery";
import { getAvailableChartConstants, getAvailableChartLevels, getRecordsFilterOptions, resolveChartLevelSelection } from "../core/recordsView";
import { formatScore, scoreGrade } from "../core/rating";
import { cssBackground, GRADE_COLORS, LAMP_COLORS, type ScoreColors } from "../core/scoreColors";
import { restoreConstantFilters } from "../core/regionView";
import type { RegionViewProps } from "./RegionSwitcher";
import type { CatalogChart, Difficulty, SingleRating } from "../types";
import { ImageExportDialog } from "./ImageExportDialog";
import { WorkspaceSection } from "./WorkspaceSection";
import { CoverRevisionContext } from "./coverRevision";
import "./ConstantTableSection.css";

const difficultyLabels: Record<Difficulty, string> = { ULT: "黑谱", MAS: "紫谱", EXP: "红谱", ADV: "黄谱", BAS: "绿谱" };

const gradePalette = {
  unplayed: GRADE_COLORS.unplayed, below_s: GRADE_COLORS.below_s,
  S: GRADE_COLORS.s, "S+": GRADE_COLORS.s, SS: GRADE_COLORS.ss, "SS+": GRADE_COLORS.ss_plus,
  SSS: GRADE_COLORS.sss, "SSS+": GRADE_COLORS.sss_plus,
};

type StatKind = "grade" | "lamp";
interface StatPopup {
  group: ConstantTableGroup;
  kind: StatKind;
  pinned: boolean;
}

function statItems(counts: Record<string, number>, palette: Record<string, ScoreColors>) {
  return Object.entries(counts).map(([key, count]) => {
    const { background, color, border } = palette[key];
    return {
      key, count, label: key === "unplayed" ? "未打" : key === "below_s" ? "<S" : key.toUpperCase(),
      style: { background: cssBackground(background), color, borderColor: border },
    };
  });
}

function ConstantTableStats({ group, popup, onChange }: {
  group: ConstantTableGroup;
  popup: StatPopup | null;
  onChange: (popup: StatPopup | null) => void;
}) {
  const stats = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const active = popup?.group === group ? popup.kind : null;
  const strips = useMemo(() => {
    const { grades, lamps } = constantTableStats(group.entries);
    return [
      { kind: "grade", title: "分数达成", items: statItems(grades, gradePalette) },
      { kind: "lamp", title: "完成情况", items: statItems(lamps, LAMP_COLORS) },
    ] as const;
  }, [group.entries]);

  useLayoutEffect(() => {
    if (!active) return;
    const anchor = stats.current!;
    const panel = detail.current!;
    function position() {
      const bounds = anchor.getBoundingClientRect();
      // The mobile navigation reserves the bottom of the viewport.
      const clearance = parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 0;
      const below = window.innerHeight - clearance - bounds.bottom;
      const side = below < panel.offsetHeight + 12 && below < bounds.top ? "above" : "below";
      if (anchor.dataset.side !== side) anchor.dataset.side = side;
    }
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !anchor.contains(event.target)) onChange(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") onChange(null);
    }
    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, { passive: true });
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position);
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", escape);
    };
  }, [active, onChange]);

  return <div className="constant-table-stats" role="group" aria-label={`${group.constant} 定数统计`} ref={stats}
    onPointerLeave={() => { if (active && !popup?.pinned) onChange(null); }}
    onBlur={event => {
      if (active && event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) onChange(null);
    }}>
    {strips.map(({ kind, title, items }) => {
      const expanded = active === kind;
      const pinned = expanded && popup?.pinned === true;
      return <div className="constant-stat" key={kind} data-stat={kind}>
        <button type="button" className="constant-stat-heading" aria-expanded={expanded} aria-pressed={pinned}
          aria-controls={expanded ? panelId : undefined} aria-describedby={expanded ? panelId : undefined}
          onPointerEnter={event => {
            if (event.pointerType === "mouse" && !popup?.pinned) onChange({ group, kind, pinned: false });
          }}
          onClick={() => onChange(pinned ? null : { group, kind, pinned: true })}>
          {title}
          <span className="constant-stat-bar" aria-hidden="true">
            {items.map(({ key, count, style }) => count > 0 &&
              <span key={key} data-band={key} style={{ ...style, flexGrow: count }} />)}
          </span>
        </button>
        {expanded && <div className="constant-stat-counts" ref={detail} id={panelId} role="tooltip">
          {items.map(({ key, count, label, style }) => <span key={key} data-band={key}>
            <span className="constant-stat-label" style={style}>{label}</span>
            <strong>{count}</strong>
          </span>)}
        </div>}
      </div>;
    })}
  </div>;
}

export function ConstantTableCard({ entry, showScores, onOpenSong }: {
  entry: ConstantTableEntry;
  showScores: boolean;
  onOpenSong: (chart: CatalogChart) => void;
}) {
  const { chart, record, releaseDate } = entry;
  const coverUrl = coverImageUrl(chart.coverUrl, useContext(CoverRevisionContext));
  const { tier, lamp, gradeColors, lampColors, continuous, sparkles } = constantTableAppearance(record);
  const title = `${chart.title} · ${chart.difficulty} ${chart.constant.toFixed(1)} · ${releaseDate ?? "上线日期未知"}`;
  return <li className={`constant-table-card difficulty-${chart.difficulty.toLowerCase()} lamp-${lamp} score-tier-${tier}${showScores ? " with-score" : ""}`}
    style={{ "--constant-difficulty-color": CONSTANT_TABLE_DIFFICULTY_COLORS[chart.difficulty] } as CSSProperties}
    title={title} aria-label={showScores ? `${title}，${record ? `${formatScore(record.score)}，${scoreGrade(record.score)}，${CONSTANT_TABLE_LAMP_LABELS[lamp]}` : "未游玩"}` : title}
    data-chart-key={chartKey(chart)} data-difficulty={chart.difficulty} data-release-date={releaseDate ?? ""}>
    <button type="button" className="constant-table-cover" aria-label={`查看歌曲详情：${chart.title}`}
      aria-haspopup="dialog" onClick={() => onOpenSong(chart)}>
      <span className="constant-table-cover-placeholder" aria-hidden="true">NO COVER</span>
      {coverUrl && <img key={coverUrl} src={coverUrl} alt="" crossOrigin="anonymous" loading="lazy" onError={(event) => { event.currentTarget.style.opacity = "0"; }} />}
    </button>
    {showScores && <span className="constant-table-score-panel" data-sparkles={sparkles}
      style={{ background: continuous ? cssBackground(gradeColors.background) : undefined }}>
      <span className="constant-table-score-tier"
        style={{ color: gradeColors.color, background: continuous ? undefined : cssBackground(gradeColors.background) }}>
        <strong className="constant-table-score">{record ? formatScore(record.score) : "—"}</strong>
        <span className="constant-table-grade">{record ? scoreGrade(record.score) : "—"}</span>
      </span>
      <span className="constant-table-lamp-tier"
        style={{ color: lampColors.color, background: continuous ? undefined : cssBackground(lampColors.background) }}>
        <span className="constant-table-lamp">{CONSTANT_TABLE_LAMP_LABELS[lamp]}</span>
      </span>
    </span>}
  </li>;
}

// Moving between statistics should not re-render the chart covers.
const ConstantTableGrid = memo(function ConstantTableGrid({ group, showScores, onOpenSong }: {
  group: ConstantTableGroup;
  showScores: boolean;
  onOpenSong: (chart: CatalogChart) => void;
}) {
  return <ol className="constant-table-grid" aria-label={`${group.constant} 定数谱面`}>
    {group.entries.map(entry => <ConstantTableCard key={chartKey(entry.chart)} entry={entry} showScores={showScores} onOpenSong={onOpenSong} />)}
  </ol>;
});

export function ConstantTableSection({ scores, onOpenSong, active = true, initialView, viewRef }: RegionViewProps<"constants"> & {
  scores: Record<string, SingleRating>;
  onOpenSong: (chart: CatalogChart) => void;
  active?: boolean;
}) {
  const coverRevision = useContext(CoverRevisionContext);
  const confirmedCharts = useMemo(() => catalog.filter(chart => chart.constant !== null), [catalog]);
  const [filters, setFilters] = useState<ConstantTableFilters>(() => initialView
    ? restoreConstantFilters(confirmedCharts, initialView.filters) : DEFAULT_CONSTANT_TABLE_FILTERS);
  const [showScores, setShowScores] = useState(initialView?.showScores === true);
  const [statPopup, setStatPopup] = useState<StatPopup | null>(null);
  useImperativeHandle(viewRef, () => ({ panel: "constants" as const, filters, showScores }), [filters, showScores]);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [imageExport, setImageExport] = useState<{ file: DownloadResource; missingCovers: number; previewAlt: string } | null>(null);
  const imageExportRef = useRef<DownloadResource | null>(null);
  const generation = useRef({ version: 0, running: false });
  const options = useMemo(() => getRecordsFilterOptions(confirmedCharts), [confirmedCharts]);
  const levelOptions = useMemo(() => getAvailableChartLevels(confirmedCharts, filters.difficulty), [confirmedCharts, filters.difficulty]);
  const constantOptions = useMemo(() => getAvailableChartConstants(catalog, filters),
    [catalog, filters.difficulty, filters.level, filters.genre, filters.version]);
  const groups = useMemo(() => buildConstantTableGroups(catalog, scores, filters), [catalog, scores, filters]);

  useEffect(() => { setStatPopup(null); }, [active, groups]);

  useEffect(() => () => {
    generation.current.version++;
    generation.current.running = false;
    imageExportRef.current?.dispose();
    imageExportRef.current = null;
  }, []);

  useEffect(() => {
    setFilters(current => {
      const constants = resolveConstantTableSelection(catalog, current);
      return JSON.stringify(constants) === JSON.stringify(current.constants) ? current : { ...current, constants };
    });
  }, [constantOptions]);

  function changeFilter<Key extends Exclude<keyof ConstantTableFilters, "constants" | "selectionMode">>(key: Key, value: ConstantTableFilters[Key]) {
    setFilters(current => {
      const next = { ...current, [key]: value };
      next.level = resolveChartLevelSelection(confirmedCharts, next.difficulty, next.level);
      if (!next.level && next.selectionMode === "all") return { ...next, constants: [], selectionMode: "single" };
      next.constants = resolveConstantTableSelection(catalog, next);
      return next;
    });
    setExportError(null);
  }

  function changeConstant(value: string) {
    setFilters(current => {
      const next: ConstantTableFilters = {
        ...current,
        constants: value && value !== "all" ? [value] : [],
        selectionMode: value === "all" && current.level ? "all" : "single",
      };
      next.constants = resolveConstantTableSelection(catalog, next);
      return next;
    });
    setExportError(null);
  }

  function closeImageExport() {
    imageExportRef.current?.dispose();
    imageExportRef.current = null; setImageExport(null);
  }

  async function exportImage() {
    if (generation.current.running || groups.length === 0) return;
    generation.current.running = true;
    const version = ++generation.current.version;
    setExporting(true); setExportError(null);
    try {
      const result = await generateConstantTablePng(groups, { showScores, filters, coverRevision });
      if (version !== generation.current.version) return;
      const file = createDownloadResource(result.blob, result.filename);
      imageExportRef.current?.dispose(); imageExportRef.current = file;
      setImageExport({ file, missingCovers: result.missingCovers, previewAlt: showScores
        ? "定数表，按定数与难度分组，显示封面、分数、评级及 CLEAR、FULL COMBO、ALL JUSTICE、AJC 状态"
        : "定数表，按定数与难度分组显示带难度色框的歌曲封面" });
    } catch (error) {
      if (version === generation.current.version) setExportError(error instanceof Error ? error.message : "定数表图片生成失败，请重试。");
    } finally {
      if (version === generation.current.version) { generation.current.running = false; setExporting(false); }
    }
  }

  return <><WorkspaceSection id="constant-table-title" title="定数表" className="constant-table-section"
    headingAction={<button type="button" className="constant-table-export" onClick={() => { void exportImage(); }}
      disabled={exporting || groups.length === 0}>
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M10 2v10m-4-4 4 4 4-4M3 12v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />
      </svg>
      {exporting ? "正在生成图片" : "导出图片"}
    </button>}>
    <div className="constant-table-filters" aria-label="定数表筛选">
      <select aria-label="定数表难度" value={filters.difficulty} disabled={exporting}
        onChange={event => changeFilter("difficulty", event.target.value as Difficulty | "")}>
        <option value="">全部难度</option>
        {CONSTANT_TABLE_DIFFICULTY_ORDER.map(difficulty => <option key={difficulty} value={difficulty}>{difficulty} {difficultyLabels[difficulty]}</option>)}
      </select>
      <select aria-label="定数表等级" value={filters.level} disabled={exporting} onChange={event => changeFilter("level", event.target.value)}>
        <option value="">全部等级</option>{levelOptions.map(level => <option key={level} value={level}>{level}</option>)}
      </select>
      <select aria-label="定数表定数" value={filters.selectionMode === "all" ? "all" : filters.constants[0] ?? ""} disabled={exporting}
        onChange={event => changeConstant(event.target.value)}>
        <option value="">选择定数</option><option value="all" disabled={!filters.level || constantOptions.length === 0}>全部定数</option>
        {constantOptions.map(constant => <option key={constant} value={constant}>{constant}</option>)}
      </select>
      <select aria-label="定数表分类" value={filters.genre} disabled={exporting} onChange={event => changeFilter("genre", event.target.value)}>
        <option value="">全部分类</option>{options.genres.map(genre => <option key={genre} value={genre}>{genre}</option>)}
      </select>
      <select aria-label="定数表版本" value={filters.version} disabled={exporting} onChange={event => changeFilter("version", event.target.value)}>
        <option value="">全部版本</option>{options.versions.map(version => <option key={version} value={version}>{version}</option>)}
      </select>
      <button type="button" className="constant-table-show-scores" aria-pressed={showScores}
        disabled={exporting} onClick={() => setShowScores(value => !value)}>显示成绩</button>
    </div>
    {exportError && <p className="constant-table-error" role="alert">{exportError}</p>}
    {groups.length > 0 && <div className={`constant-table-results${showScores ? " show-scores" : ""}`} aria-label="定数表结果" aria-busy={exporting}>
      {groups.map(group => <div key={group.constant} className="constant-table-group" data-constant={group.constant}>
        <h3><strong>{group.constant}</strong><span>{group.entries.length} 张</span></h3>
        {group.entries.length > 0 ? <>
          <ConstantTableStats group={group} popup={statPopup} onChange={setStatPopup} />
          <ConstantTableGrid group={group} showScores={showScores} onOpenSong={onOpenSong} />
        </> : <p className="constant-table-empty">此定数下没有符合筛选条件的谱面。</p>}
      </div>)}
    </div>}
  </WorkspaceSection>
    {active && imageExport && <ImageExportDialog file={imageExport.file} label="定数表" missingCovers={imageExport.missingCovers} previewAlt={imageExport.previewAlt} onClose={closeImageExport} />}
  </>;
}
