import type { ChartRow, RawChart } from "./chartCodec";

type NoteKind = "TAP" | "EX" | "MINE" | "FLICK" | "HOLD" | "SLIDE" | "ACTION" | "CRUSH"
  | "AIR" | "AUL" | "AUR" | "ADW" | "ADL" | "ADR";

// Simple AIR and AIR HOLD have no Z field. Match the usual slide height.
const defaultAirHeight = 5;

export interface PreviewNote {
  tick: number;
  lane: number;
  width: number;
  kind: NoteKind;
  edge?: "head" | "tail";
  critical?: boolean;
  height?: number;
}

export interface PreviewPath {
  kind: "HOLD" | "SLIDE" | "ACTION" | "CRUSH" | "DECORATION";
  airColor?: string;
  height?: number;
  endHeight?: number;
  tick: number;
  lane: number;
  width: number;
  end: number;
  endLane: number;
  endWidth: number;
}

interface Tempo { tick: number; bpm: number; seconds: number }
interface Meter { tick: number; denominator: number; numerator: number }
export interface ScrollSpan {
  tick: number;
  end: number;
  profile: number;
  speed: number;
}
interface ScrollArea extends Pick<PreviewNote, "tick" | "lane" | "width"> {
  end: number;
  profile: number;
}
export interface Measure {
  start: number;
  end: number;
  beat: number;
  density: number;
}

export interface PreviewChart {
  total: number;
  resolution: number;
  finalTick: number;
  tempos: Tempo[];
  measures: Measure[];
  notes: PreviewNote[];
  paths: PreviewPath[];
  scrolls: ScrollSpan[];
  scrollChanges: ScrollSpan[];
  scrollAreas: ScrollArea[];
}

// First element strictly greater than the given value in a sorted sequence.
export function after(values: ArrayLike<number>, value: number) {
  let lo = 0, hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (values[mid] <= value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function elapsed(tempo: Tempo, tick: number, resolution: number) {
  return tempo.seconds + (tick - tempo.tick) * 240 / (resolution * tempo.bpm);
}

function tempoSegment(chart: PreviewChart, axis: "tick" | "seconds", position: number): Tempo {
  let lower = 0, upper = chart.tempos.length;
  while (lower + 1 < upper) {
    const mid = (lower + upper) >> 1;
    if (chart.tempos[mid][axis] <= position) lower = mid;
    else upper = mid;
  }
  return chart.tempos[lower];
}

export function tempoAt(chart: PreviewChart, tick: number): Tempo {
  return tempoSegment(chart, "tick", tick);
}

export function secondsAt(chart: PreviewChart, tick: number) {
  return elapsed(tempoAt(chart, tick), tick, chart.resolution);
}

export function tickAt(chart: PreviewChart, seconds: number): number {
  const tempo = tempoSegment(chart, "seconds", seconds);
  const tick = tempo.tick + (seconds - tempo.seconds) * chart.resolution * tempo.bpm / 240;
  // A time round trip must not move a bar boundary into the preceding column.
  const integral = Math.round(tick);
  return Math.max(0, Math.min(chart.finalTick, Math.abs(tick - integral) < 1e-6 ? integral : tick));
}

// C2S positions are in whole-note ticks, independent of the time signature.
// A change can cut a bar short. Zero-length MET rows mark the end of a chart.
function makeMeasures(meters: Meter[], finalTick: number, resolution: number) {
  const measures: Measure[] = [];
  meters.sort((a, b) => a.tick - b.tick);
  for (const [i, meter] of meters.entries()) {
    const limit = Math.min(meters[i + 1]?.tick ?? Infinity, finalTick);
    const beat = resolution / meter.denominator;
    const length = beat * meter.numerator;
    for (let n = 0; meter.tick + n * length < limit - 1e-6; n++) {
      if (measures.length >= 4096) throw new Error("谱面小节数量异常");
      measures.push({
        start: meter.tick + n * length,
        end: Math.min(meter.tick + (n + 1) * length, meters[i + 1]?.tick ?? Infinity),
        beat, density: 0,
      });
    }
  }
  return measures;
}

export function prepareChart(raw: RawChart): PreviewChart {
  const { resolution, total, finalTick } = raw;
  if (finalTick <= 0 || !resolution || !raw.bpmDef[0] || !raw.metDef[0] || !raw.metDef[1]) {
    throw new Error("谱面时间信息无效");
  }
  const bpms = new Map([[0, raw.bpmDef[0]]]);
  const meters: Meter[] = [{ tick: 0, denominator: raw.metDef[0], numerator: raw.metDef[1] }];
  const notes: PreviewNote[] = [];
  const paths: PreviewPath[] = [];
  const scrolls: ScrollSpan[] = [];
  const scrollAreas: ScrollArea[] = [];
  const endpoints = new Set<string>();
  const slideKey = (tick: number, lane: number, width: number, style = "SLD") => `${tick}/${lane}/${width}/${style}`;

  // Continuation segments can be interleaved with other slides or start at a visible node.
  for (const row of raw.rows) {
    if (isSlide(row)) endpoints.add(slideKey(row[1] + row[4], row[5], row[6], row[7]));
  }

  for (const row of raw.rows) {
    const [kind, tick] = row;
    // Decoration beyond the last judgment can already be on screen before it.
    if (tick > finalTick && !(kind === "ALD" && row[4] === 0)) continue;
    if (kind === "BPM") {
      if (row[2] > 0) bpms.set(tick, row[2]);
      continue;
    }
    if (kind === "MET") {
      if (row[2] && row[3]) meters.push({ tick, denominator: row[2], numerator: row[3] });
      continue;
    }
    if (kind === "SFL" || kind === "SLP") {
      if (row[2] > 0 && Number.isFinite(row[3])) {
        scrolls.push({ tick, end: tick + row[2], speed: row[3], profile: kind === "SLP" ? row[4] : 0 });
      }
      continue;
    }
    if (kind === "SLA") {
      scrollAreas.push({ tick, lane: row[2], width: row[3], end: tick + row[4], profile: row[5] });
      continue;
    }
    // DCM controls distance separately from scroll velocity.
    if (kind === "DCM") continue;
    const lane = row[2], width = row[3];
    const point = { tick, lane, width };
    if (isSlide(row)) {
      const end = tick + row[4], endLane = row[5], endWidth = row[6];
      paths.push({ ...point, kind: "SLIDE", end, endLane, endWidth });
      if (!endpoints.has(slideKey(tick, lane, width, row[7]))) {
        notes.push({ ...point, kind: "SLIDE", edge: "head", critical: kind === "SXC" || kind === "SXD" });
      }
      if (kind === "SLD" || kind === "SXD") {
        notes.push({ tick: end, lane: endLane, width: endWidth, kind: "SLIDE", edge: "tail" });
      }
    } else if (kind === "HLD" || kind === "HXD" || kind === "AHD" || kind === "AHX") {
      const hold = kind === "HLD" || kind === "HXD";
      const end = tick + (hold ? row[4] : row[5]);
      const family = hold ? "HOLD" : "ACTION";
      const height = hold ? undefined : defaultAirHeight;
      paths.push({ ...point, kind: family, end, endLane: lane, endWidth: width, height, endHeight: height });
      if (hold || (row[4] !== "AHD" && row[4] !== "AHX")) {
        notes.push({ ...point, kind: family, edge: "head", critical: kind === "HXD", height });
      }
      notes.push({ ...point, tick: end, kind: family, edge: "tail", height });
    } else if (kind === "ASC" || kind === "ASD" || kind === "ALD") {
      const end = tick + row[6], endLane = row[7], endWidth = row[8];
      const height = row[5], endHeight = row[9];
      // NON hides the connecting line, not the judgments along it.
      const airColor = row[10];
      if (airColor !== "NON") {
        const family = kind !== "ALD" ? "ACTION" : row[4] === 0 ? "DECORATION" : "CRUSH";
        paths.push({ ...point, kind: family, end, endLane, endWidth, airColor, height, endHeight });
      }
      if (kind === "ALD") {
        const spacing = row[4];
        if (spacing > 0 && row[6] / spacing > 4096) throw new Error("谱面间隔异常");
        for (let dt = 0; spacing > 0 && dt < row[6]; dt += spacing) {
          const fraction = dt / row[6];
          notes.push({ tick: tick + dt, lane: lane + (endLane - lane) * fraction,
            width: width + (endWidth - width) * fraction, height: height + (endHeight - height) * fraction, kind: "CRUSH" });
        }
      } else {
        if (!["ASC", "ASD", "AHD", "AHX"].includes(row[4])) notes.push({ ...point, kind: "ACTION", edge: "head", height });
        if (kind === "ASD") notes.push({ tick: end, lane: endLane, width: endWidth, kind: "ACTION", edge: "tail", height: endHeight });
      }
    } else if (kind === "TAP" || kind === "CHR" || kind === "MNE" || kind === "FLK") {
      const type = kind === "CHR" ? "EX" : kind === "MNE" ? "MINE" : kind === "FLK" ? "FLICK" : kind;
      notes.push({ ...point, kind: type });
    } else if (kind === "AIR" || kind === "AUL" || kind === "AUR" || kind === "ADW" || kind === "ADL" || kind === "ADR") {
      notes.push({ ...point, kind, height: defaultAirHeight });
    }
  }

  // The tick-zero command overrides BPM_DEF. Only real changes need cues.
  const tempos: Tempo[] = [];
  for (const [tick, bpm] of [...bpms].sort(([a], [b]) => a - b)) {
    const previous = tempos[tempos.length - 1];
    if (previous?.bpm === bpm) continue;
    tempos.push({ tick, bpm, seconds: previous ? elapsed(previous, tick, resolution) : 0 });
  }
  const measures = makeMeasures(meters, finalTick, resolution);
  notes.sort((a, b) => a.tick - b.tick);
  let bar = 0;
  for (const note of notes) {
    while (bar + 1 < measures.length && note.tick >= measures[bar + 1].start) bar++;
    measures[bar].density++;
  }
  // Some charts define extra profiles without assigning them to any lanes.
  const active = scrolls.filter(s => s.profile === 0 || scrollAreas.some(area => area.profile === s.profile));
  active.sort((a, b) => a.tick - b.tick);
  // The end tick may carry a playback effect but belongs to no navigable measure.
  const scrollChanges = active.filter(s => s.speed !== 1 && s.tick < finalTick);
  return { total, resolution, finalTick, tempos, measures, notes, paths,
    scrolls: active, scrollChanges, scrollAreas };
}

function isSlide(row: ChartRow): row is Extract<ChartRow, ["SLD" | "SLC" | "SXD" | "SXC", ...unknown[]]> {
  return row[0] === "SLD" || row[0] === "SLC" || row[0] === "SXD" || row[0] === "SXC";
}
