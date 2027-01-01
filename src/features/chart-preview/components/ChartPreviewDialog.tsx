import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { chartKey } from "../../../core/catalog/chartKey";
import { secondsAt, tempoAt, tickAt, type PreviewChart } from "../engine/chartPreview";
import { loadPreview, type PreviewIndex, type PreviewRange } from "../chartPreviewStore";
import { type SongChartDetail, DIFFICULTIES } from "../../../types/catalog";
import { clock, noteAt, paintScore, paintTimeline, type NoteHit } from "../renderers/chartCanvas";
import { ChartPlayer, type PlaybackCursor, type PlayerView } from "./ChartPlayer";
import { aidModes, useChartPreferences, type ChartAidMode } from "../chartPreferences";
import { CloseButton } from "../../../shared/ui/CloseButton";
import { flickStripe, noteColors } from "../renderers/chartNoteColors";
import "./ChartPreviewDialog.css";

interface PreviewProps {
  title: string;
  coverUrl: string | undefined;
  charts: SongChartDetail[];
  initial: SongChartDetail;
  index: PreviewIndex;
  onClose: () => void;
}

interface Pointer { x: number; y: number }

function distance(points: Map<number, Pointer>) {
  const [first, second] = points.values();
  return Math.hypot(first.x - second.x, first.y - second.y);
}

const clamp = (value: number, limit: number) => Math.min(limit, Math.max(0, value));
const pad = (value: number) => String(value).padStart(3, "0");

const nextMode = (mode: ChartAidMode) => aidModes[(aidModes.indexOf(mode) + 1) % aidModes.length];

const aidDescriptions: Record<ChartAidMode, string> = {
  off: "关闭",
  on: "打开",
  effects: "打开特效提示",
};

function ChartAidSwitch({ label, mode, onClick }: {
  label: "BPM" | "变速";
  mode: ChartAidMode;
  onClick: () => void;
}) {
  return (
    <button type="button" role="switch" aria-label={label === "BPM" ? "BPM 变化" : label}
      aria-checked={mode !== "off"} aria-description={aidDescriptions[mode]} title={aidDescriptions[mode]}
      data-mode={mode} onClick={onClick}>
      <i aria-hidden="true" />{label}
    </button>
  );
}

export function ChartPreviewDialog({ title, coverUrl, charts, initial, index, onClose }: PreviewProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState(initial);
  const range = index.get(chartKey(selected))!;
  const [result, setResult] = useState<{ range: PreviewRange; data?: PreviewChart }>();
  const [attempt, setAttempt] = useState(0);
  const [position, setPosition] = useState<{ measure: number; seconds?: number }>({ measure: 0 });
  const [mirror, setMirror] = useState(false);
  const [settings, update] = useChartPreferences();
  const { intervals, scroll: scrollMode, bpm: bpmMode } = settings;
  const scroll = scrollMode !== "off";
  const bpm = bpmMode !== "off";
  const [bars, setBars] = useState(3);
  const [view, setView] = useState<"score" | PlayerView>("score");
  const playback = view !== "score";
  const [playbackBpm, setPlaybackBpm] = useState(0);
  const [rate, setRate] = useState(1);
  const cursor = useRef<PlaybackCursor>({ seconds: 0, measure: 0, playing: false });
  const chart = result?.range === range ? result.data : undefined;

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    let active = true;
    void loadPreview(range).then(data => {
      if (active) setResult({ range, data });
    }, () => {
      if (active) setResult({ range });
    });
    return () => { active = false; };
  }, [range, attempt]);

  const stage = useRef<HTMLCanvasElement>(null);
  const graph = useRef<HTMLCanvasElement>(null);
  const hits = useRef<NoteHit[]>([]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [tooltip, setTooltip] = useState<{ x: number; y: number; text: string }>();
  const [editing, setEditing] = useState(false);
  const points = useRef(new Map<number, Pointer>());
  const pinch = useRef<{ span: number; bars: number } | null>(null);
  const wheel = useRef({ last: 0, delta: 0 });

  useLayoutEffect(() => {
    if (!chart || playback) return;
    const canvas = stage.current!;
    const timeline = graph.current!;
    const update = () => setSize({ width: canvas.clientWidth, height: canvas.clientHeight });
    const observer = new ResizeObserver(update);
    update();
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      canvas.width = timeline.width = 0;
      hits.current = [];
    };
  }, [chart, playback]);

  const columns = Math.min(6, Math.max(size.width < 276 ? 1 : 2, Math.round(size.width / 205)));
  const count = columns * bars;
  const limit = chart ? Math.max(0, chart.measures.length - count) : 0;
  // The last viewport can contain several possible playback positions.
  const measure = chart ? clamp(position.measure, chart.measures.length - 1) : 0;
  const first = Math.min(measure, limit);
  const last = chart ? Math.min(first + count, chart.measures.length) - 1 : 0;
  const cursorTick = chart && position.seconds !== undefined ? tickAt(chart, position.seconds) : chart?.measures[measure].start ?? 0;

  useLayoutEffect(() => {
    setTooltip(undefined);
    if (!chart || playback || !size.width || !size.height) return;
    const score = { first, columns, bars, mirror, intervals, scroll, bpm, cursorTick };
    hits.current = paintScore(stage.current!, chart, score);
    paintTimeline(graph.current!, chart, score);
  }, [chart, first, cursorTick, columns, bars, mirror, intervals, scroll, bpm, size, playback]);

  function togglePlayback() {
    if (!chart) return;
    if (playback) {
      setPosition({ measure: cursor.current.measure, seconds: cursor.current.seconds });
    } else {
      cursor.current.seconds = position.seconds !== undefined && position.seconds < secondsAt(chart, chart.finalTick)
        ? position.seconds : secondsAt(chart, chart.measures[measure].start);
      cursor.current.playing = true;
      setEditing(false);
      points.current.clear();
      pinch.current = null;
    }
    setView(playback ? "score" : "player");
  }

  function jump(to: number) {
    if (!chart) return;
    const target = clamp(Math.round(to), chart.measures.length - 1);
    if (target !== measure) setPosition({ measure: target });
  }

  function page(direction: number) {
    if (direction > 0 ? first < limit : first > 0) jump(first + direction * count);
  }

  function zoom(next: number) {
    const value = Math.max(1, Math.min(next, 6));
    if (value === bars) return;
    setBars(value);
  }

  function keyDown(event: KeyboardEvent) {
    if (!chart || event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement ||
      event.altKey || event.metaKey || event.ctrlKey) return;
    if (playback && event.key.toLowerCase() !== "m") return;
    switch (event.key) {
      case "ArrowLeft": case "PageUp": page(-1); break;
      case "ArrowRight": case "PageDown": page(1); break;
      case "ArrowUp": jump(measure + 1); break;
      case "ArrowDown": jump(measure - 1); break;
      case "Home": jump(0); break;
      case "End": jump(chart.measures.length - 1); break;
      case "+": case "=": zoom(bars - 1); break;
      case "-": zoom(bars + 1); break;
      case "0": zoom(3); break;
      case "m": case "M": setMirror(!mirror); break;
      default: return;
    }
    event.preventDefault();
  }

  function inspect(event: PointerEvent<HTMLCanvasElement>) {
    if (!chart) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
    const text = noteAt(hits.current, chart, x, y);
    setTooltip(text ? { text, x: Math.max(110, Math.min(x, size.width - 110)), y: y > 54 ? y - 45 : y + 16 } : undefined);
  }

  function pointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    points.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    setTooltip(undefined);
    if (points.current.size === 2) pinch.current = { span: distance(points.current), bars };
  }

  function pointerMove(event: PointerEvent<HTMLCanvasElement>) {
    if (!points.current.has(event.pointerId)) {
      if (event.pointerType === "mouse") inspect(event);
    } else if (pinch.current && points.current.size === 2) {
      points.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const ratio = distance(points.current) / Math.max(1, pinch.current.span);
      zoom(pinch.current.bars - Math.round(Math.log2(Math.max(0.1, ratio)) * 2));
    }
  }

  function pointerUp(event: PointerEvent<HTMLCanvasElement>) {
    const origin = points.current.get(event.pointerId);
    points.current.delete(event.pointerId);
    if (origin && !pinch.current) {
      const dx = event.clientX - origin.x, dy = event.clientY - origin.y;
      if (Math.abs(dx) > 32 && Math.abs(dx) > Math.abs(dy)) page(dx < 0 ? 1 : -1);
      else if (Math.abs(dy) > 24) jump(measure + Math.sign(dy) * Math.max(1, Math.round(Math.abs(dy) / size.height * bars * 2)));
      else inspect(event);
    }
    if (!points.current.size) pinch.current = null;
  }

  const modeButton = (
    <button type="button" className="chart-preview-mode" aria-label={playback ? "返回静态谱面" : "播放谱面"}
      title={playback ? "返回静态谱面" : "播放谱面"} onClick={togglePlayback}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {playback ? <path d="M3 5h7m5 0h6M3 12h3m5 0h7M3 19h9m5 0h4" /> :
          <><rect x="2" y="4" width="20" height="16" rx="4" /><path fill="currentColor" stroke="none" d="M10 8v8l6-4z" /></>}
      </svg>
      <span>{playback ? "静态谱面" : "播放谱面"}</span>
    </button>
  );

  function dismiss() {
    if (view === "settings" || view === "fullscreen") setView("player");
    else onClose();
  }

  return (
    <dialog ref={dialog} className="chart-preview-dialog" aria-label={`${title} 谱面预览`}
      data-playback={playback && !!chart}
      data-settings={view === "settings" || undefined} data-fullscreen={view === "fullscreen" || undefined}
      onKeyDown={keyDown}
      onCancel={event => { event.preventDefault(); event.stopPropagation(); dismiss(); }}
      onClick={event => {
        if (event.target !== event.currentTarget) return;
        const r = event.currentTarget.getBoundingClientRect();
        if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dismiss();
      }}>
      <header className="chart-preview-header">
        <div className="chart-preview-identity">
          <span className="cover-image chart-preview-cover" aria-hidden="true">
            {coverUrl && <img key={coverUrl} src={coverUrl} alt="" onError={event => { event.currentTarget.style.opacity = "0"; }} />}
          </span>
          <div>
            <h2 title={title}>{title}</h2>
            <div className="chart-preview-stats">
              {chart && <><b>{playback ? playbackBpm : tempoAt(chart, cursorTick).bpm}</b> BPM
                <span>·</span> <b>{chart.total.toLocaleString("en-US")}</b> NOTES</>}
            </div>
          </div>
        </div>
        <div className="chart-preview-switch" role="group" aria-label="预览难度">
          {DIFFICULTIES.map(difficulty => {
            const row = charts.find(c => c.difficulty === difficulty);
            if (!row) return null;
            const level = row.constant?.toFixed(1) ?? row.level;
            return <button key={difficulty} type="button" data-difficulty={difficulty}
              aria-label={difficulty + " " + level} aria-pressed={selected.difficulty === difficulty}
              onClick={() => {
                if (!playback && selected !== row) setPosition({ measure });
                setSelected(row);
                setEditing(false);
              }}>
              {difficulty}<span className="chart-preview-level"> {level}</span>
            </button>;
          })}
        </div>
        <CloseButton autoFocus className="chart-preview-close" label="关闭谱面预览" onClick={onClose} />
        {chart && !playback && <div className="chart-preview-aids" role="group" aria-label="谱面辅助">
          <ChartAidSwitch label="BPM" mode={bpmMode} onClick={() => update({ bpm: nextMode(bpmMode) })} />
          <ChartAidSwitch label="变速" mode={scrollMode} onClick={() => update({ scroll: nextMode(scrollMode) })} />
          <button type="button" role="switch" aria-checked={mirror} title="镜像 (M)" onClick={() => setMirror(!mirror)}>
            <i aria-hidden="true" />镜像
          </button>
        </div>}
      </header>

      {chart && playback ? (
        <ChartPlayer chart={chart} cursor={cursor} settings={settings} onSettings={update} onTempo={setPlaybackBpm}
          rate={rate} onRate={setRate} mirror={mirror} onMirror={setMirror}
          view={view} onView={setView}>
          {modeButton}
        </ChartPlayer>
      ) : chart ? <>
        <div className="chart-preview-board">
          <div className="chart-preview-stage">
            <canvas ref={stage} tabIndex={0} aria-label={`${title} ${selected.difficulty} 小节 ${first} 至 ${last}${mirror ? " 镜像" : ""}`}
              onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp}
              onPointerCancel={() => { points.current.clear(); pinch.current = null; }}
              onPointerLeave={event => { if (event.pointerType === "mouse") setTooltip(undefined); }}
              onWheel={event => {
                if (event.ctrlKey || event.metaKey) return;
                const w = wheel.current;
                if (event.timeStamp - w.last > 180) w.delta = 0;
                w.last = event.timeStamp;
                w.delta += (Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY) * (event.deltaMode ? 24 : 1);
                if (Math.abs(w.delta) > 48) { jump(measure + Math.sign(w.delta)); w.delta = 0; }
              }} />
            {tooltip && <output className="chart-preview-tip" style={{ left: tooltip.x, top: tooltip.y }}>{tooltip.text}</output>}
          </div>
          <div className="chart-preview-legend" aria-hidden="true">
            {(["TAP", "EX", "HOLD", "SLIDE", "AIR", "FLICK"] as const).map(key =>
              <span key={key}><i data-note={key} style={{ backgroundColor: key === "FLICK" ? flickStripe : noteColors[key] }} />{key}</span>)}
          </div>
        </div>

        <div className="chart-preview-timeline">
          <span>{clock(position.seconds ?? secondsAt(chart, cursorTick))}</span>
          <div>
            <canvas ref={graph} aria-hidden="true" />
            <input type="range" min={0} max={chart.measures.length - 1} value={measure} aria-label="谱面进度"
              aria-valuetext={`第 ${measure} 小节`} onChange={e => jump(e.currentTarget.valueAsNumber)} />
          </div>
          <span>{clock(secondsAt(chart, chart.finalTick))}</span>
        </div>
        <div className="chart-preview-controls" role="group" aria-label="谱面控制">
          <div className="chart-preview-pager">
            <button type="button" disabled={!first} aria-label="上一段" onClick={() => page(-1)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>
            </button>
            {editing ? <input type="number" autoFocus min={0} max={chart.measures.length - 1}
              aria-label="定位小节" defaultValue={measure} inputMode="numeric" enterKeyHint="go"
              onFocus={e => e.currentTarget.select()}
              onKeyDown={e => {
                if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setEditing(false); }
                if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
              }}
              onBlur={e => {
                const measure = e.currentTarget.valueAsNumber;
                if (Number.isFinite(measure)) jump(measure);
                setEditing(false);
              }} /> :
              <button type="button" className="chart-preview-range" aria-label={`定位小节，当前 ${measure}`}
                onClick={() => setEditing(true)}>#{pad(measure)}{measure === first && last > first && <span> – {pad(last)}</span>}</button>}
            <button type="button" disabled={first === limit} aria-label="下一段" onClick={() => page(1)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
            </button>
          </div>
          <button type="button" role="switch" aria-checked={intervals} onClick={() => update({ intervals: !intervals })}>
            <i aria-hidden="true" />节奏
          </button>
          {modeButton}
          <div className="chart-preview-zoom">
            <button type="button" disabled={bars === 6} aria-label="缩小" onClick={() => zoom(bars + 1)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>
            </button>
            <button type="button" aria-label="重置缩放" onClick={() => zoom(3)}>{Math.round(300 / bars)}%</button>
            <button type="button" disabled={bars === 1} aria-label="放大" onClick={() => zoom(bars - 1)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M12 5v14"/></svg>
            </button>
          </div>
        </div>
      </> : <div className="chart-preview-status" role="status">
        {result?.range === range ? <>
          谱面读取失败
          <button type="button" onClick={() => { setResult(undefined); setAttempt(n => n + 1); }}>重试</button>
        </> : "正在读取谱面…"}
      </div>}
    </dialog>
  );
}
