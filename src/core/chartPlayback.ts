import { after, secondsAt, type PreviewChart, type PreviewPath } from "./chartPreview";
import { makeScrollProfiles, type ScrollCurve } from "./chartScroll";

export const scrollSpeeds = [
  ...Array.from({ length: 57 }, (_, i) => 1 + i / 4),
  16, 17, 18, 19, 20,
];

export interface Transport {
  from: number;
  since: number | null;
  rate: number;
}

export function playbackTime(transport: Transport, now: number, duration: number) {
  const elapsed = transport.since === null ? 0 : Math.max(0, now - transport.since) / 1000;
  return Math.min(duration, Math.max(0, transport.from + elapsed * transport.rate));
}

// Some charts ramp the BPM or alternate speeds every few milliseconds. Show
// one sustained cue and sample its net direction on the display clock.
export function makeChangeCue() {
  let previous: number | undefined, baseline = 0;
  let nextSample = 0, expires = 0;
  let direction: "up" | "down" | null = null;
  return (value: number, now: number) => {
    if (previous === undefined) baseline = value;
    else if (previous !== value) expires = now + 540;
    previous = value;
    if (now >= expires) {
      direction = null;
      baseline = value;
    } else if (now >= nextSample && value !== baseline) {
      direction = value > baseline ? "up" : "down";
      nextSample = now + 320;
      baseline = value;
    }
    return direction;
  };
}

export { after } from "./chartPreview";

interface PlaybackPath extends PreviewPath {
  fromCurve: ScrollCurve;
  toCurve: ScrollCurve;
}

// Bends, stops and reversals inside one ribbon need their own vertices.
// Actual endpoints can also have distinct lane-specific scroll profiles.
function playbackPaths(chart: PreviewChart, profiles: ReturnType<typeof makeScrollProfiles>) {
  const paths: PlaybackPath[] = [];
  for (const p of chart.paths) {
    const fromCurve = profiles.forPoint(p);
    const toCurve = profiles.forPoint({ tick: p.end, lane: p.endLane, width: p.endWidth });
    let { tick, lane, width } = p;
    const cuts = fromCurve.ticks;
    if (fromCurve === toCurve) {
      for (let i = after(cuts, tick); i < cuts.length && cuts[i] < p.end; i++) {
        const end = cuts[i], t = (end - p.tick) / (p.end - p.tick);
        const endLane = p.lane + (p.endLane - p.lane) * t;
        const endWidth = p.width + (p.endWidth - p.width) * t;
        paths.push({ ...p, tick, lane, width, end, endLane, endWidth, fromCurve, toCurve });
        tick = end; lane = endLane; width = endWidth;
      }
    }
    paths.push({ ...p, tick, lane, width, fromCurve, toCurve });
  }
  return paths.sort((a, b) => a.tick - b.tick);
}

export function makePlayback(chart: PreviewChart, scroll = false) {
  const seconds = (tick: number) => secondsAt(chart, tick);
  // The last judgment can fall inside a bar or at the end of a sustained note.
  const duration = seconds(chart.finalTick);
  const measures = Float64Array.from(chart.measures, m => seconds(m.start));
  const tempos = Float64Array.from(chart.tempos, t => t.seconds);
  const beats: number[] = [];
  const downbeats: boolean[] = [];
  for (const bar of chart.measures) {
    for (let t = bar.start; t < bar.end - 1e-6 && t < chart.finalTick; t += bar.beat) {
      if (beats.length >= 100_000) throw new Error("谱面节拍数量异常");
      beats.push(seconds(t));
      downbeats.push(t === bar.start);
    }
  }

  const noteTimes = Float64Array.from(chart.notes, n => seconds(n.tick));
  const profiles = makeScrollProfiles(chart, scroll);
  const noteCurves = chart.notes.map(profiles.forPoint);
  const paths = playbackPaths(chart, profiles);
  const starts = Float64Array.from(paths, p => seconds(p.tick));
  const ends = Float64Array.from(paths, p => seconds(p.end));
  // Project fixed endpoints once. During playback only the camera's position
  // along each active curve changes, including on stops and reversals.
  const beatPositions = scroll ? Float64Array.from(beats, profiles.base.position) : beats;
  const notePositions = scroll ? noteTimes.map((t, i) => noteCurves[i].position(t)) : noteTimes;
  const startPositions = scroll ? starts.map((t, i) => paths[i].fromCurve.position(t)) : starts;
  const endPositions = scroll ? ends.map((t, i) => paths[i].toCurve.position(t)) : ends;
  // An earlier hold can outlast several shorter ribbons. Keep it visible when seeking into the middle.
  const through = ends.slice();
  for (let i = 1; i < through.length; i++) through[i] = Math.max(through[i], through[i - 1]);
  return { duration, measures, tempos, beats, downbeats, notes: chart.notes, noteTimes, paths, starts, ends, through,
    profiles, noteCurves, beatPositions, notePositions, startPositions, endPositions };
}

export type Playback = ReturnType<typeof makePlayback>;

export const hitDuration = 0.13;

// One light per key. A ground hit and its AIR attachment often coincide,
// and dense CRUSH streams can contain hundreds of overlapping contacts.
export function collectHits(keys: Int32Array, data: Playback, now: number, since: number, rate: number) {
  keys.fill(-1);
  const { notes, noteTimes } = data;
  const cutoff = Math.max(since, now - hitDuration * rate);
  let remaining = keys.length;
  for (let i = after(noteTimes, now) - 1; i >= 0 && noteTimes[i] >= cutoff; i--) {
    const n = notes[i];
    if (n.kind === "MINE" || (n.edge === "tail" && (n.kind === "HOLD" || n.kind === "SLIDE"))) continue;
    const end = Math.min(keys.length, Math.round(n.lane + n.width));
    for (let lane = Math.max(0, Math.round(n.lane)); lane < end; lane++) {
      if (keys[lane] >= 0) continue;
      keys[lane] = i;
      if (--remaining === 0) return;
    }
  }
}

// Real-time travel is independent of transport rate. The perspective and travel
// duration are visual approximations for this viewer, not cabinet calibration.
export function approachTime(speed: number) {
  return 7.2 / speed;
}

export function wallDepth(level: number) {
  return Math.max(0, 1 - level / 15);
}

export function projectedDepth(distance: number, farScale: number) {
  return distance / (farScale + (1 - farScale) * distance);
}
