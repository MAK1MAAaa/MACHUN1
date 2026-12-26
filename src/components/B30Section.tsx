import { useContext, useEffect, useRef, useState, type CSSProperties } from "react";
import { B30_SIZE, chartKey, type RatingGain } from "../core/b30";
import type { B30ExportSlot, B30ExportV3 } from "../core/b30Export";
import { coverImageUrl } from "../core/coverUrls";
import { formatScore, ratingTier, scoreGrade } from "../core/rating";
import { cssBackground, RATING_GRADIENTS } from "../core/scoreColors";
import { COMBO_LABELS } from "../core/scoreAchievements";
import { CONSTANT_TABLE_DIFFICULTY_COLORS } from "../core/constantTable";
import { CoverRevisionContext } from "./coverRevision";
import "./B30Section.css";

export type B30ImageMode = "b30" | "candidates" | "aj" | "b50";

const EXPORT_ACTIONS = [
  { mode: "b30", label: "导出 B30 图片" },
  { mode: "candidates", label: "导出 B30 + 候选20 图片" },
  { mode: "aj", label: "导出 AJ B30 图片", title: "统计定数 13.0+ 的 AJ / AJC 谱面，按单曲 Rating 取前 30" },
  { mode: "b50", label: "导出 B50 图片", title: "国服当前版本曲目取 NEW 20，旧版本曲目取 OLD 30，平均 Rating 固定除以 50" },
] as const;

const DISTRIBUTION_DIFFICULTIES = ["MAS", "EXP", "ULT"] as const;

function RatingDistribution({ slots, average }: { slots: readonly B30ExportSlot[]; average: number }) {
  const floor = slots[slots.length - 1].rating;
  const top = slots[0].rating;
  const range = Math.max(top - floor, 0.3);
  const y = (rating: number) => `${5 + 90 * (1 - (rating - top + range) / range)}%`;
  // An unfilled BEST 30 averages in empty slots, which puts its line far below the played charts.
  const showAverage = average >= floor;
  return <div className="b30-distribution" role="img"
    aria-label={`Rating 分布，最高 ${top.toFixed(4)}，最低 ${floor.toFixed(4)}`}>
    <svg aria-hidden="true">
      <line className="b30-floor-line" x1="0" x2="100%" y1={y(floor)} y2={y(floor)} />
      {showAverage && <line className="b30-average-line" x1="0" x2="100%" y1={y(average)} y2={y(average)} />}
      {slots.map((slot, index) => <circle key={chartKey(slot)} r="3" cx={`${2 + 96 * index / (B30_SIZE - 1)}%`} cy={y(slot.rating)}
        fill={CONSTANT_TABLE_DIFFICULTY_COLORS[slot.difficulty]} />)}
    </svg>
    {showAverage && <span className="b30-average-label" style={{ top: y(average) }}>平均</span>}
    <span style={{ top: y(floor) }}>底分</span>
  </div>;
}

interface B30SectionProps {
  id: string;
  active: boolean;
  data: Pick<B30ExportV3, "b30" | "summary">;
  gains: readonly (RatingGain & { coverUrl: string })[];
  exporting: boolean;
  exportDisabled: boolean;
  onExport: (mode: B30ImageMode) => void;
  onOpenSong: (chart: { id: string; difficulty: B30ExportSlot["difficulty"] }) => void;
}

export function B30Section({ id, active, data, gains, exporting, exportDisabled, onExport, onOpenSong }: B30SectionProps) {
  const coverRevision = useContext(CoverRevisionContext);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportControl = useRef<HTMLDivElement>(null);
  const exportToggle = useRef<HTMLButtonElement>(null);
  const average = data.summary.average.toFixed(4);
  const tier = ratingTier(Number(average));
  const background = tier === "rainbow" || tier === "kiwami" ? cssBackground(RATING_GRADIENTS[tier]).replace("110deg", "90deg") : undefined;

  useEffect(() => {
    if (!exportMenuOpen) return;
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !exportControl.current?.contains(event.target)) setExportMenuOpen(false);
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [exportMenuOpen]);

  function closeExportMenu() {
    setExportMenuOpen(false);
    if (exportMenuOpen) exportToggle.current?.focus({ preventScroll: true });
  }

  const slots = data.b30.filter(slot => slot !== null);
  const last = data.b30[B30_SIZE - 1];

  return <section id={id} className="b30-section" aria-labelledby="b30-title" hidden={!active}>
    <div className="b30-heading">
      <h2 id="b30-title">BEST 30</h2>
      <div className="b30-rating" data-tier={tier} style={{ "--tier-fill": background } as CSSProperties}>
        <span>平均 Rating</span><strong>{average}</strong>
      </div>
    </div>
    {slots.length > 1 && <div className="b30-spread">
      <h3>分布 <span className="b30-counts">{DISTRIBUTION_DIFFICULTIES.map(difficulty => {
        const count = slots.filter(slot => slot.difficulty === difficulty).length;
        return count > 0 && <span key={difficulty}><b style={{ color: CONSTANT_TABLE_DIFFICULTY_COLORS[difficulty] }}>{difficulty}</b> {count}</span>;
      })}</span></h3>
      <RatingDistribution slots={slots} average={data.summary.average} />
    </div>}
    <p className="b30-floor">{last ? <>第 30 位 <b>{last.rating.toFixed(4)}</b></> : <>已填 <b>{slots.length}</b> / {B30_SIZE}</>}</p>
    {gains.length > 0 && <div className="b30-gains">
      <h3>提分空间最大 <small>达标后平均 Rating</small></h3>
      <ul>{gains.map(({ record, target, gap, gain, coverUrl }) => {
        const cover = coverImageUrl(coverUrl, coverRevision);
        return <li key={chartKey(record)}>
          <button type="button" aria-haspopup="dialog" onClick={() => onOpenSong(record)}>
            <span className="cover-image" aria-hidden="true">{cover && <img src={cover} alt="" loading="lazy" decoding="async" crossOrigin="anonymous"
              onError={event => { event.currentTarget.style.opacity = "0"; }} />}</span>
            <span className="b30-gain-song"><strong>{record.title}</strong><span>再加 <b>{formatScore(gap)}</b> 分到 {scoreGrade(target)}</span></span>
            <span className="b30-gain-value">+{gain.toFixed(4)}</span>
          </button>
        </li>;
      })}</ul>
    </div>}
    <div ref={exportControl} className="b30-export-control" data-expanded={exportMenuOpen}
      onBlur={event => {
        if (exportMenuOpen && event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) {
          setExportMenuOpen(false);
        }
      }}
      onKeyDown={event => {
        if (event.key !== "Escape" || !exportMenuOpen) return;
        event.preventDefault();
        event.stopPropagation();
        closeExportMenu();
      }}>
      <button ref={exportToggle} type="button" className="b30-export-toggle" aria-expanded={exportMenuOpen}
        aria-controls="b30-export-actions" onClick={() => setExportMenuOpen(open => !open)}>
        {exporting ? "正在生成图片" : "导出图片"}
      </button>
      <div id="b30-export-actions" className="b30-export-actions">
        {EXPORT_ACTIONS.map(action => <button key={action.mode} type="button"
          className={action.mode === "b30" ? "primary" : undefined} title={"title" in action ? action.title : undefined}
          disabled={exportDisabled} onClick={() => { closeExportMenu(); onExport(action.mode); }}>
          {action.mode === "b30" && exporting ? "正在生成图片" : action.label}
        </button>)}
      </div>
    </div>
    <ol className="b30-preview" role="list" aria-label="B30 分表预览">
      {data.b30.map((slot, index) => {
        const rank = index + 1;
        const rankLabel = String(rank);
        if (!slot) return <li key={rank} className="b30-preview-slot" data-rank={rank} aria-label={`第 ${rank} 位，空位`}>
          <div className="b30-preview-empty" aria-hidden="true">
            <span className="b30-preview-rank">{rankLabel}</span><span className="b30-preview-placeholder">—</span>
          </div>
        </li>;

        const chartLabel = `${slot.difficulty} ${slot.constant.toFixed(1)}`;
        const score = formatScore(slot.score);
        const rating = slot.rating.toFixed(4);
        const grade = scoreGrade(slot.score);
        const achievement = slot.combo ? `${grade} · ${COMBO_LABELS[slot.combo]}` : grade;
        const jacket = coverImageUrl(slot.coverUrl, coverRevision);
        return <li key={rank} className="b30-preview-slot" data-rank={rank} data-difficulty={slot.difficulty}>
          <button type="button" className="b30-preview-card" aria-haspopup="dialog"
            aria-label={`第 ${rank} 位，${slot.title}，${chartLabel}，分数 ${score}，Rating ${rating}，${achievement}`}
            title={`${slot.title} · ${chartLabel} · ${score} · Rating ${rating}`} onClick={() => onOpenSong(slot)}>
            <span className="b30-preview-cover cover-image" aria-hidden="true">
              <span className="b30-preview-rank">{rankLabel}</span>
              {jacket && <img key={jacket} src={jacket} alt="" loading="lazy" decoding="async" crossOrigin="anonymous"
                onError={event => { event.currentTarget.style.opacity = "0"; }} />}
            </span>
            <span className="b30-preview-info">
              <span className="b30-preview-title">{slot.title}</span>
              <span className="b30-preview-meta">
                <span className="b30-preview-difficulty">{chartLabel}</span>
                <span className="b30-preview-achievement">{achievement}</span>
              </span>
              <span className="b30-preview-metrics">
                <strong className="b30-preview-score">{score}</strong>
                <span className="b30-preview-rating rating-cell" data-tier={ratingTier(slot.rating)}>{rating}</span>
              </span>
            </span>
          </button>
        </li>;
      })}
    </ol>
  </section>;
}
