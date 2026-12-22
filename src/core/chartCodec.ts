// Ticks are absolute C2S positions (measure * resolution + offset). MET events
// change the displayed bar lines, not the underlying coordinate system.
export type ChartRow =
  | ["BPM", number, number]
  | ["MET", number, number, number]
  | ["SFL" | "DCM", number, number, number]
  | ["SLP", number, number, number, number]
  | ["SLA", number, number, number, number, number]
  | ["TAP" | "MNE", number, number, number]
  | ["CHR" | "FLK", number, number, number, string]
  | ["HLD", number, number, number, number]
  | ["HXD", number, number, number, number, string]
  | ["SLD" | "SLC", number, number, number, number, number, number, string?]
  | ["SXD" | "SXC", number, number, number, number, number, number, string, string]
  | ["AIR" | "AUL" | "AUR" | "ADW" | "ADL" | "ADR", number, number, number, string, string?]
  | ["AHD" | "AHX", number, number, number, string, number, string?]
  | ["ASC" | "ASD", number, number, number, string, number, number, number, number, number, string]
  | ["ALD", number, number, number, number, number, number, number, number, number, string?, string?];

export interface RawChart {
  resolution: number;
  bpmDef: [number, number, number, number];
  metDef: [number, number];
  total: number;
  finalTick: number;
  rows: ChartRow[];
}

// The order and field layouts are part of the v1 format. p = lane/width pair,
// n = unsigned integer, f = thousandths, d = signed float64, s/o = required/optional symbol.
const layouts = {
  BPM: "f", MET: "nn", TAP: "p", MNE: "p", CHR: "ps", FLK: "ps",
  HLD: "pn", HXD: "pns", SLD: "pnpo", SLC: "pnpo", SXD: "pnpss", SXC: "pnpss",
  AIR: "pso", AUL: "pso", AUR: "pso", ADW: "pso", ADL: "pso", ADR: "pso",
  AHD: "psno", AHX: "psno", ASC: "psfnpfs", ASD: "psfnpfs", ALD: "pnfnpfoo",
  SFL: "nd", DCM: "nd", SLP: "ndn", SLA: "pnn",
} satisfies Record<ChartRow[0], string>;
export const chartCommands = Object.keys(layouts) as ChartRow[0][];
const symbols = [
  "", ...chartCommands, "NCL", "L", "R", "CE", "UP", "DW", "LC", "RC", "LS", "RS", "BS",
  "DEF", "AQA", "BLK", "BLU", "CYN", "DGR", "GRN", "GRY", "LIM", "NON", "ORN", "PNK",
  "PPL", "RED", "VLT", "YEL", "AxisY", "AxisZ", "Trace",
];

export function encodeChart(chart: RawChart): Uint8Array {
  const bytes = [1];
  function uint(value: number) {
    if (!Number.isSafeInteger(value) || value < 0 || value > 0xffffffff) throw new Error("谱面整数超出范围");
    while (value >= 128) {
      bytes.push((value & 127) | 128);
      value >>>= 7;
    }
    bytes.push(value);
  }
  function fixed(value: number) {
    const scaled = Math.round(value * 1000);
    if (scaled / 1000 !== value) throw new Error("谱面小数精度超出范围");
    uint(scaled);
  }

  uint(chart.resolution);
  chart.bpmDef.forEach(fixed);
  chart.metDef.forEach(uint);
  uint(chart.total);
  uint(chart.finalTick);
  let previous = 0;
  for (const row of chart.rows) {
    const [kind, tick] = row;
    const command = chartCommands.indexOf(kind);
    if (command < 0) throw new Error(`未知谱面指令 ${kind}`);
    bytes.push(command);
    // Timings and notes are separate sections. The tick can go backwards.
    const delta = tick - previous;
    uint(delta < 0 ? -delta * 2 - 1 : delta * 2);
    previous = tick;
    let i = 2;
    for (const field of layouts[kind]) {
      const value = row[i];
      if (field === "p") {
        const width = row[++i];
        if (typeof value !== "number" || !Number.isInteger(value) || value < -16 || value > 31 ||
            typeof width !== "number" || !Number.isInteger(width) || width < 1 || width > 16) {
          throw new Error("轨道位置或宽度无效");
        }
        // Some effects deliberately leave the 16 playable lanes.
        const pair = value * 16 + width - 1;
        if (pair >= 0 && pair < 255) bytes.push(pair);
        else bytes.push(255, value + 16, width);
      } else if (field === "n" || field === "f") {
        if (typeof value !== "number") throw new Error("谱面数值缺失");
        if (field === "n") uint(value);
        else fixed(value);
      } else if (field === "d") {
        if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("谱面速度无效");
        const buffer = new DataView(new ArrayBuffer(8));
        buffer.setFloat64(0, value);
        bytes.push(...new Uint8Array(buffer.buffer));
      } else if (field === "o" && value === undefined) {
        bytes.push(0);
        continue;
      } else {
        const symbol = typeof value === "string" ? symbols.indexOf(value) : -1;
        if (symbol <= 0) throw new Error(`谱面修饰符无效 ${value}`);
        bytes.push(symbol);
      }
      i++;
    }
    if (i !== row.length) throw new Error(`${kind} 字段数量不符`);
  }
  return Uint8Array.from(bytes);
}

export function decodeChart(bytes: Uint8Array): RawChart {
  let cursor = 0;
  function byte() {
    if (cursor >= bytes.length) throw new Error("谱面数据不完整");
    return bytes[cursor++];
  }
  function uint() {
    let value = 0;
    for (let shift = 0; shift <= 28; shift += 7) {
      const b = byte();
      if (shift === 28 && b > 15) break;
      value += (b & 127) * 2 ** shift;
      if (b < 128) return value;
    }
    throw new Error("谱面整数编码无效");
  }

  if (byte() !== 1) throw new Error("无法识别的谱面格式");
  const chart: RawChart = {
    resolution: uint(),
    bpmDef: [uint() / 1000, uint() / 1000, uint() / 1000, uint() / 1000],
    metDef: [uint(), uint()],
    total: uint(),
    finalTick: uint(),
    rows: [],
  };
  if (!chart.resolution || !chart.bpmDef[0] || !chart.metDef[0] || !chart.metDef[1]) throw new Error("谱面头信息无效");
  let tick = 0;
  while (cursor < bytes.length) {
    const kind = chartCommands[byte()];
    if (!kind) throw new Error("谱面指令无效");
    const delta = uint();
    tick += delta & 1 ? -(delta + 1) / 2 : delta / 2;
    if (tick < 0) throw new Error("谱面时刻无效");
    const row: (number | string)[] = [kind, tick];
    for (const field of layouts[kind]) {
      if (field === "p") {
        const pair = byte();
        if (pair !== 255) row.push(pair >> 4, (pair & 15) + 1);
        else {
          const lane = byte() - 16, width = byte();
          if (lane > 31 || !width || width > 16) throw new Error("轨道位置或宽度无效");
          row.push(lane, width);
        }
      } else if (field === "n") row.push(uint());
      else if (field === "f") row.push(uint() / 1000);
      else if (field === "d") {
        if (cursor + 8 > bytes.length) throw new Error("谱面数据不完整");
        const speed = new DataView(bytes.buffer, bytes.byteOffset + cursor, 8).getFloat64(0);
        if (!Number.isFinite(speed)) throw new Error("谱面速度无效");
        row.push(speed);
        cursor += 8;
      } else {
        const symbol = symbols[byte()];
        if (field === "o" && symbol === "") continue;
        if (!symbol) throw new Error("谱面修饰符无效");
        row.push(symbol);
      }
    }
    chart.rows.push(row as ChartRow);
  }
  return chart;
}
