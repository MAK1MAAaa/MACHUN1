import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { after, hitDuration, makeChangeCue, makePlayback, playbackTime, scrollSpeeds, type Transport } from "../core/chartPlayback";
import type { PreviewChart } from "../core/chartPreview";
import { formatSpeed } from "../core/chartScroll";
import { clock } from "./chartCanvas";
import { createPlayfield } from "./chartPlayfield";
import "./ChartPlayer.css";

export interface PlaybackCursor {
  seconds: number;
  measure: number;
  playing: boolean;
}

export interface PlaybackSettings {
  speed: number;
  wall: number;
  rate: number;
}

export type ChartAidMode = "off" | "on" | "effects";

interface Props {
  chart: PreviewChart;
  mirror: boolean;
  scrollMode: ChartAidMode;
  bpmMode: ChartAidMode;
  cursor: RefObject<PlaybackCursor>;
  settings: PlaybackSettings;
  onSettings: (value: PlaybackSettings) => void;
  onTempo: (bpm: number) => void;
  children: ReactNode;
}

interface PlayerTransport extends Transport {
  finalHit?: { at: number; from: number };
}

const speeds = scrollSpeeds.map(s => <option key={s} value={s}>{s === 20 ? "SONIC" : s.toFixed(2)}</option>);
const walls = Array.from({ length: 17 }, (_, n) => <option key={n} value={n}>{n}</option>);
const rates = [0.25, 0.5, 0.75, 1, 1.25, 1.5].map(r => <option key={r} value={r}>{r}×</option>);

type CueUpdate = (value: number, now: number) => void;

function ChangeCue({ kind, ref, transport }: {
  kind: "tempo" | "scroll";
  ref: RefObject<CueUpdate | null>;
  transport: Transport;
}) {
  const element = useRef<HTMLDivElement>(null);
  // Each cue starts from the current value on enable or seek. Changing one
  // aid must not interrupt a visible cue for the other.
  useImperativeHandle(ref, () => bindChangeCue(element.current!), [transport]);
  return <div className="chart-player-cue" data-kind={kind} ref={element} aria-hidden="true">
    <span>
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 10 10 4l7 6M3 17l7-6 7 6" />
      </svg>
      {kind === "tempo" ? "BPM" : <><b>加速</b><b>减速</b></>}
    </span>
  </div>;
}

function bindChangeCue(element: HTMLDivElement) {
  const sample = makeChangeCue();
  let previous: ReturnType<typeof sample> = null;
  element.removeAttribute("data-visible");
  return (value: number, now: number) => {
    const direction = sample(value, now);
    if (previous === direction) return;
    if (direction) element.dataset.direction = direction;
    element.toggleAttribute("data-visible", !!direction);
    previous = direction;
  };
}

export function ChartPlayer({ chart, mirror, scrollMode, bpmMode, cursor, settings, onSettings, onTempo, children }: Props) {
  const scroll = scrollMode !== "off";
  const data = useMemo(() => makePlayback(chart, scroll), [chart, scroll]);
  const { duration, measures } = data;
  const { speed, wall, rate } = settings;
  const background = useRef<HTMLCanvasElement>(null);
  const foreground = useRef<HTMLCanvasElement>(null);
  const tempoCue = useRef<CueUpdate | null>(null);
  const scrollCue = useRef<CueUpdate | null>(null);
  const slider = useRef<HTMLInputElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLDivElement>(null);
  const playButton = useRef<HTMLButtonElement>(null);
  const [transport, setTransport] = useState<PlayerTransport>(() => ({
    from: Math.min(duration, cursor.current.seconds),
    since: cursor.current.playing ? performance.now() : null, rate,
  }));
  const [time, setTime] = useState(transport.from);
  const tempoIndex = after(data.tempos, time) - 1;
  const nextTempo = chart.tempos[tempoIndex + 1];
  const bar = Math.max(0, after(measures, time) - 1);
  const playing = transport.since !== null;
  const ended = time >= duration;
  const action = ended ? "重新播放" : playing ? "暂停" : "播放";
  const velocity = useRef<HTMLDivElement>(null);

  // Re-anchor only on transport changes. Changing the wall, mirror or scroll speed
  // never changes media time, even when the browser drops frames.
  function move(seconds: number, play = playing, nextRate = rate) {
    setTransport({ from: Math.min(duration, Math.max(0, seconds)), since: play ? performance.now() : null, rate: nextRate });
  }

  function toggle() {
    move(ended ? 0 : playbackTime(transport, performance.now(), duration), !playing);
  }

  function step(by: number) {
    const current = after(measures, playbackTime(transport, performance.now(), duration)) - 1;
    move(measures[Math.max(0, Math.min(measures.length - 1, current + by))]);
  }

  useLayoutEffect(() => {
    playButton.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const pause = () => {
      if (document.hidden && playing) move(playbackTime(transport, performance.now(), duration), false);
    };
    const keyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.target instanceof HTMLSelectElement ||
          event.target instanceof HTMLInputElement) return;
      switch (event.key) {
        case " ":
          if (event.target instanceof HTMLElement && event.target.closest(".chart-preview-aids")) return;
          toggle(); break;
        case "ArrowLeft": step(-1); break;
        case "ArrowRight": step(1); break;
        case "Home": move(0); break;
        case "End": move(duration, false); break;
        default: return;
      }
      event.preventDefault();
    };
    document.addEventListener("visibilitychange", pause);
    document.addEventListener("keydown", keyDown);
    return () => {
      document.removeEventListener("visibilitychange", pause);
      document.removeEventListener("keydown", keyDown);
    };
  }, [transport, duration, ended]);

  const painter = useRef<ReturnType<typeof createPlayfield> | null>(null);
  const render = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    const canvas = foreground.current!;
    const update = () => {
      if (canvas.clientWidth && canvas.clientHeight) {
        painter.current = createPlayfield(background.current!, canvas, data, wall);
        render.current();
      }
    };
    const observer = new ResizeObserver(update);
    observer.observe(canvas);
    update();
    return () => observer.disconnect();
  }, [data, wall]);

  // Both transforms run on the display timeline. Anchor them to the same
  // clock as the notes, including after a seek or playback rate change.
  useLayoutEffect(() => {
    if (transport.since === null) return;
    const options = { duration: duration * 1000 / transport.rate, fill: "both" } as const;
    const fill = track.current!.animate({ transform: ["scaleX(0)", "scaleX(1)"] }, options);
    const dot = thumb.current!.animate({ transform: ["translateX(-100%)", "translateX(0%)"] }, options);
    fill.startTime = dot.startTime = transport.since - transport.from * 1000 / transport.rate;
    return () => { fill.cancel(); dot.cancel(); };
  }, [duration, transport]);

  useLayoutEffect(() => {
    let frame = 0, lastDraw = -Infinity, lastTempo = -1, lastSpeed = NaN, wasLocal = false;
    let lastBar = -1, lastSecond = -1, lastInput = -Infinity;
    function draw(timestamp = performance.now()) {
      // Use the display's frame clock rather than the time this callback
      // happens to run. A resize may already have painted a newer frame.
      const now = Math.max(lastDraw, timestamp);
      lastDraw = now;
      const current = playbackTime(transport, now, duration);
      // Only the key lights fade after the last judgment. The clock and controls
      // have already stopped, and seeking or replaying drops this effect.
      const hit = transport.finalHit;
      const fade = hit ? Math.max(0, now - hit.at) / 1000 : 0;
      painter.current?.(current + fade * rate, speed, mirror, hit?.from ?? (playing ? transport.from : Infinity), rate);
      cursor.current.seconds = current;
      cursor.current.measure = Math.max(0, after(measures, current) - 1);
      cursor.current.playing = playing && current < duration;
      const tempo = after(data.tempos, current) - 1;
      if (cursor.current.playing) tempoCue.current?.(chart.tempos[tempo].bpm, now);
      // Short forced scroll changes can start and finish between progress updates.
      if (velocity.current) {
        const curve = data.profiles.displayCurve(current);
        const multiplier = curve.speedAt(current);
        if (cursor.current.playing) scrollCue.current?.(multiplier, now);
        const local = curve !== data.profiles.base;
        if (multiplier !== lastSpeed || wasLocal !== local) {
          velocity.current.textContent = (local ? "局部 " : "") + formatSpeed(multiplier);
          velocity.current.dataset.active = String(multiplier !== 1);
          lastSpeed = multiplier;
          wasLocal = local;
        }
      }
      // The transparent range handles input only. Avoid re-laying it out
      // at frame rate while the visible playhead moves independently.
      if (now - lastInput >= 80 || (playing && current >= duration)) {
        slider.current!.value = String(current);
        lastInput = now;
      }
      const second = Math.floor(current);
      if (second !== lastSecond || cursor.current.measure !== lastBar || tempo !== lastTempo || (playing && current >= duration)) {
        if (tempo !== lastTempo) onTempo(chart.tempos[tempo].bpm);
        lastTempo = tempo;
        lastSecond = second;
        lastBar = cursor.current.measure;
        setTime(current);
      }
      if (playing && current >= duration) {
        setTransport({ from: duration, since: null, rate,
          finalHit: transport.from < duration ? { at: now, from: transport.from } : undefined });
      }
      return cursor.current.playing || (hit && fade < hitDuration);
    }
    render.current = draw;
    function tick(timestamp?: number) {
      if (draw(timestamp)) frame = requestAnimationFrame(tick);
    }
    tick();
    return () => cancelAnimationFrame(frame);
  }, [chart, data, cursor, duration, measures, transport, playing, rate, mirror, speed, onTempo]);

  const fraction = transport.from / duration;
  return <>
    <div className="chart-preview-board chart-player">
      <div className="chart-player-viewport">
        <div className="chart-preview-stage" onClick={toggle}>
          <canvas ref={background} aria-hidden="true" />
          {bpmMode === "effects" && <ChangeCue kind="tempo" ref={tempoCue} transport={transport} />}
          {scrollMode === "effects" && <ChangeCue kind="scroll" ref={scrollCue} transport={transport} />}
          <canvas ref={foreground} aria-label="谱面播放画面" />
          {bpmMode !== "off" && <div className="chart-player-bpm">
            <span>BPM</span>
            <b>{chart.tempos[tempoIndex].bpm}</b>
            {nextTempo && <span>→ {nextTempo.bpm}</span>}
          </div>}
          {scroll && <div className="chart-player-velocity" ref={velocity} />}
        </div>
      </div>
      <div className="chart-player-options">
        <div className="chart-player-position">
          <span>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10v4m4.5-9v14M12 3v18m4.5-14v10M21 9v6" /></svg>
            小节
          </span>
          <span className="chart-player-measure">#{String(bar).padStart(3, "0")}</span>
        </div>
        <label>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="3" />
            <path d="M3 11h18M7 7.5h10" />
          </svg>
          挡板
          <select aria-label="挡板" value={wall} onChange={e => onSettings({ ...settings, wall: Number(e.target.value) })}>
            {walls}
          </select>
        </label>
        <label>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 18a9 9 0 1 1 16 0M12 14l5-6M6 13H4m16 0h-2M12 5v2" />
            <circle cx="12" cy="14" r="1.5" />
          </svg>
          流速
          <select aria-label="流速" value={speed} onChange={e => onSettings({ ...settings, speed: Number(e.target.value) })}>
            {speeds}
          </select>
        </label>
      </div>
    </div>
    <div className="chart-preview-timeline chart-player-progress">
      <span>{clock(time)}</span>
      <div>
        <div className="chart-player-track" ref={track} style={{ transform: `scaleX(${fraction})` }} />
        <div className="chart-player-thumb" ref={thumb} style={{ transform: `translateX(${100 * (fraction - 1)}%)` }} />
        <input type="range" ref={slider} min="0" max={duration} step="any" defaultValue={transport.from} aria-label="播放进度"
          aria-valuetext={clock(time, !playing)} onChange={e => move(e.currentTarget.valueAsNumber)} />
      </div>
      <span>{clock(duration)}</span>
    </div>
    <div className="chart-preview-controls chart-player-controls" role="group" aria-label="播放控制">
      <button type="button" aria-label="上一小节" disabled={bar === 0} onClick={() => step(-1)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5v14M19 5 9 12l10 7z" /></svg>
      </button>
      <button ref={playButton} type="button" className="chart-player-play" aria-label={action} onClick={toggle}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {ended ? <path d="M4 10a8 8 0 1 1 2 8M4 4v6h6" /> : playing
            ? <path strokeWidth="4" d="M8 6v12M16 6v12" />
            : <path fill="currentColor" d="M6 4v16l13-8z" />}
        </svg>
      </button>
      <button type="button" aria-label="下一小节" disabled={bar === measures.length - 1} onClick={() => step(1)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 5v14M5 5l10 7-10 7z" /></svg>
      </button>
      <select className="chart-player-rate" aria-label="播放倍速" value={rate} onChange={e => {
        const next = Number(e.target.value);
        move(playbackTime(transport, performance.now(), duration), playing, next);
        onSettings({ ...settings, rate: next });
      }}>{rates}</select>
      {children}
    </div>
  </>;
}
