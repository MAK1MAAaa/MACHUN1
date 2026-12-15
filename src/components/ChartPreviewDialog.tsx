import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { chartKey } from "../core/b30";
import { secondsAt, tempoAt, type PreviewChart } from "../core/chartPreview";
import { loadPreview, type PreviewIndex, type PreviewRange } from "../core/chartPreviewStore";
import type { SongChartDetail } from "../core/songDetails";
import { DIFFICULTIES } from "../types";
import { clock, noteAt, paintScore, paintTimeline, type NoteHit } from "./chartCanvas";
import { ChartPlayer, type PlaybackCursor, type PlaybackSettings } from "./ChartPlayer";
import { CloseButton } from "./CloseButton";
import { flickStripe, noteColors } from "./chartNoteColors";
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

// Share reading aids across songs and regions in this tab, but never carry
// the previous song's position into a newly opened chart.
function useChartAid(name: "intervals" | "scroll" | "bpm") {
  const key = `machun1-chart-${name}`;
  const [enabled, setEnabled] = useState(() => {
    try { return sessionStorage.getItem(key) === "1"; }
    catch { return false; }
  });
  function toggle() {
    setEnabled(!enabled);
    try { sessionStorage.setItem(key, enabled ? "0" : "1"); }
    catch { /* Keep the switch usable when session storage is unavailable. */ }
  }
  return [enabled, toggle] as const;
}

export function ChartPreviewDialog({ title, coverUrl, charts, initial, index, onClose }: PreviewProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState(initial);
  const range = index.get(chartKey(selected))!;
  const [result, setResult] = useState<{ range: PreviewRange; data?: PreviewChart }>();
  const [attempt, setAttempt] = useState(0);
  const [start, setStart] = useState(0);
  const [mirror, setMirror] = useState(false);
  const [intervals, toggleIntervals] = useChartAid("intervals");
  const [scroll, toggleScroll] = useChartAid("scroll");
  const [bpm, toggleBpm] = useChartAid("bpm");
  const [bars, setBars] = useState(3);
  const [playback, setPlayback] = useState(false);
  const [playbackBpm, setPlaybackBpm] = useState(0);
  const [settings, setSettings] = useState<PlaybackSettings>({ speed: 8.5, wall: 0, rate: 1 });
  const cursor = useRef<PlaybackCursor>({ seconds: 0, measure: -1, playing: false });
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
    const update = () => setSize({ width: canvas.clientWidth, height: canvas.clientHeight });
    const observer = new ResizeObserver(update);
    update();
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [chart, playback]);

  const columns = Math.min(6, Math.max(size.width < 276 ? 1 : 2, Math.round(size.width / 205)));
  const count = columns * bars;
  const limit = chart ? Math.max(0, chart.measures.length - count) : 0;
  const first = clamp(start, limit);
  const last = chart ? Math.min(first + count, chart.measures.length) - 1 : 0;
  const firstTick = chart?.measures[first].start ?? 0;
  const change = scroll && chart?.scrollChanges[0];

  useLayoutEffect(() => {
    setTooltip(undefined);
    if (!chart || playback || !size.width || !size.height) return;
    const view = { first, columns, bars, mirror, intervals, scroll, bpm };
    hits.current = paintScore(stage.current!, chart, view);
    paintTimeline(graph.current!, chart, view);
  }, [chart, first, columns, bars, mirror, intervals, scroll, bpm, size, playback]);

  function togglePlayback() {
    if (!chart) return;
    if (playback) {
      setStart(cursor.current.measure);
    } else {
      if (cursor.current.measure !== first || cursor.current.seconds >= secondsAt(chart, chart.finalTick)) {
        cursor.current.seconds = secondsAt(chart, firstTick);
      }
      cursor.current.playing = true;
      setEditing(false);
      points.current.clear();
      pinch.current = null;
    }
    setPlayback(!playback);
  }

  function jump(to: number) {
    setStart(clamp(Math.round(to), limit));
  }

  function nextChange() {
    if (!chart || !change) return;
    const next = chart.scrollChanges.find(s => s.tick >= chart.measures[first].end);
    const target = first < limit && next ? next : change;
    jump(chart.measures.findIndex(m => m.end > target.tick));
  }

  function zoom(next: number) {
    const value = Math.max(1, Math.min(next, 6));
    if (value === bars) return;
    setStart(Math.max(0, Math.round(first + columns * (bars - value) / 2)));
    setBars(value);
  }

  function keyDown(event: KeyboardEvent) {
    if (!chart || event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement ||
      event.altKey || event.metaKey || event.ctrlKey) return;
    if (playback && event.key.toLowerCase() !== "m") return;
    switch (event.key) {
      case "ArrowLeft": case "PageUp": jump(first - count); break;
      case "ArrowRight": case "PageDown": jump(first + count); break;
      case "ArrowUp": jump(first + 1); break;
      case "ArrowDown": jump(first - 1); break;
      case "Home": jump(0); break;
      case "End": jump(limit); break;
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
      if (Math.abs(dx) > 32 && Math.abs(dx) > Math.abs(dy)) jump(first + (dx < 0 ? count : -count));
      else if (Math.abs(dy) > 24) jump(first + Math.sign(dy) * Math.max(1, Math.round(Math.abs(dy) / size.height * bars * 2)));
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

  return (
    <dialog ref={dialog} className="chart-preview-dialog" aria-label={`${title} 谱面预览`}
      data-playback={playback && !!chart}
      onKeyDown={keyDown}
      onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }}
      onClick={event => {
        if (event.target !== event.currentTarget) return;
        const r = event.currentTarget.getBoundingClientRect();
        if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) onClose();
      }}>
      <header className="chart-preview-header">
        <div className="chart-preview-identity">
          <span className="cover-image chart-preview-cover" aria-hidden="true">
            {coverUrl && <img key={coverUrl} src={coverUrl} alt="" onError={event => { event.currentTarget.style.opacity = "0"; }} />}
          </span>
          <div>
            <h2 title={title}>{title}</h2>
            <div className="chart-preview-stats">
              {chart && <><b>{playback ? playbackBpm : tempoAt(chart, firstTick).bpm}</b> BPM
                <span>·</span> <b>{chart.total.toLocaleString("en-US")}</b> NOTES</>}
            </div>
          </div>
        </div>
        <div className="chart-preview-switch" role="group" aria-label="预览难度">
          {DIFFICULTIES.map(difficulty => {
            const row = charts.find(c => c.difficulty === difficulty);
            return row && <button key={difficulty} type="button" data-difficulty={difficulty}
              aria-pressed={selected.difficulty === difficulty}
              onClick={() => {
                if (!playback && selected !== row) cursor.current.measure = -1;
                setSelected(row);
                setEditing(false);
              }}>
              {difficulty} {row.constant?.toFixed(1) ?? row.level}
            </button>;
          })}
        </div>
        <CloseButton autoFocus className="chart-preview-close" label="关闭谱面预览" onClick={onClose} />
        {chart && <div className="chart-preview-aids" role="group" aria-label="谱面辅助">
          <button type="button" role="switch" aria-label="BPM 变化" aria-checked={bpm} onClick={toggleBpm}>
            <i aria-hidden="true" />BPM
          </button>
          <button type="button" role="switch" aria-checked={scroll} onClick={toggleScroll}>
            <i aria-hidden="true" />变速
          </button>
          <button type="button" role="switch" aria-checked={mirror} title="镜像 (M)" onClick={() => setMirror(!mirror)}>
            <i aria-hidden="true" />镜像
          </button>
          {!playback && scroll && (change ?
            <button type="button" className="chart-preview-next-change" aria-label="下一处变速" title="下一处变速" onClick={nextChange}>
              <span>下一处变速</span>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 6 6-6 6m7-12 6 6-6 6"/></svg>
            </button> : <span>无变速</span>)}
        </div>}
      </header>

      {chart && playback ? (
        <ChartPlayer chart={chart} mirror={mirror} cursor={cursor} settings={settings} scroll={scroll} showBpm={bpm}
          onSettings={setSettings} onTempo={setPlaybackBpm}>{modeButton}</ChartPlayer>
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
                if (Math.abs(w.delta) > 48) { jump(first + Math.sign(w.delta)); w.delta = 0; }
              }} />
            {tooltip && <output className="chart-preview-tip" style={{ left: tooltip.x, top: tooltip.y }}>{tooltip.text}</output>}
          </div>
          <div className="chart-preview-legend" aria-hidden="true">
            {(["TAP", "EX", "HOLD", "SLIDE", "AIR", "FLICK"] as const).map(key =>
              <span key={key}><i data-note={key} style={{ backgroundColor: key === "FLICK" ? flickStripe : noteColors[key] }} />{key}</span>)}
          </div>
        </div>

        <div className="chart-preview-timeline">
          <span>{clock(secondsAt(chart, firstTick))}</span>
          <div>
            <canvas ref={graph} aria-hidden="true" />
            <input type="range" min={0} max={limit} value={first} aria-label="谱面进度"
              aria-valuetext={`小节 ${first} 至 ${last}`} onChange={e => jump(e.currentTarget.valueAsNumber)} />
          </div>
          <span>{clock(secondsAt(chart, chart.finalTick))}</span>
        </div>
        <div className="chart-preview-controls" role="group" aria-label="谱面控制">
          <div className="chart-preview-pager">
            <button type="button" disabled={!first} aria-label="上一段" onClick={() => jump(first - count)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>
            </button>
            {editing ? <input type="number" autoFocus min={0} max={chart.measures.length - 1}
              aria-label="定位小节" defaultValue={first} inputMode="numeric" enterKeyHint="go"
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
              <button type="button" className="chart-preview-range" aria-label={`定位小节，当前 ${first} 至 ${last}`}
                onClick={() => setEditing(true)}>#{pad(first)}<span> – {pad(last)}</span></button>}
            <button type="button" disabled={first === limit} aria-label="下一段" onClick={() => jump(first + count)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
            </button>
          </div>
          <button type="button" role="switch" aria-checked={intervals} onClick={toggleIntervals}>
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
