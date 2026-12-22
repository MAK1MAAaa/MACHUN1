import { roundRect } from "../core/exportCanvas";
import { after, approachTime, projectedDepth, wallDepth, type Playback } from "../core/chartPlayback";
import type { PreviewNote } from "../core/chartPreview";
import { airLineColor, airPath, flickStripe, noteColors, noteTone } from "./chartNoteColors";

type Brush = CanvasRenderingContext2D;

// Draw in a fixed coordinate space. Scale both layers in whole 16:9 blocks
// so resizing never changes the lane perspective or the shape of a note.
const w = 960, h = 540;

function fit(canvas: HTMLCanvasElement, blocks: number) {
  canvas.width = blocks * 16;
  canvas.height = blocks * 9;
  const g = canvas.getContext("2d")!;
  g.scale(canvas.width / w, canvas.height / h);
  return g;
}

function line(g: Brush, x: number, y: number, u: number, v: number, color: string | CanvasGradient, thickness = 1) {
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(u, v);
  g.strokeStyle = color;
  g.lineWidth = thickness;
  g.stroke();
}

function strip(g: Brush, x: number, y: number, a: number, u: number, v: number, b: number, fill: string | CanvasGradient) {
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(u, v);
  g.lineTo(u + b, v);
  g.lineTo(x + a, y);
  g.closePath();
  g.fillStyle = fill;
  g.fill();
}

function glow(g: Brush, x: number, y: number, w: number, h: number, color: string) {
  g.save();
  g.translate(x, y);
  g.scale(w, h);
  const shade = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  shade.addColorStop(0, color);
  shade.addColorStop(1, "transparent");
  g.fillStyle = shade;
  g.fillRect(-1, -1, 2, 2);
  g.restore();
}

function scenery(g: Brush, w: number, h: number, near: number, far: number, top: number, hit: number,
  wall: number, edge: number) {
  const mid = w / 2;
  const x = (lane: number) => mid + (lane - 8) * near / 16;
  const u = (lane: number) => mid + (lane - 8) * far / 16;
  g.fillStyle = "#090e22";
  g.fillRect(0, 0, w, h);
  glow(g, mid, top, near * 0.83, h * 0.98, "#353381");
  glow(g, mid, hit, near, h * 0.47, "#18417d");
  for (const sign of [-1, 1]) {
    for (let i = 1; i <= 10; i++) {
      const s = sign * (0.5 + i * 0.05);
      line(g, mid + s * far, top, mid + s * near, hit, i % 4 === 1 ? "#8594ff38" : "#94bcff14");
    }
    for (let i = 1; i < 16; i++) {
      const f = (i / 16) ** 2;
      const y = top + (hit - top) * f;
      const side = mid + sign * (far + (near - far) * f) / 2;
      line(g, side, y, side + near * sign * 0.24, y + h * 0.045 * f, "#8aa5ff19");
    }
  }
  const field = g.createLinearGradient(0, top, 0, hit);
  field.addColorStop(0, "#222652");
  field.addColorStop(0.35, "#171e3b");
  field.addColorStop(1, "#111b33");
  strip(g, x(0), hit, near, u(0), top, far, field);
  for (let i = 0; i <= 16; i++) {
    if (i === 0 || i === 8) strip(g, x(i), hit, near / 4, u(i), top, far / 4, "#a2bafa0b");
    line(g, x(i), hit, u(i), top, i % 4 ? "#91bcec21" : "#99c9fb80", i % 4 ? 0.8 : 1.3);
  }
  for (const i of [0, 16]) {
    const dir = i ? 1 : -1;
    line(g, x(i), hit, u(i), top, "#5e94ff48", 10);
    line(g, x(i) + dir * 5, hit, u(i) + dir * 2, top, "#9a94ff", 1.5);
    line(g, x(i), hit, u(i), top, "#c2e6ff", 1.6);
  }
  glow(g, mid, top, near * 0.58, h * 0.15, "#726cff8c");
  line(g, u(0), top, u(16), top, "#c5c6ffb8", 1.5);
  const lip = Math.min(22, (h - hit) * 0.68);
  for (let i = 0; i < 16; i++) {
    strip(g, x(i) + 1, hit, near / 16 - 2, x(i) + (i - 8) * 0.6 + 1, hit + lip, near / 16 - 1.4,
      i % 4 === 0 ? "#45517d" : "#323e66");
    line(g, x(i) + 2, hit + lip - 2, x(i + 1) - 2, hit + lip - 2, "#697db4", 1.3);
  }
  line(g, x(0) - 4, hit, x(16) + 4, hit, "#ff9a2945", 11);
  line(g, x(0) - 4, hit, x(16) + 4, hit, "#ffb534", 5);
  line(g, x(0) - 4, hit, x(16) + 4, hit, "#fff7d4", 2);

  if (!wall) return;
  const shade = g.createLinearGradient(0, 0, 0, edge);
  shade.addColorStop(0, "#0b1025");
  shade.addColorStop(1, "#222b50");
  const span = wall === 16 ? near + 28 : far + (near - far) * (edge - top) / (hit - top) + 14;
  strip(g, mid - span / 2, edge, span, u(0) - 7, top, far + 14, shade);
  line(g, mid - span / 2, edge, u(0) - 7, top, "#6375a8");
  line(g, mid + span / 2, edge, u(16) + 7, top, "#6375a8");
  line(g, mid - span / 2, edge, mid + span / 2, edge, "#101932", 6);
  line(g, mid - span / 2, edge - 2, mid + span / 2, edge - 2, "#b7ccff", 2);
  line(g, mid - 15, edge - 7, mid + 15, edge - 7, "#788acc", 2);
}

function drawChip(g: Brush, chips: ReturnType<typeof makeChipAtlas>, n: PreviewNote, x: number, y: number, width: number,
  size: number, mirror: boolean, lift: number) {
  const tone = noteTone(n);
  const color = noteColors[tone];
  const mid = x + width / 2;
  if (tone === "AIR" || tone === "DOWN") {
    const direction = (n.kind.endsWith("L") ? -1 : n.kind === "AUR" || n.kind === "ADR" ? 1 : 0) * (mirror ? -1 : 1);
    // The top of an elevated arrow meets the AIR path. Its body and stem
    // extend down towards the ground note at the same time and lane.
    const arrowSize = Math.max(size, Math.min(size * 1.6, lift * 0.32));
    const half = Math.min(size * (lift > 0 ? 2.4 : 2), width * 0.48);
    const center = mid + direction * size * 0.5;
    const arrowY = y - Math.max(size * 0.55 + arrowSize, lift - arrowSize);
    // A translucent stem keeps the arrow paired with its ground note.
    if (lift > 2 * arrowSize + size * 0.55) {
      const shade = g.createLinearGradient(0, arrowY, 0, y);
      shade.addColorStop(0, color + "72");
      shade.addColorStop(1, color + "12");
      strip(g, mid - half * 0.88, y - size / 2, half * 1.76, center - half, arrowY, half * 2, shade);
    }
    g.save();
    g.translate(center, arrowY);
    g.transform(1, 0, -direction * 0.5, (tone === "DOWN" ? -1 : 1) * arrowSize / size, 0, 0);
    g.beginPath();
    g.moveTo(-half, 0);
    g.lineTo(0, -size);
    g.lineTo(half, 0);
    g.lineTo(half, size * 0.92);
    g.lineTo(0, size * 0.03);
    g.lineTo(-half, size * 0.92);
    g.closePath();
    g.fillStyle = color;
    g.fill();
    g.lineJoin = "round";
    g.strokeStyle = "#fff"; g.lineWidth = size * 0.11; g.stroke();
    line(g, -half, 0, 0, -size, "#ffffff", size * 0.16);
    line(g, 0, -size, half, 0, "#ffffff", size * 0.16);
    g.restore();
    return;
  }
  const aspect = width / size;
  const index = aspect < 3 ? 0 : aspect < 6 ? 1 : aspect < 12 ? 2 : aspect < 24 ? 3 : 4;
  const srcWidth = chipWidths[index];
  const pad = width * 2 / srcWidth;
  g.drawImage(chips, chipOffsets[index], chipRows[tone] * 40, srcWidth + 4, 40,
    x - pad, y - lift - size * 2 / 3, width + 2 * pad, size * 4 / 3);
}

// Cache the glossy surfaces at five aspect ratios. Perspective still sets
// the exact on-screen extents. AIR arrows are drawn separately for mirroring.
const chipRows = { TAP: 0, EX: 1, HOLD: 2, SLIDE: 3, FLICK: 4, CRUSH: 5, ACTION: 6, MINE: 7 };
const chipWidths = [64, 128, 256, 512, 1024];
const chipOffsets = chipWidths.map((_, i) => chipWidths.slice(0, i).reduce((sum, width) => sum + width + 4, 0));
let chipAtlas: HTMLCanvasElement | undefined;

function makeChipAtlas() {
  const canvas = document.createElement("canvas");
  canvas.width = chipOffsets[chipOffsets.length - 1] + chipWidths[chipWidths.length - 1] + 4;
  canvas.height = Object.keys(chipRows).length * 40;
  const g = canvas.getContext("2d")!;
  const gloss = g.createLinearGradient(0, 0, 0, 1);
  gloss.addColorStop(0, "#ffffff66");
  gloss.addColorStop(0.19, "#ffffffed");
  gloss.addColorStop(0.32, "#ffffff42");
  gloss.addColorStop(0.5, "#ffffff00");
  gloss.addColorStop(0.75, "#2b070900");
  gloss.addColorStop(1, "#2b0709a8");
  for (const tone of Object.keys(chipRows) as (keyof typeof chipRows)[]) {
    chipWidths.forEach((width, i) => {
      paintSurface(g, gloss, tone, chipOffsets[i] + 2, chipRows[tone] * 40 + 20, width);
    });
  }
  return canvas;
}

function paintSurface(g: Brush, gloss: CanvasGradient, tone: keyof typeof chipRows, x: number, y: number, width: number) {
  const size = 30, mid = x + width / 2, color = noteColors[tone];
  const height = tone === "CRUSH" || tone === "ACTION" ? size * 0.62 : size;
  const top = y - height / 2;
  const rim = Math.max(1, height * 0.075);
  g.beginPath();
  roundRect(g, x + rim, top, width - 2 * rim, height, height * 0.25);
  g.lineWidth = rim * 3;
  g.strokeStyle = "#06091bbf";
  g.stroke();
  g.fillStyle = color;
  g.fill();
  // Project the same highlight over each chip, including small distant notes.
  g.save();
  g.translate(0, top);
  g.scale(1, height);
  g.fillStyle = gloss;
  g.fill();
  g.restore();
  g.lineWidth = rim;
  g.strokeStyle = tone === "CRUSH" ? "#fff" : "#ffffffcc";
  g.stroke();
  if (tone === "FLICK") {
    line(g, x + 2, y, x + width - 2, y, "#109dc4", height * 0.5);
    line(g, x + 2, y, x + width - 2, y, flickStripe, height * 0.31);
    line(g, x + 3, y, x + width - 3, y, "#e3ffff", height * 0.1);
  } else if (tone === "MINE") {
    for (let k = -1; k <= 1; k++) {
      const dx = mid + k * Math.min(width / 4, size);
      line(g, dx - size / 6, y + size * 0.33, dx + size / 6, y - size * 0.33, "#202331", 1.5);
    }
  }
}

function track(lane: number, width: number, mirror: boolean) {
  return mirror ? 8 - lane - width : lane - 8;
}

const pathLayer = { DECORATION: 0, HOLD: 1, SLIDE: 1, ACTION: 2, CRUSH: 2 };

// An arrow and an ACTION tail or CRUSH can share a lane and height on the
// same tick. Leave the bar on its path and place the arrow just below it.
function stackedArrows(notes: PreviewNote[]) {
  const stacked = new Set<PreviewNote>();
  const isBar = (n: PreviewNote) => n.kind === "CRUSH" || (n.kind === "ACTION" && n.edge === "tail");
  let first = 0;
  for (let i = 0; i < notes.length; i++) {
    const arrow = notes[i];
    if (notes[first].tick !== arrow.tick) first = i;
    if (arrow.height === undefined || isBar(arrow)) continue;
    const center = arrow.lane + arrow.width / 2;
    for (let j = first; j < notes.length && notes[j].tick === arrow.tick; j++) {
      const bar = notes[j];
      if (isBar(bar) && bar.height !== undefined && Math.abs(bar.height - arrow.height) < 1.5 &&
          bar.lane <= center && center <= bar.lane + bar.width) {
        stacked.add(arrow);
        break;
      }
    }
  }
  return stacked;
}

export function createPlayfield(back: HTMLCanvasElement, canvas: HTMLCanvasElement, data: Playback, wall: number) {
  const blocks = Math.max(40, Math.round(canvas.clientWidth * Math.min(2, window.devicePixelRatio || 1) / 16));
  const g = fit(canvas, blocks);
  const near = w * 0.81, ratio = 0.30;
  const far = near * ratio, mid = w / 2;
  const top = h * 0.065, hit = h - 40;
  const unit = (depth: number) => (near - (near - far) * depth) / 16;
  const y = (depth: number) => hit - depth * (hit - top);
  const edge = wall === 16 ? h : y(projectedDepth(wallDepth(wall), ratio)) - (wall === 15 ? 5 : 0);
  // Standard AIR (level 5) sits about a quarter screen above judgment.
  // Leave room for the arrow to emerge even under a very low lane cover.
  const nearAir = Math.min(h * 0.25, Math.max(0, hit - edge) * 0.7);
  const farAir = Math.min(nearAir * ratio, top - 6);
  function airLift(height: number, depth: number) {
    // Level 1 is on the ground. Roll off unusually tall effects (up to 99).
    const levels = height <= 9 ? height - 1 : 8 + 5 * (height - 9) / (height - 4);
    return levels / 4 * (nearAir + (farAir - nearAir) * depth);
  }
  scenery(fit(back, blocks), w, h, near, far, top, hit, wall, edge);
  const size = 22;
  const { notes, noteTimes, paths, starts, ends, through, beats, downbeats } = data;
  const stacked = stackedArrows(notes);
  const { profiles, noteCurves, beatPositions, notePositions, startPositions, endPositions } = data;
  const origins = new Float64Array(profiles.curves.length);
  const chips = chipAtlas ??= makeChipAtlas();
  const slide = g.createLinearGradient(0, top, 0, hit);
  slide.addColorStop(0, "#4187ffac");
  slide.addColorStop(0.45, "#55eaffde");
  slide.addColorStop(1, "#97faffed");
  const hold = g.createLinearGradient(0, top, 0, hit);
  hold.addColorStop(0, "#ff9c17c2");
  hold.addColorStop(0.5, "#ffe949e0");
  hold.addColorStop(1, "#fff878ef");
  const crush = g.createLinearGradient(0, top, 0, hit);
  crush.addColorStop(0, "#ff72e0");
  crush.addColorStop(0.33, "#8e7aff");
  crush.addColorStop(0.66, "#65e9ff");
  crush.addColorStop(1, "#f8ff88");

  function paintNotes(now: number, speed: number, mirror: boolean, airHeight: boolean) {
    const travel = approachTime(speed);
    const range = travel * wallDepth(wall);
    const until = profiles.horizon(now, range);
    for (let i = 0; i < origins.length; i++) origins[i] = profiles.curves[i].position(now);
    let lastBeatY = -Infinity;
    for (let i = after(beats, now); i < beats.length && beats[i] <= until; i++) {
      const distance = beatPositions[i] - origins[0];
      if (distance <= 0 || distance > range) continue;
      const depth = projectedDepth(distance / travel, ratio), py = y(depth);
      // A stopped section can project dozens of beats onto the same pixels.
      if (Math.abs(py - lastBeatY) < 2.5) continue;
      lastBeatY = py;
      const extent = unit(depth) * 8;
      line(g, mid - extent, py, mid + extent, py, downbeats[i] ? "#c5deff8c" : "#add1ff38", downbeats[i] ? 1.7 : 1);
    }

    const firstPath = after(through, now);
    const firstNote = after(noteTimes, now - 0.00001), lastNote = after(noteTimes, until);
    // Non-scoring artwork stays behind all playable notes.
    for (let layer = 0; layer < 3; layer++) {
      for (let i = firstPath; i < paths.length && starts[i] <= until; i++) {
        const p = paths[i];
        if (ends[i] <= now || ends[i] <= starts[i] || pathLayer[p.kind] !== layer) continue;
        const from = Math.max(starts[i], now);
        const start = starts[i] <= now ? 0 : startPositions[i] - origins[p.fromCurve.index];
        const end = endPositions[i] - origins[p.toCurve.index];
        if (Math.min(start, end) > range || Math.max(start, end) < 0) continue;
        // Clip in scroll space, preserving the original time-based lane at
        // the judgment line. A stopped ribbon can have equal endpoints.
        const nearEnd = Math.min(range, Math.max(0, start));
        const farEnd = Math.min(range, Math.max(0, end));
        const head = (from - starts[i]) / (ends[i] - starts[i]);
        const a = start === end ? head : head + (1 - head) * (nearEnd - start) / (end - start);
        const b = start === end ? 1 : head + (1 - head) * (farEnd - start) / (end - start);
        const d0 = projectedDepth(nearEnd / travel, ratio);
        const d1 = projectedDepth(farEnd / travel, ratio);
        const u = unit(d0), v = unit(d1);
        const lane = track(p.lane, p.width, mirror), delta = track(p.endLane, p.endWidth, mirror) - lane;
        const x0 = mid + (lane + delta * a) * u, x1 = mid + (lane + delta * b) * v;
        const w0 = (p.width + (p.endWidth - p.width) * a) * u, w1 = (p.width + (p.endWidth - p.width) * b) * v;
        const y0 = y(d0), y1 = y(d1);
        if (p.height !== undefined && p.endHeight !== undefined) {
          const dz = p.endHeight - p.height;
          const z0 = airHeight ? airLift(p.height + dz * a, d0) : 0;
          const z1 = airHeight ? airLift(p.height + dz * b, d1) : 0;
          const cx0 = x0 + w0 / 2, cx1 = x1 + w1 / 2;
          const color = airLineColor(p);
          const decoration = p.kind === "DECORATION";
          const thickness = (u + v) * (decoration ? 0.053 : 0.14);
          // Rounded colored ends would cover the preceding segment's white core.
          if (decoration) g.lineCap = "round";
          line(g, cx0, y0 - z0, cx1, y1 - z1, color ?? (p.kind === "CRUSH" ? crush : airPath), thickness);
          if (!color) line(g, cx0, y0 - z0, cx1, y1 - z1, "#ffffffe0", thickness * 0.22);
          if (decoration) g.lineCap = "butt";
        } else {
          const isHold = p.kind === "HOLD";
          strip(g, x0, y0 + 0.4, w0, x1, y1 - 0.4, w1, isHold ? hold : slide);
          const border = isHold ? "#ffb82e" : "#47a2ff";
          line(g, x0, y0, x1, y1, border, 2);
          line(g, x0 + w0, y0, x1 + w1, y1, border, 2);
          if (!isHold) {
            line(g, x0 + w0 / 2, y0, x1 + w1 / 2, y1, "#0d9cfa", 5);
            line(g, x0 + w0 / 2, y0, x1 + w1 / 2, y1, "#d6ffff", 2.3);
          }
        }
      }
      if (layer === 0) continue;
      for (let i = lastNote - 1; i >= firstNote; i--) {
        const n = notes[i];
        if ((n.height !== undefined) !== (layer === 2)) continue;
        const distance = notePositions[i] - origins[noteCurves[i].index];
        if (distance < -1e-7 || distance > range) continue;
        const d = projectedDepth(Math.max(0, distance) / travel, ratio), u = unit(d);
        const chipSize = size * (1 - d * 0.54);
        let lift = airHeight && n.height !== undefined ? airLift(n.height, d) : 0;
        if (lift && stacked.has(n)) lift = Math.max(0, lift - chipSize * 0.65);
        drawChip(g, chips, n, mid + track(n.lane, n.width, mirror) * u, y(d), n.width * u, chipSize, mirror, lift);
      }
    }
  }

  return function paint(now: number, speed: number, mirror: boolean, airHeight: boolean) {
    g.clearRect(0, 0, w, h);
    if (wall >= 15 || !near) return;
    g.save();
    if (wall) {
      g.beginPath(); g.rect(0, edge + 3, w, h); g.clip();
    }
    if (now < data.duration) paintNotes(now, speed, mirror, airHeight);
    g.restore();
  };
}
