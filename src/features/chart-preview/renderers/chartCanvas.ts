import { roundRect } from "../../../shared/canvas/paths";
import { formatSpeed } from "../engine/chartScroll";
import { chartIntervals } from "../engine/chartIntervals";
import { after, secondsAt, type PreviewChart, type PreviewNote, type PreviewPath } from "../engine/chartPreview";
import { airLineColor, airPath, blackLineRim, flickStripe, noteColors, noteTone } from "./chartNoteColors";

export interface ScoreView {
  first: number;
  columns: number;
  bars: number;
  mirror: boolean;
  intervals?: boolean;
  scroll?: boolean;
  bpm?: boolean;
  cursorTick?: number;
}

export interface NoteHit {
  x: number;
  y: number;
  width: number;
  tick: number;
  label: string;
  lane: number;
  lanes: number;
}

export function clock(seconds: number, precise = false) {
  const cs = Math.round(seconds * 100);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(Math.floor(cs / 6000))}:${pad(Math.floor(cs / 100) % 60)}${precise ? "." + pad(cs % 100) : ""}`;
}

export function noteAt(hits: NoteHit[], chart: PreviewChart, x: number, y: number) {
  let picked: NoteHit | undefined;
  let distance = 10;
  for (const hit of hits) {
    const dy = Math.abs(y - hit.y);
    if (x >= hit.x - 2 && x <= hit.x + hit.width + 2 && dy < distance) {
      picked = hit;
      distance = dy;
    }
  }
  if (!picked) return;
  const from = Math.max(1, Math.floor(picked.lane) + 1);
  const to = Math.min(16, Math.ceil(picked.lane + picked.lanes));
  return `${picked.label} · ${clock(secondsAt(chart, picked.tick), true)} · ${from === to ? from : from + "–" + to} 轨`;
}

function begin(canvas: HTMLCanvasElement) {
  const g = canvas.getContext("2d")!;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  const scale = Math.min(3, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(w * scale)) canvas.width = Math.round(w * scale);
  if (canvas.height !== Math.round(h * scale)) canvas.height = Math.round(h * scale);
  g.setTransform(scale, 0, 0, scale, 0, 0);
  g.clearRect(0, 0, w, h);
  return { g, w, h };
}

export function paintTimeline(canvas: HTMLCanvasElement, chart: PreviewChart, view: ScoreView) {
  const { g, w, h } = begin(canvas);
  if (!w || !h) return;
  const { measures } = chart;
  const max = Math.max(1, ...measures.map(bar => bar.density));
  const dx = w / measures.length;
  const count = Math.min(measures.length, view.bars * view.columns);
  const left = view.first * dx, right = left + count * dx;
  const width = Math.max(5, right - left);
  g.fillStyle = "#e8ebff";
  g.strokeStyle = "#6556f5";
  g.lineWidth = 1.5;
  g.beginPath();
  roundRect(g, Math.max(1, Math.min(left, w - width - 1)), 2, width, h - 4, 4);
  g.fill();
  g.stroke();
  measures.forEach((bar, i) => {
    const height = 1.5 + Math.sqrt(bar.density / max) * (h - 15);
    g.fillStyle = i >= view.first && i < view.first + count ? "#5144ec" : "#bcc9e2";
    const size = Math.min(6, Math.max(0.7, dx * 0.68));
    g.beginPath();
    roundRect(g, i * dx + (dx - size) / 2, (h - height) / 2, size, height, 1.6);
    g.fill();
  });
  if (!view.bpm && !view.scroll && view.cursorTick === undefined) return;
  // Every measure occupies the same width, even across meter changes.
  const starts = measures.map(m => m.start);
  const xAt = (tick: number) => {
    const bar = after(starts, tick) - 1;
    const { start, end } = measures[bar];
    return (bar + (tick - start) / (end - start)) * dx;
  };
  if (view.cursorTick !== undefined) {
    const x = Math.max(2, Math.min(w - 2, xAt(view.cursorTick)));
    line(g, x, 7, x, h - 7, "#fff", 4);
    line(g, x, 7, x, h - 7, "#c45406", 2);
  }
  if (view.bpm) {
    g.fillStyle = "#008777";
    for (const tempo of chart.tempos) {
      if (!tempo.tick || tempo.tick >= chart.finalTick) continue;
      g.fillRect(Math.min(w - 2, xAt(tempo.tick)), 1, 2, 5);
    }
  }
  if (view.scroll && chart.scrollChanges.length) {
    // Multiple lane profiles and very short changes can share a pixel. Keep
    // stops and reversals legible even when other profiles are moving.
    const colors = ["", "#d97706", "#0284c7", "#e03460"];
    const pixels = new Uint8Array(w);
    for (const span of chart.scrollChanges) {
      const from = Math.min(w - 1, Math.round(xAt(span.tick)));
      const to = Math.max(from + 1, Math.round(xAt(Math.min(span.end, chart.finalTick))));
      const tone = span.speed <= 0 ? 3 : span.speed > 1 ? 1 : 2;
      for (let i = from; i < to; i++) pixels[i] = Math.max(pixels[i], tone);
    }
    for (let x = 0; x < w;) {
      const tone = pixels[x], start = x++;
      while (x < w && pixels[x] === tone) x++;
      if (!tone) continue;
      g.fillStyle = colors[tone];
      g.fillRect(start, h - 6, x - start, 5);
    }
  }
}

function line(g: CanvasRenderingContext2D, x: number, y: number, u: number, v: number, color: string, width = 1) {
  g.strokeStyle = color;
  g.lineWidth = width;
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(u, v);
  g.stroke();
}

function ribbon(g: CanvasRenderingContext2D, p: PreviewPath, unit: number, x: number, y: number, u: number, v: number) {
  if (p.kind === "ACTION" || p.kind === "CRUSH" || p.kind === "DECORATION") {
    const start = x + unit * p.width / 2, finish = u + unit * p.endWidth / 2;
    const color = airLineColor(p);
    if (p.kind === "DECORATION" && color) {
      g.lineCap = "round";
      const width = Math.max(1.4, unit * 0.25);
      if (p.airColor === "BLK") line(g, start, y, finish, v, blackLineRim, width + 1.4);
      line(g, start, y, finish, v, color, width);
      g.lineCap = "butt";
      return;
    }
    line(g, start, y, finish, v, color ?? (p.kind === "CRUSH" ? noteColors.CRUSH : airPath), unit * (p.kind === "CRUSH" ? 0.44 : 0.68));
    if (!color) line(g, start, y, finish, v, "#fee4ffcc", 1.2);
    return;
  }
  const hold = p.kind === "HOLD";
  const right = x + unit * p.width - 1, endRight = u + unit * p.endWidth - 1;
  g.beginPath();
  g.moveTo(x + 1, y + 0.2);
  g.lineTo(u + 1, v - 0.2);
  g.lineTo(endRight, v - 0.2);
  g.lineTo(right, y + 0.2);
  g.closePath();
  g.fillStyle = hold ? "#ffd52fd4" : "#36bcf5bc";
  g.fill();
  const stroke = hold ? "#ffec87" : "#75eeff";
  line(g, x + 1, y, u + 1, v, stroke);
  line(g, right, y, endRight, v, stroke);
  if (!hold) line(g, (x + right + 1) / 2, y, (u + endRight + 1) / 2, v, "#88eaff", 1.6);
}

function drawNote(g: CanvasRenderingContext2D, note: PreviewNote, x: number, y: number, width: number,
  size: number, mirror: boolean): { label: string; y: number } {
  const { kind, edge, critical } = note;
  const tone = noteTone(note);
  const mid = x + width / 2;
  if (tone === "AIR" || tone === "DOWN") {
    const down = tone === "DOWN";
    const direction = (kind.endsWith("L") ? -1 : kind.endsWith("R") && kind !== "AIR" ? 1 : 0) * (mirror ? -1 : 1);
    const h = Math.max(8, Math.min(size * 1.55, 15)), half = Math.min(width * 0.4, h * 1.35);
    const base = y - size * 0.5 - 1;
    g.save();
    g.translate(mid, base - h / 2);
    g.transform(1, 0, -direction * 0.48, down ? -1 : 1, direction * h * 0.3, 0);
    g.beginPath();
    g.moveTo(-half, h / 2);
    g.lineTo(-half, 0);
    g.lineTo(0, -h / 2);
    g.lineTo(half, 0);
    g.lineTo(half, h / 2);
    g.lineTo(0, h * 0.13);
    g.closePath();
    g.fillStyle = noteColors[tone];
    g.fill();
    line(g, -half, 0, 0, -h / 2, "#fff", 1.15);
    line(g, 0, -h / 2, half, 0, "#fff", 1.15);
    g.restore();
    const arrows = down ? ["↙", "↓", "↘"] : ["↖", "↑", "↗"];
    return { label: kind === "ACTION" ? "AIR ACTION" : "AIR " + arrows[direction + 1], y: base - h / 2 };
  }

  const air = kind === "ACTION" || kind === "CRUSH";
  const height = air ? Math.min(4, size * 0.65) : size;
  const top = y - height / 2;
  g.beginPath();
  roundRect(g, x + 0.65, top, Math.max(1, width - 1.3), height, 1.7);
  g.fillStyle = noteColors[tone];
  g.fill();
  g.strokeStyle = "#0b1025";
  g.lineWidth = 1;
  g.stroke();
  line(g, x + 2, top + 1.3, x + width - 2, top + 1.3, "#ffffffdf", 1);
  if (kind === "FLICK") {
    line(g, x + 1, y, x + width - 1, y, "#0a86af", height * 0.53);
    line(g, x + 1, y, x + width - 1, y, flickStripe, height * 0.32);
  } else if (kind === "MINE") {
    for (let i = -1; i <= 1; i++) {
      const cx = mid + i * Math.min(5, width / 4);
      line(g, cx - 1, y + height * 0.28, cx + 1, y - height * 0.27, "#6044a6", 1.5);
    }
  } else if (edge === "head" && !air) {
    line(g, x + 3, y + 0.6, x + width - 3, y + 0.6, "#ffffffcf", 1.3);
  }
  return { label: (critical ? "EX " : "") + (air ? "AIR " : "") + kind, y };
}

// Reserve label positions per gutter, including the existing bar numbers.
// Dense changes still retain their colored rails when text would collide.
function paintRail(
  g: CanvasRenderingContext2D, x: number, top: number, bottom: number, gutter: number,
  label: string, color: string, occupied: number[], local = false,
) {
  const mid = (top + bottom) / 2;
  const side = g.textAlign === "right" ? -1 : 1;
  const rail = x + side * 2;
  const inset = Math.min(1, (bottom - top) / 4);
  if (local) g.setLineDash([3, 2]);
  line(g, rail, top + inset, rail, bottom - inset, color, 1.75);
  if (local) g.setLineDash([]);
  const labelY = [mid, mid + 12, mid - 12].find(pos =>
    pos >= top && pos <= bottom && occupied.every(other => Math.abs(pos - other) >= 12));
  if (labelY === undefined) return;
  g.fillStyle = color;
  g.fillText(label, x + side * 5, labelY, gutter - 5);
  occupied.push(labelY);
}

function paintTempos(
  g: CanvasRenderingContext2D, chart: PreviewChart, start: number, end: number,
  y: (tick: number) => number, x: number, width: number, right: number, occupied: number[],
) {
  const edge = x + width;
  for (const [i, tempo] of chart.tempos.entries()) {
    if (tempo.tick < start) continue;
    if (tempo.tick >= end) break;
    const py = y(tempo.tick);
    line(g, x, py, edge, py, "#53e9c285", 1.3);
    line(g, edge - 3, py, edge + 4, py, "#74f4d1", 2);
    if (occupied.some(other => Math.abs(py - other) < 12)) continue;
    g.fillStyle = "#74f4d1";
    g.fillText(String(tempo.bpm), edge + 6, py, right - 7);
    occupied.push(py);
    // Leave room for the next number during rapid ramps.
    const next = chart.tempos[i + 1];
    if (!next || next.tick >= end || py - y(next.tick) >= 23) {
      g.save();
      g.font = 'bold 8px "JetBrains Mono", monospace';
      g.fillText("BPM", edge + 6, py - 10);
      g.restore();
      occupied.push(py - 10);
    }
  }
}

export function paintScore(canvas: HTMLCanvasElement, chart: PreviewChart, view: ScoreView): NoteHit[] {
  const { g, w, h } = begin(canvas);
  const { first, bars, columns, mirror, cursorTick } = view;
  const hits: NoteHit[] = [];
  if (w < 40 || h < 40) return hits;
  const padding = w < 450 ? 5 : 10, column = (w - 2 * padding) / columns;
  const baseGutter = Math.max(23, Math.min(column * 0.16, 36));
  const gutter = view.intervals ? Math.max(column < 160 ? 28 : 31, baseGutter) : baseGutter;
  const scrolls = view.scroll ? chart.scrollChanges : [];
  const right = view.bpm || scrolls.length ? Math.max(view.bpm ? 32 : 26, baseGutter + 2) : column < 170 ? 6 : 10;
  const width = column - gutter - right;
  const unit = width / 16, bottom = h - 17;
  const laneX = (lane: number, lanes: number) => mirror ? 16 - lane - lanes : lane;
  const runs = view.intervals ? chartIntervals(chart) : [];
  g.textAlign = "right";
  g.textBaseline = "middle";
  g.font = `bold ${column < 160 ? 9 : 10.5}px "JetBrains Mono", monospace`;
  for (let i = 0; i < columns; i++) {
    const offset = first + i * bars, section = chart.measures.slice(offset, offset + bars);
    if (!section.length) break;
    const x = padding + column * i + gutter;
    const start = section[0].start, end = section[section.length - 1].end;
    const scale = (h - 34) / (end - start);
    const y = (tick: number) => bottom - (tick - start) * scale;
    const size = Math.min(10, Math.max(4, (h - 34) / bars / 19));
    g.fillStyle = "#1f2c49";
    g.fillRect(x, 0, width, h);
    for (let lane = 0; lane <= 16; lane++) {
      const lx = x + lane * unit;
      if (lane === 0 || lane === 8) {
        g.fillStyle = "#090f232c";
        g.fillRect(lx, 0, 4 * unit, h);
      }
      line(g, lx, 0, lx, h, lane % 4 === 0 ? "#8ca5d14f" : "#8398bb21");
    }
    const barLabels: number[] = [];
    const edge = (tick: number, bar: number) => {
      barLabels.push(y(tick));
      line(g, x - 4, y(tick), x + width, y(tick), "#a9cae995", 1.15);
      g.fillStyle = "#b8cae1";
      g.fillText(String(bar).padStart(2, "0"), x - 6, y(tick), gutter - 6);
    };
    section.forEach((m, index) => {
      const stride = m.beat * scale > 30 ? m.beat / 2 : m.beat;
      if (m.beat * scale >= 3) {
        for (let t = m.start + stride; t < m.end - 1e-6; t += stride) {
          line(g, x, y(t), x + width, y(t), Math.abs((t - m.start) % m.beat) < 1e-6 ? "#94adcf55" : "#7f98c12d", 0.75);
        }
      }
      if ((m.end - m.start) * scale >= 12 || index === 0) edge(m.start, offset + index);
    });
    edge(end, offset + section.length);
    for (const run of runs) {
      if (run.end <= start) continue;
      if (run.start >= end) break;
      paintRail(g, x, y(Math.min(end, run.end)), y(Math.max(start, run.start)),
        gutter, run.label, run.color, barLabels);
    }
    if (view.bpm || scrolls.length) {
      const rightLabels: number[] = [];
      g.textAlign = "left";
      if (view.bpm) paintTempos(g, chart, start, end, y, x, width, right, rightLabels);
      for (const segment of scrolls) {
        if (segment.end <= start) continue;
        if (segment.tick >= end) break;
        const color = segment.speed <= 0 ? "#ff91ab" : segment.speed > 1 ? "#ffcf75" : "#74deff";
        paintRail(g, x + width, y(Math.min(end, segment.end)), y(Math.max(start, segment.tick)),
          right - 2, formatSpeed(segment.speed), color, rightLabels, segment.profile !== 0);
      }
      g.textAlign = "right";
    }
    g.save();
    g.beginPath();
    g.rect(x - 0.5, 0, width + 1, h);
    g.clip();
    const lo = start - 20 / scale, hi = end + 20 / scale;
    // Include both ends of any path that intersects the viewport. Clipping preserves its slope at page breaks.
    const paths = chart.paths.filter(p => p.tick < hi && p.end >= lo);
    const notes = chart.notes.filter(n => n.tick < hi && n.tick >= lo);
    function path(p: PreviewPath) {
      ribbon(g, p, unit, x + laneX(p.lane, p.width) * unit, y(p.tick),
        x + laneX(p.endLane, p.endWidth) * unit, y(p.end));
    }
    function mark(n: PreviewNote) {
      const lane = laneX(n.lane, n.width);
      if (lane + n.width <= 0 || lane >= 16) return;
      const left = x + lane * unit, widthPx = n.width * unit;
      const block = drawNote(g, n, left, y(n.tick), widthPx, size, mirror);
      const clipped = Math.max(x, left);
      hits.push({ ...block, x: clipped, width: Math.min(x + width, left + widthPx) - clipped,
        tick: n.tick, lane, lanes: n.width });
    }
    for (const p of paths) if (p.kind === "DECORATION") path(p);
    for (const p of paths) if (p.kind === "HOLD") path(p);
    for (const p of paths) if (p.kind === "SLIDE") path(p);
    // A shared bar line belongs to the next column, except at the last judgment.
    const cursorY = cursorTick !== undefined && cursorTick >= start - 1e-6 &&
      (cursorTick < end - 1e-6 || offset + section.length === chart.measures.length) ? y(cursorTick) : undefined;
    if (cursorY !== undefined) line(g, x, cursorY, x + width, cursorY, "#ffbb4a", 1.6);
    for (const n of notes) if (!n.kind.startsWith("A") && n.kind !== "CRUSH") mark(n);
    for (const p of paths) if (p.kind === "ACTION" || p.kind === "CRUSH") path(p);
    for (const n of notes) if (n.kind.startsWith("A") || n.kind === "CRUSH") mark(n);
    g.restore();
    if (cursorY !== undefined) {
      g.fillStyle = "#ffbb4a";
      for (const sign of [1, -1]) {
        const side = sign === 1 ? x : x + width;
        g.beginPath();
        g.moveTo(side, cursorY - 4);
        g.lineTo(side + sign * 5, cursorY);
        g.lineTo(side, cursorY + 4);
        g.closePath();
        g.fill();
      }
    }
    const shade = g.createLinearGradient(x, 0, x, h);
    shade.addColorStop(0, "#10162ac9");
    shade.addColorStop(12 / h, "#10162a00");
    shade.addColorStop(1 - 12 / h, "#10162a00");
    shade.addColorStop(1, "#10162ac9");
    g.fillStyle = shade;
    g.fillRect(x, 0, width, h);
  }
  return hits;
}
