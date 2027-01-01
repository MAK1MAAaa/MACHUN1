import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { after, makeChangeCue, makePlayback, playbackTime, type Transport } from "../engine/chartPlayback";
import type { PreviewChart } from "../engine/chartPreview";
import { formatSpeed, makeScrollProfiles } from "../engine/chartScroll";
import { clock } from "../renderers/chartCanvas";
import { createPlayfield } from "../renderers/chartPlayfield";
import { ChartPlayerSettings } from "./ChartPlayerSettings";
import type { ChartPreferences } from "../chartPreferences";
import "./ChartPlayer.css";

export interface PlaybackCursor {
  seconds: number;
  measure: number;
  playing: boolean;
}

export type PlayerView = "player" | "settings" | "fullscreen";

interface Props {
  chart: PreviewChart;
  mirror: boolean;
  onMirror: (value: boolean) => void;
  rate: number;
  onRate: (value: number) => void;
  cursor: RefObject<PlaybackCursor>;
  settings: ChartPreferences;
  onSettings: (value: Partial<ChartPreferences>) => void;
  view: PlayerView;
  onView: (view: PlayerView) => void;
  onTempo: (bpm: number) => void;
  children: ReactNode;
}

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

export function ChartPlayer({ chart, mirror, onMirror, rate, onRate, cursor, settings, onSettings, onTempo,
  view, onView, children }: Props) {
  const fullscreen = view === "fullscreen";
  const { speed, wall, brightness, divisions, airHeight, originalScroll, bpm: bpmMode, scroll: scrollMode } = settings;
  const scroll = scrollMode !== "off";
  const data = useMemo(() => makePlayback(chart, originalScroll), [chart, originalScroll]);
  // Even in constant-speed practice, the HUD describes the original score.
  const hints = useMemo(() => !originalScroll && scroll ? makeScrollProfiles(chart, true) : data.profiles,
    [chart, data, originalScroll, scroll]);
  const { duration, measures } = data;
  const shell = useRef<HTMLDivElement>(null);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const background = useRef<HTMLCanvasElement>(null);
  const foreground = useRef<HTMLCanvasElement>(null);
  const tempoCue = useRef<CueUpdate | null>(null);
  const scrollCue = useRef<CueUpdate | null>(null);
  const slider = useRef<HTMLInputElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLDivElement>(null);
  const playButton = useRef<HTMLButtonElement>(null);
  const [transport, setTransport] = useState<Transport>(() => ({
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
      if (event.metaKey || event.ctrlKey || event.altKey ||
          (event.target instanceof HTMLElement && event.target.matches("select, input, summary"))) return;
      switch (event.key) {
        case " ":
          if (event.target instanceof HTMLButtonElement && event.target !== playButton.current) return;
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

  function toggleFullscreen() {
    if (fullscreen) {
      onView("player");
      return;
    }
    // A native <dialog> cannot request fullscreen itself. Its child can, and
    // the viewport layout also works on WebViews without a Fullscreen API.
    onView("fullscreen");
    const element = shell.current!;
    if (document.fullscreenEnabled && !document.fullscreenElement && element.requestFullscreen) {
      void element.requestFullscreen().catch(() => { /* Keep the in-page layout. */ });
    }
  }

  useLayoutEffect(() => {
    if (!fullscreen) return;
    const element = shell.current!;
    const changed = () => {
      if (document.fullscreenElement !== element) onView("player");
    };
    document.addEventListener("fullscreenchange", changed);
    return () => {
      document.removeEventListener("fullscreenchange", changed);
      if (document.fullscreenElement === element) void document.exitFullscreen().catch(() => {});
    };
  }, [fullscreen, onView]);

  useLayoutEffect(() => {
    if (view === "player" && document.activeElement === document.body) settingsButton.current?.focus({ preventScroll: true });
  }, [view]);

  useEffect(() => {
    if (!fullscreen || !playing) return;
    const element = shell.current!;
    let timeout: number;
    const show = () => {
      element.removeAttribute("data-idle");
      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => element.setAttribute("data-idle", ""), 2300);
    };
    show();
    element.addEventListener("pointermove", show);
    element.addEventListener("pointerdown", show);
    element.addEventListener("keydown", show);
    return () => {
      window.clearTimeout(timeout);
      element.removeAttribute("data-idle");
      element.removeEventListener("pointermove", show);
      element.removeEventListener("pointerdown", show);
      element.removeEventListener("keydown", show);
    };
  }, [fullscreen, playing]);

  const playfield = useRef<ReturnType<typeof createPlayfield> | null>(null);
  const render = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    const back = background.current!, front = foreground.current!;
    return () => {
      // Release GPU surfaces immediately when returning to the static score.
      back.width = front.width = 0;
    };
  }, []);
  useLayoutEffect(() => {
    playfield.current = createPlayfield(background.current!, foreground.current!, data);
  }, [data]);
  useLayoutEffect(() => {
    const field = playfield.current!;
    const options = { wall, brightness, divisions };
    const update = () => { if (field.configure(options)) render.current(); };
    const observer = new ResizeObserver(update);
    observer.observe(foreground.current!);
    update();
    return () => observer.disconnect();
  }, [data, wall, brightness, divisions]);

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
      playfield.current?.paint(current, speed, mirror, airHeight);
      cursor.current.seconds = current;
      cursor.current.measure = Math.max(0, after(measures, current) - 1);
      cursor.current.playing = playing && current < duration;
      const tempo = after(data.tempos, current) - 1;
      if (cursor.current.playing) tempoCue.current?.(chart.tempos[tempo].bpm, now);
      // Short forced scroll changes can start and finish between progress updates.
      if (velocity.current) {
        const curve = hints.displayCurve(current);
        const multiplier = curve.speedAt(current);
        if (cursor.current.playing) scrollCue.current?.(multiplier, now);
        const local = curve !== hints.base;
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
        setTransport({ from: duration, since: null, rate });
      }
      return cursor.current.playing;
    }
    render.current = draw;
    function tick(timestamp?: number) {
      if (draw(timestamp)) frame = requestAnimationFrame(tick);
    }
    tick();
    return () => cancelAnimationFrame(frame);
  }, [chart, data, hints, scrollMode, cursor, duration, measures, transport, playing, rate, mirror, speed, airHeight, onTempo]);

  const fraction = transport.from / duration;
  return <div ref={shell} className="chart-player-shell">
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
          <div className="chart-player-readouts">
            {!fullscreen && <>
              <span className="chart-player-measure" aria-label={`小节 ${bar}`}>#{String(bar).padStart(3, "0")}</span>
              <span className="chart-player-speed" aria-label={`流速 ${speed}`}>{speed === 20 ? "SONIC" : speed.toFixed(2)}</span>
            </>}
            {!originalScroll && <span>恒速</span>}
            {mirror && <span>镜像</span>}
          </div>
        </div>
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
        onRate(next);
      }}>{rates}</select>
      {children}
      <button type="button" className="chart-settings-trigger" ref={settingsButton} aria-label="播放设置"
        title="播放设置" aria-expanded={view === "settings"} aria-controls={view === "settings" ? "chart-player-settings" : undefined}
        onClick={() => onView(view === "settings" ? "player" : "settings")}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 7h3m4 0h11M3 17h11m4 0h3" /><circle cx="8" cy="7" r="2.5" /><circle cx="16" cy="17" r="2.5" />
        </svg>
        <span>播放设置</span>
      </button>
      <button type="button" aria-label={fullscreen ? "退出全屏" : "全屏播放"}
        title={fullscreen ? "退出全屏" : "全屏播放"} onClick={toggleFullscreen}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d={fullscreen ? "M9 3v6H3m18 0h-6V3m0 18v-6h6M3 15h6v6" : "M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"} />
        </svg>
      </button>
    </div>
    {view === "settings" && <ChartPlayerSettings settings={settings} onSettings={onSettings} mirror={mirror} onMirror={onMirror}
      onClose={() => onView("player")} />}
  </div>;
}
