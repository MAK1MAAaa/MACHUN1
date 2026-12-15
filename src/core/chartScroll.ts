import { after, secondsAt, type PreviewChart, type PreviewNote, type ScrollSpan } from "./chartPreview";

type Point = Pick<PreviewNote, "tick" | "lane" | "width">;
const slowLimit = 1 / 16;

export function formatSpeed(speed: number) {
  if (speed === 0) return "停止";
  return "×" + Number(speed.toFixed(6));
}

// A profile is a piecewise-linear position in scroll seconds. The media clock
// stays monotone even when notes stop or run backwards.
function makeCurve(chart: PreviewChart, spans: ScrollSpan[], index: number) {
  const ticks = [...new Set([0, ...spans.flatMap(s => [s.tick, s.end])])].sort((a, b) => a - b);
  const times = ticks.map(t => secondsAt(chart, t));
  const positions = [0], speeds: number[] = [];
  const active: ScrollSpan[] = [];
  let next = 0;
  for (const [i, tick] of ticks.entries()) {
    if (i) positions.push(positions[i - 1] + (times[i] - times[i - 1]) * speeds[i - 1]);
    // At overlaps the latest change wins until it ends.
    while (next < spans.length && spans[next].tick <= tick) active.push(spans[next++]);
    while (active.length && active[active.length - 1].end <= tick) active.pop();
    speeds.push(active.at(-1)?.speed ?? 1);
  }
  const minima = positions.slice();
  for (let i = minima.length - 2; i >= 0; i--) minima[i] = Math.min(minima[i], minima[i + 1]);

  function position(time: number) {
    if (!spans.length) return time;
    const i = after(times, time) - 1;
    return positions[i] + (time - times[i]) * speeds[i];
  }

  // Find the last crossing, not the first. A later reverse can bring distant
  // notes back into the field after an apparently out-of-range acceleration.
  function horizon(now: number, range: number) {
    if (!spans.length) return now + range;
    const limit = position(now) + range;
    const i = after(minima, limit) - 1;
    return times[i] + (limit - positions[i]) / speeds[i];
  }
  // At near-zero speeds the board can look frozen. Use the real segment
  // clock for a rail cue, ignoring very brief effects that would just flash.
  function slowProgress(time: number, duration: number) {
    const i = after(times, time) - 1;
    if (Math.abs(speeds[i]) > slowLimit || time >= duration) return -1;
    const span = Math.min(times[i + 1], duration) - times[i];
    return span >= 0.25 ? (time - times[i]) / span : -1;
  }
  return { index, ticks, position, horizon, slowProgress, speedAt: (time: number) => speeds[after(times, time) - 1] };
}

export type ScrollCurve = ReturnType<typeof makeCurve>;

export function makeScrollProfiles(chart: PreviewChart, enabled: boolean) {
  const groups = new Map<number, ScrollSpan[]>();
  if (enabled) {
    for (const span of chart.scrolls) {
      if (!groups.has(span.profile)) groups.set(span.profile, []);
      groups.get(span.profile)!.push(span);
    }
  }
  const base = makeCurve(chart, groups.get(0) ?? [], 0);
  const local = new Map<number, ScrollCurve>();
  if (enabled) {
    for (const area of chart.scrollAreas) {
      if (area.profile && !local.has(area.profile)) {
        local.set(area.profile, makeCurve(chart, groups.get(area.profile) ?? [], local.size + 1));
      }
    }
  }

  // SLA selects notes by their original footprint, independent of mirroring.
  // Its time window selects a profile, it doesn't clip that profile's motion.
  function forPoint(note: Point) {
    if (!local.size) return base;
    const tick = note.tick + chart.resolution / 768;
    let id = 0;
    for (const area of chart.scrollAreas) {
      if (area.profile > id && tick >= area.tick && tick < area.end &&
          note.lane >= area.lane && note.lane + note.width <= area.lane + area.width) id = area.profile;
    }
    return local.get(id) ?? base;
  }

  const curves = [base, ...local.values()];
  function horizon(now: number, range: number) {
    let end = base.horizon(now, range);
    for (let i = 1; i < curves.length; i++) end = Math.max(end, curves[i].horizon(now, range));
    return end;
  }

  // Keep the speed readout and rail cue on the same group. When only local
  // groups change, give a stop priority over another lane's acceleration.
  function displayCurve(time: number) {
    if (!local.size || base.speedAt(time) !== 1) return base;
    let selected = base;
    for (let i = 1; i < curves.length; i++) {
      const speed = curves[i].speedAt(time);
      if (Math.abs(speed) <= slowLimit) return curves[i];
      if (speed !== 1 && selected === base) selected = curves[i];
    }
    return selected;
  }

  return { base, curves, forPoint, horizon, displayCurve };
}
