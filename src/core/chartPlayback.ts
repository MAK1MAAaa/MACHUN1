import { secondsAt, type PreviewChart } from "./chartPreview";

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

// First element strictly after the playhead. Equal timestamps share a single frame.
export function after(times: ArrayLike<number>, seconds: number) {
  let lo = 0, hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (times[mid] <= seconds) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function makePlayback(chart: PreviewChart) {
  const seconds = (tick: number) => secondsAt(chart, tick);
  const duration = seconds(chart.finalTick);
  const measures = Float64Array.from(chart.measures, m => seconds(m.start));
  const tempos = Float64Array.from(chart.tempos, t => t.seconds);
  const beats: number[] = [];
  const downbeats: boolean[] = [];
  for (const bar of chart.measures) {
    for (let t = bar.start; t < Math.min(bar.end, chart.finalTick) - 1e-6; t += bar.beat) {
      if (beats.length >= 100_000) throw new Error("谱面节拍数量异常");
      beats.push(seconds(t));
      downbeats.push(t === bar.start);
    }
  }

  const noteTimes = Float64Array.from(chart.notes, n => seconds(n.tick));
  const paths = chart.paths.slice().sort((a, b) => a.tick - b.tick);
  const starts = Float64Array.from(paths, p => seconds(p.tick));
  const ends = Float64Array.from(paths, p => seconds(p.end));
  // An earlier hold can outlast several shorter ribbons. Keep it visible when seeking into the middle.
  const through = ends.slice();
  for (let i = 1; i < through.length; i++) through[i] = Math.max(through[i], through[i - 1]);
  return { duration, measures, tempos, beats, downbeats, notes: chart.notes, noteTimes, paths, starts, ends, through };
}

export type Playback = ReturnType<typeof makePlayback>;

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
