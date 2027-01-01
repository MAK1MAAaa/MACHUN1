import { roundRect } from "../../../shared/canvas/paths";
import { after, approachTime, projectedDepth, wallDepth, type Playback } from "../engine/chartPlayback";
import type { PreviewNote } from "../engine/chartPreview";
import { airLineColor, airPath, blackLineRim, flickStripe, noteColors, noteTone } from "./chartNoteColors";

type Brush = CanvasRenderingContext2D;

export interface PlayfieldSettings {
  wall: number;
  brightness: number;
  divisions: 0 | 2 | 4 | 8 | 16;
}

// Both layers share a 16:9 pixel grid. Limit supersampling on high-DPI screens
// and keep up to 1080p at native size on larger displays.
const w = 960, h = 540, mid = w / 2;

function playfieldBlocks(width: number, pixelRatio: number) {
  const pixels = Math.min(width * Math.min(2, pixelRatio), Math.max(1600, width), 1920);
  return Math.max(40, Math.round(pixels / 16));
}

function fit(g: Brush, blocks: number) {
  const canvas = g.canvas;
  // Assigning either dimension clears the surface even when the size is unchanged.
  if (canvas.width !== blocks * 16) canvas.width = blocks * 16;
  if (canvas.height !== blocks * 9) canvas.height = blocks * 9;
  g.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
}

function stroke(g: Brush, color: string | CanvasGradient, thickness: number) {
  g.strokeStyle = color;
  g.lineWidth = thickness;
  g.stroke();
}

function line(g: Brush, x: number, y: number, u: number, v: number, color: string | CanvasGradient, thickness = 1) {
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(u, v);
  stroke(g, color, thickness);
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

// Short strokes form detailed pictures, sometimes parallel to the judgment
// line. Keep their round joins and taper longer strokes across the field.
function drawDecoration(g: Brush, x: number, y: number, unit: number,
  endX: number, endY: number, endUnit: number, color: string, black: boolean) {
  const radius = black ? 0.086 : 0.105;
  const r = unit * radius, endR = endUnit * radius;
  if (!black && Math.abs(r - endR) < 0.1) {
    line(g, x, y, endX, endY, color, r + endR);
    return;
  }
  const dx = endX - x, dy = endY - y;
  const length = Math.sqrt(dx * dx + dy * dy);
  if (!length) return;
  // Keep the silver border on the sides only. Outlined end caps would
  // leave a pale ring at every joint in a continuous black line.
  if (black) {
    const nx = -dy / length, ny = dx / length;
    const a = r + Math.max(0.48, unit * 0.026), b = endR + Math.max(0.48, endUnit * 0.026);
    g.beginPath();
    g.moveTo(x + nx * a, y + ny * a);
    g.lineTo(endX + nx * b, endY + ny * b);
    g.lineTo(endX - nx * b, endY - ny * b);
    g.lineTo(x - nx * a, y - ny * a);
    g.closePath();
    g.fillStyle = blackLineRim;
    g.fill();
  }
  const angle = Math.atan2(dx, -dy);
  g.beginPath();
  g.arc(x, y, r, angle, angle + Math.PI);
  g.arc(endX, endY, endR, angle + Math.PI, angle + 2 * Math.PI);
  g.closePath();
  g.fillStyle = color;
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

function scenery(g: Brush, near: number, far: number, top: number, hit: number, edge: number,
  { wall, brightness, divisions }: PlayfieldSettings) {
  // Extend the same vanishing lines past judgment, without extending note travel.
  const widthAt = (y: number) => far + (near - far) * (y - top) / (hit - top);
  const bottom = widthAt(h);
  g.fillStyle = "#090e22";
  g.fillRect(0, 0, w, h);
  glow(g, mid, top, w * 0.59, h * 0.82, "#5145ae");
  glow(g, mid, hit, w * 0.72, h * 0.5, "#175198");
  for (const sign of [-1, 1]) {
    for (let i = 1; i <= 8; i++) {
      const s = sign * (0.5 + i * 0.075);
      line(g, mid + s * far, top, mid + s * bottom, h, i % 4 === 1 ? "#99c6ff40" : "#94bcff14");
    }
    for (let i = 1; i < 14; i++) {
      const f = (i / 14) ** 2;
      const y = top + (h - top) * f;
      const side = mid + sign * widthAt(y) / 2;
      line(g, side, y, side + near * sign * 0.26, y + h * 0.045 * f, "#8aa5ff1c");
    }
  }
  glow(g, mid, top, w * 0.43, h * 0.13, "#908effbd");

  // Dim only the lane surface. Guides, rails and notes retain their contrast.
  const field = g.createLinearGradient(0, top, 0, h);
  field.addColorStop(0, "#30385b");
  field.addColorStop(0.32, "#20283e");
  field.addColorStop(0.8, "#151e32");
  field.addColorStop(1, "#0a1022");
  const left = mid - bottom / 2, start = mid - far / 2;
  const margin = 1 / 16;
  strip(g, left - bottom * margin, h, bottom * (1 + 2 * margin), start - far * margin, top, far * (1 + 2 * margin), "#050716e6");
  strip(g, left, h, bottom, start, top, far, field);
  if (brightness < 0) strip(g, left, h, bottom, start, top, far, `rgba(0,0,0,${-brightness / 5})`);
  const guide = g.createLinearGradient(0, top, 0, h);
  guide.addColorStop(0, "#f6f6ff2e");
  guide.addColorStop(0.65, "#f6f6ffa6");
  guide.addColorStop(1, "#f6f6ffcf");
  const count = divisions || 1;
  for (let i = 0; i <= count; i++) {
    const f = i / count - 0.5;
    line(g, mid + f * far, top, mid + f * bottom, h, guide, i === 0 || i === count ? 1.3 : 1);
  }
  line(g, start, top, start + far, top, "#d4def040", 1);

  if (wall) drawWall(g, top, edge, widthAt(edge) * (1 + 2 * margin));
  // The final level also hides judgment. AIR is painted on a separate pass.
  if (wall === 16) return;
  const x = mid - near / 2;
  line(g, x, hit, x + near, hit, "#ffc23a44", 17);
  line(g, x, hit, x + near, hit, "#ecad1d", 9);
  line(g, x, hit, x + near, hit, "#ffe55c", 7);
  line(g, x, hit, x + near, hit, "#fffef0", 5.5);
}

function drawWall(g: Brush, top: number, edge: number, span: number) {
  // In the recording the panel spans both margins and widens slightly at the top.
  const head = span + (edge - top) * 0.082;
  g.save();
  strip(g, mid - span / 2, edge, span, mid - head / 2, top, head, "#45464b");
  g.clip();
  const tile = h / 21, col = Math.ceil(head / tile / 2);
  for (let row = 0; top + row * tile < edge; row++) {
    for (let i = -col; i < col; i++) {
      const x = mid + i * tile, y = top + row * tile;
      if ((i + row) % 2) {
        g.fillStyle = "#ffffff09";
        g.fillRect(x, y, tile, tile);
      } else {
        for (let j = 1; j < 4; j++) {
          const d = tile * j / 4;
          line(g, x + d, y, x, y + d, "#ffffff08", 2.5);
          line(g, x + tile, y + d, x + d, y + tile, "#ffffff08", 2.5);
        }
      }
    }
  }
  const tone = g.createLinearGradient(0, top, 0, edge);
  tone.addColorStop(0, "#11122228");
  tone.addColorStop(0.3, "#11122200");
  tone.addColorStop(1, "#05081409");
  g.fillStyle = tone;
  g.fillRect(0, top, w, edge - top);
  g.restore();
}

type TriggerTone = "AIR" | "DOWN";

// Unit-height gradients follow the current transform. Reuse them across
// notes and frames, including when the arrow changes size with perspective.
function triggerPaints(g: Brush) {
  function base(tone: TriggerTone) {
    const fill = g.createLinearGradient(0, 0, 0, 1);
    fill.addColorStop(0, noteColors[tone]);
    fill.addColorStop(0.53, tone === "AIR" ? "#34f51a" : "#ff38ce");
    fill.addColorStop(1, tone === "AIR" ? "#119e14" : "#9c1167");
    return fill;
  }
  const edge = g.createLinearGradient(0, 0, 0, 1);
  edge.addColorStop(0, "#ffffff");
  edge.addColorStop(0.65, "#ffffff85");
  edge.addColorStop(1, "#13183777");
  const shade = g.createLinearGradient(0, 0, 0, 1);
  shade.addColorStop(0, "#ffffffff");
  shade.addColorStop(0.42, "#ffffffea");
  shade.addColorStop(1, "#ffffff35");
  const trail = g.createLinearGradient(0, 0, 0, 1);
  trail.addColorStop(0, "#ffffffea");
  trail.addColorStop(0.32, "#ffffffac");
  trail.addColorStop(1, "#ffffff00");
  return { AIR: base("AIR"), DOWN: base("DOWN"), edge, shade, trail };
}

type TriggerPaints = ReturnType<typeof triggerPaints>;

// The green/pink bar takes the entire SLIDE end. Its crest has the same
// proportions as a trigger on the other kinds of ground note.
function drawSlideTrigger(g: Brush, paints: TriggerPaints, x: number, y: number, width: number, height: number,
  half: number, rise: number, tone: TriggerTone) {
  const center = x + width / 2;
  const rim = Math.max(0.8, rise * 0.088);
  const left = x + Math.max(0.8, width * 0.013), right = x + width - (left - x);
  const top = y - height / 2, bottom = y + height / 2;
  const radius = Math.min(height * 0.36, (right - left) * 0.12);
  const tip = top - rise;
  g.save();
  g.beginPath();
  g.moveTo(left, top + radius);
  g.quadraticCurveTo(left, top, left + radius, top);
  g.lineTo(center - half, top);
  if (tone === "AIR") {
    g.lineTo(center, tip);
    g.lineTo(center + half, top);
  } else {
    g.lineTo(center - half, tip);
    g.lineTo(center, top - rise * 0.17);
    g.lineTo(center + half, tip);
    g.lineTo(center + half, top);
  }
  g.lineTo(right - radius, top);
  g.quadraticCurveTo(right, top, right, top + radius);
  g.lineTo(right, bottom - radius);
  g.quadraticCurveTo(right, bottom, right - radius, bottom);
  g.lineTo(left + radius, bottom);
  g.quadraticCurveTo(left, bottom, left, bottom - radius);
  g.closePath();
  g.lineJoin = "round";
  g.strokeStyle = "#070721ca"; g.lineWidth = rim * 1.75; g.stroke();
  g.translate(0, top);
  g.scale(height, height);
  g.fillStyle = paints[tone]; g.fill();
  g.strokeStyle = paints.edge; g.lineWidth = rim / height; g.stroke();
  g.restore();
}

const headSize = (laneWidth: number) => laneWidth * 0.6;

// A pale moving chevron indicates direction above the fixed, playable arrow.
// The upright stays centered even when the chevron leans left or right.
function drawAirGuide(g: Brush, paints: TriggerPaints, tone: TriggerTone, mid: number, top: number, foot: number,
  half: number, lean: number, size: number, phase: number, stem: boolean) {
  const room = foot - size * 2 - top;
  if (room <= 0) return;
  const down = tone === "DOWN";
  if (stem) {
    line(g, mid, top, mid, foot - size, down ? "#fc65d09c" : "#9ffe5b9c", size * 0.38);
    stroke(g, "#ffffffa6", size * 0.09);
  }
  // Shear the two halves so the fading edge follows the arrow's V, even
  // on very wide keys. Only the white sheen moves, never the Z anchor.
  const height = Math.min(room, size * 3.6);
  const peak = lean * 2;
  g.save();
  g.translate(mid + peak, down ? top + height : top);
  g.scale(1, down ? -height : height);
  g.fillStyle = paints.trail;
  for (let side = -1; side <= 1; side += 2) {
    g.save();
    g.transform(side * half - peak, 0.32, 0, 0.68, 0, 0);
    g.globalAlpha = 0.52;
    g.fillRect(0, 0, 1, 1);
    g.globalAlpha = 4 * phase * (1 - phase);
    g.translate(0, (1 - phase) * 0.52);
    g.scale(1, 0.44);
    g.fillRect(0, 0, 1, 1);
    g.restore();
  }
  g.restore();
}

function drawTrigger(g: Brush, paints: TriggerPaints, tone: TriggerTone, mid: number, foot: number,
  half: number, lean: number, size: number) {
  const center = mid + lean;
  const arrowY = foot - size;
  const down = tone === "DOWN";
  const sideX = center - (down ? 0 : lean * 0.92);
  const sideY = arrowY + (down ? 0 : size * 0.92);
  const ridgeY = arrowY + (down ? size : size * 0.03);
  g.beginPath();
  g.moveTo(mid - half * 0.89, foot);
  g.lineTo(sideX - half, sideY);
  g.lineTo(center + lean * (down ? 1 : -0.03), ridgeY);
  g.lineTo(sideX + half, sideY);
  g.lineTo(mid + half * 0.89, foot);
  g.closePath();
  g.save();
  g.translate(0, arrowY);
  g.scale(1, size);
  g.fillStyle = paints.shade;
  g.fill();
  g.restore();
  g.save();
  g.translate(center, arrowY);
  g.transform(1, 0, -lean / size, down ? -1 : 1, 0, 0);
  g.beginPath();
  g.moveTo(-half, 0);
  g.lineTo(0, -size);
  g.lineTo(half, 0);
  g.lineTo(half, size * 0.92);
  g.lineTo(0, size * 0.03);
  g.lineTo(-half, size * 0.92);
  g.closePath();
  g.fillStyle = noteColors[tone];
  g.fill();
  g.lineJoin = "round";
  g.strokeStyle = "#fff"; g.lineWidth = size * 0.11; g.stroke();
  line(g, -half, 0, 0, -size, "#ffffff", size * 0.16);
  line(g, 0, -size, half, 0, "#ffffff", size * 0.16);
  g.restore();
}

function drawChip(g: Brush, chips: HTMLCanvasElement, tone: keyof typeof chipRows, x: number, y: number,
  width: number, size: number, lift: number, foot: number | undefined) {
  const mid = x + width / 2;
  // Air action markers carry a short ladder down to the exact contact point.
  if (foot !== undefined && lift > size * 0.55 && (tone === "ACTION" || tone === "CRUSH")) {
    const head = y - lift + size * 0.29;
    const rungs = Math.max(1, Math.min(8, Math.round((foot - head) / (size * 0.55))));
    for (let k = 1; k <= rungs; k++) {
      const f = k / rungs, half = Math.min(width * 0.42, size * 1.1) * (1 - f * 0.7);
      line(g, mid - half, head + (foot - head) * f, mid + half, head + (foot - head) * f,
        tone === "ACTION" ? "#ed6dff9e" : "#b2a2ff65", Math.max(1, size * (1 - f * 0.48) * 0.17));
    }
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

// Match exact footprints before projection. A different-width key at the
// same instant must retain its own shape, including when the field is mirrored.
function prepareAir({ notes, paths }: Playback) {
  const contacts = new Map<PreviewNote, PreviewNote>();
  const replacedEnds = new Set<PreviewNote>();
  const crushStems = new Set<PreviewNote>();
  const actionHeads = new Map<string, PreviewNote>();
  const key = (n: Pick<PreviewNote, "tick" | "lane" | "width">) => `${n.tick}/${n.lane}/${n.width}`;
  // A vertical CRUSH already supplies the connector. A simultaneous arrow
  // shares that line and the purple cap, without an extra stem or ladder.
  const stemKeys = new Set<string>();
  const colors = paths.map(p => {
    const color = airLineColor(p);
    if (p.kind === "CRUSH" && p.lane === p.endLane && p.width === p.endWidth &&
        p.height !== p.endHeight && (p.height === 1 || p.endHeight === 1)) {
      stemKeys.add(key(p));
      return color ?? "#fa67c9";
    }
    return color;
  });
  let first = 0;
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (notes[first].tick !== n.tick) first = i;
    if (n.height === undefined) continue;
    const startsAction = n.kind === "ACTION" && n.edge === "head";
    if (startsAction) actionHeads.set(key(n), n);
    if (stemKeys.size && stemKeys.has(key(n))) crushStems.add(n);
    for (let j = first; j < notes.length && notes[j].tick === n.tick; j++) {
      const base = notes[j];
      if (base.height !== undefined || base.lane !== n.lane || base.width !== n.width) continue;
      contacts.set(n, base);
      if (base.kind === "SLIDE" && base.edge === "tail" && (n.kind === "AIR" || n.kind === "ADW" || startsAction)) {
        replacedEnds.add(base);
      }
      break;
    }
  }
  const heads = paths.map(p => p.kind === "ACTION" ? actionHeads.get(key(p)) : undefined);
  return { contacts, replacedEnds, crushStems, heads, colors };
}

export function createPlayfield(back: HTMLCanvasElement, canvas: HTMLCanvasElement, data: Playback) {
  const background = back.getContext("2d", { alpha: false })!;
  const g = canvas.getContext("2d")!;
  // Measured at 1920 x 1080. Only the output scale changes on resize.
  const near = w * 1173 / 1920, far = w * 282 / 1920, ratio = far / near;
  const top = h * 176 / 1080, hit = h * 1001 / 1080;
  const unit = (depth: number) => (near - (near - far) * depth) / 16;
  const y = (depth: number) => hit - depth * (hit - top);
  // Invert projectedDepth at the bottom edge. Clip the original decoration
  // here so a one-tick transverse stroke never grows a tail at judgment.
  const bottomDepth = (hit - h) / (hit - top);
  const bottomDistance = bottomDepth * ratio / (1 - bottomDepth * (1 - ratio));
  let wall = 0, edge = top, blocks = 0;
  let previous: PlayfieldSettings | undefined;
  function configure(settings: PlayfieldSettings) {
    const width = canvas.clientWidth;
    if (!width || !canvas.clientHeight) return false;
    const next = playfieldBlocks(width, window.devicePixelRatio || 1);
    if (next === blocks && previous === settings) return false;
    if (next !== blocks) {
      fit(g, next);
      fit(background, next);
      blocks = next;
    }
    previous = settings;
    wall = settings.wall;
    edge = wall >= 15 ? h : y(projectedDepth(wallDepth(wall), ratio));
    scenery(background, near, far, top, hit, edge, settings);
    return true;
  }
  // The raised rail sits about 147 pixels above the 611-pixel-wide lane at the recorded wall edge.
  const nearAir = near * 0.24, farAir = far * 0.24;
  function airLift(height: number, depth: number) {
    // Level 1 is on the ground. Roll off unusually tall effects (up to 99).
    const levels = height <= 9 ? height - 1 : 8 + 5 * (height - 9) / (height - 4);
    return levels / 4 * (nearAir + (farAir - nearAir) * depth);
  }
  function liftFactor(depth: number) {
    return Math.max(0, Math.min(1, depth / 0.63));
  }
  const { notes, noteTimes, paths, starts, ends, through, beats, downbeats } = data;
  const { contacts, replacedEnds, crushStems, heads, colors } = prepareAir(data);
  const paints = triggerPaints(g);
  const groundSize = (depth: number) => Math.max(4, 34.5 * (unit(depth) * 16 / near) ** 2);
  const contact = (n: PreviewNote, depth: number) => contacts.has(n) && wall < 15 ? groundSize(depth) / 2 : 0;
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

  function strokeAirRail(color: string | undefined, isCrush: boolean, thickness: number) {
    stroke(g, isCrush ? "#c9abff30" : "#b3ff462d", thickness * 1.8);
    stroke(g, color ?? (isCrush ? crush : airPath), thickness);
    if (!color) stroke(g, "#ffffffe0", thickness * 0.22);
  }

  function paintNotes(now: number, speed: number, mirror: boolean, airHeight: boolean) {
    const travel = approachTime(speed);
    // Use playback time so seeking and pausing reproduce the exact same frame.
    const phase = (now * 2.5) % 1;
    const groundRange = travel * wallDepth(wall);
    const fullUntil = profiles.horizon(now, travel);
    const groundUntil = wall && wall < 15 ? profiles.horizon(now, groundRange) : fullUntil;
    for (let i = 0; i < origins.length; i++) origins[i] = profiles.curves[i].position(now);
    const firstNote = after(noteTimes, now - 0.00001);
    if (wall < 15) {
      if (wall) {
        g.save();
        g.beginPath();
        g.rect(0, edge, w, h - edge);
        g.clip();
      }
      let lastBeatY = -Infinity;
      for (let i = after(beats, now); i < beats.length && beats[i] <= groundUntil; i++) {
        const distance = beatPositions[i] - origins[0];
        if (distance <= 0 || distance > groundRange) continue;
        const depth = projectedDepth(distance / travel, ratio), py = y(depth);
        // A stopped section can project dozens of beats onto the same pixels.
        if (Math.abs(py - lastBeatY) < 2.5) continue;
        lastBeatY = py;
        const extent = unit(depth) * 8;
        line(g, mid - extent, py, mid + extent, py, downbeats[i] ? "#c5deff8c" : "#add1ff38", downbeats[i] ? 1.7 : 1);
      }
      g.lineCap = "round";
      drawLayer(0, groundRange, groundUntil);
      g.lineCap = "butt";
      drawLayer(1, travel, fullUntil);
      if (wall) g.restore();
    }
    // The wall is a depth boundary. AIR in front of that plane may extend above its bottom edge.
    // Retain the two existing AIR-only practice modes at the end of the slider.
    if (wall < 15) drawLayer(2, groundRange, groundUntil);
    else drawLayer(2, travel, fullUntil);

    function drawLayer(layer: 0 | 1 | 2, range: number, until: number) {
      const lastNote = layer === 0 ? 0 : after(noteTimes, until);
      // Trails go behind the rails. Keep the colored arrows and caps in front.
      if (layer === 2 && airHeight) drawNotes(layer, range, lastNote, true);
      // Keep the previous decoration segment until its end leaves the screen.
      // Project this short stretch in elapsed time so a stop cannot leave a trail.
      const decoration = layer === 0;
      const cutoff = decoration ? now + bottomDistance * travel : now;
      for (let i = after(through, cutoff); i < paths.length && starts[i] <= until; i++) {
        const p = paths[i];
        if (ends[i] <= cutoff || ends[i] <= starts[i] || pathLayer[p.kind] !== layer) continue;
        const from = Math.max(starts[i], cutoff);
        const start = from <= now ? from - now : startPositions[i] - origins[p.fromCurve.index];
        const end = ends[i] <= now ? ends[i] - now : endPositions[i] - origins[p.toCurve.index];
        if (Math.min(start, end) > range || (ends[i] > now && Math.max(start, end) < 0)) continue;
        // Clip in scroll space, preserving the original time-based lane at
        // the judgment line. A stopped ribbon can have equal endpoints.
        const nearEnd = from <= now ? start : Math.min(range, Math.max(0, start));
        const farEnd = ends[i] <= now ? end : Math.min(range, Math.max(0, end));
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
          const trigger = a === 0 && starts[i] > now ? heads[i] : undefined;
          const triggerLift = trigger ? contact(trigger, d0) + headSize(u) * 1.2 : 0;
          // Keep both ends of a playable rail at their chart heights. Only
          // decorative strokes taper back to the track near the bottom.
          const z0 = airHeight ? airLift(p.height + dz * a, d0) * (decoration ? liftFactor(d0) : 1)
            : triggerLift * liftFactor(d0);
          const z1 = airHeight ? airLift(p.height + dz * b, d1) * (decoration ? liftFactor(d1) : 1) : 0;
          const cx0 = x0 + w0 / 2, cx1 = x1 + w1 / 2;
          const nearY = y0 - z0, farY = y1 - z1;
          const color = colors[i];
          if (decoration && color) {
            drawDecoration(g, cx0, nearY, u, cx1, farY, v, color, p.airColor === "BLK");
            continue;
          }
          const thickness = (u + v) * 0.14;
          const active = starts[i] <= now;
          const isCrush = p.kind === "CRUSH";
          if (active && z0 > 0) {
            // Fade only the upright below the contact, leaving the rail on its Z plane.
            g.save();
            g.globalAlpha = 0.6;
            g.lineCap = "round";
            g.beginPath();
            g.moveTo(cx0, nearY);
            g.lineTo(cx0, h + thickness);
            strokeAirRail(color, isCrush, thickness);
            g.restore();
          }
          g.beginPath();
          g.moveTo(cx1, farY);
          if (active && z0 === 0) {
            const slope = Math.max(-1.5, Math.min(1.5, (cx0 - cx1) / Math.max(1, hit - farY)));
            g.lineTo(cx0, hit);
            g.lineTo(cx0 + slope * (h - hit + thickness), h + thickness);
          } else if (trigger && z0 < triggerLift) {
            // Trim along the rail under the arrow. Limit the horizontal inset
            // to its shoulder so a nearly horizontal rail stays connected.
            const dx = cx1 - cx0, dy = farY - nearY;
            const cut = Math.min(1, (triggerLift - z0) / Math.max(1, -dy), w0 / 3 / Math.max(1, Math.abs(dx)));
            g.lineTo(cx0 + dx * cut, nearY + dy * cut);
          } else {
            g.lineTo(cx0, nearY);
            if (trigger && z0 > triggerLift) g.lineTo(cx0, y0 - triggerLift);
          }
          strokeAirRail(color, isCrush, thickness);
        } else {
          // Leave room for the outermost stroke when a ribbon crosses the wall.
          if (wall && Math.max(y0, y1) + 3 < edge) continue;
          const isHold = p.kind === "HOLD";
          strip(g, x0, y0 + 0.4, w0, x1, y1 - 0.4, w1, isHold ? hold : slide);
          const border = isHold ? "#ffb82e" : "#47a2ff";
          g.beginPath();
          g.moveTo(x0, y0);
          g.lineTo(x1, y1);
          g.moveTo(x0 + w0, y0);
          g.lineTo(x1 + w1, y1);
          g.strokeStyle = border;
          g.lineWidth = 2;
          g.stroke();
          if (!isHold) {
            line(g, x0 + w0 / 2, y0, x1 + w1 / 2, y1, "#0d9cfa", 5);
            g.strokeStyle = "#d6ffff";
            g.lineWidth = 2.3;
            g.stroke();
          }
        }
      }
      if (layer !== 0) drawNotes(layer, range, lastNote, false);
    }

    function drawNotes(layer: 1 | 2, range: number, lastNote: number, guides: boolean) {
      for (let i = lastNote - 1; i >= firstNote; i--) {
        const n = notes[i];
        if ((n.height !== undefined) !== (layer === 2) || replacedEnds.has(n)) continue;
        const tone = noteTone(n);
        if (guides && tone !== "AIR" && tone !== "DOWN") continue;
        const distance = notePositions[i] - origins[noteCurves[i].index];
        if (distance < -1e-7 || distance > range) continue;
        const d = projectedDepth(Math.max(0, distance) / travel, ratio), u = unit(d);
        const foot = y(d) - contact(n, d);
        const x = mid + track(n.lane, n.width, mirror) * u, width = n.width * u;
        if (tone === "AIR" || tone === "DOWN") {
          const base = contacts.get(n);
          const direction = n.kind === "AUL" || n.kind === "ADL" ? -1 : n.kind === "AUR" || n.kind === "ADR" ? 1 : 0;
          // Keep the same shoulder inset as note width increases. No screen-size cap.
          const half = Math.max(width / 3, width / 2 - u), size = headSize(u);
          const lean = (mirror ? -direction : direction) * Math.min(size * 0.5, half * 0.45);
          if (guides && n.height !== undefined) {
            const stem = n.kind !== "ACTION" && !crushStems.has(n);
            drawAirGuide(g, paints, tone, x + width / 2, y(d) - airLift(n.height, d), foot, half, lean, size, phase, stem);
          } else if (base && replacedEnds.has(base) && direction === 0) {
            drawSlideTrigger(g, paints, x, y(d), width, groundSize(d), half, 1.19 * u, tone);
          } else {
            drawTrigger(g, paints, tone, x + width / 2, foot, half, lean, size);
          }
        } else {
          // A short strip on the lane scales twice with depth. Raised caps face the viewer.
          const size = n.height === undefined ? groundSize(d) : 22 * (1 - d * 0.54);
          if (wall && layer === 1 && y(d) + size * 2 / 3 < edge) continue;
          const lift = airHeight && n.height !== undefined ? airLift(n.height, d) : 0;
          drawChip(g, chips, tone, x, y(d), width, size, lift, tone === "CRUSH" && crushStems.has(n) ? undefined : foot);
        }
      }
    }
  }

  function paint(now: number, speed: number, mirror: boolean, airHeight: boolean) {
    g.clearRect(0, 0, w, h);
    if (now < data.duration) paintNotes(now, speed, mirror, airHeight);
  }
  return { configure, paint };
}
