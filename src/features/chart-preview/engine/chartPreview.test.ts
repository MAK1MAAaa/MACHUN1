import { describe, expect, it } from "vitest";
import type { ChartRow, RawChart } from "./chartCodec";
import { prepareChart, secondsAt, tempoAt, tickAt } from "./chartPreview";

function fixture(rows: ChartRow[]): RawChart {
  return { resolution: 384, bpmDef: [120, 120, 240, 120], metDef: [4, 4], total: 32, finalTick: 768, rows };
}

describe("离线谱面时间轴", () => {
  it("按小节内的 BPM 变化还原暂停位置，停止和倒退不改变时间轴", () => {
    const chart = prepareChart(fixture([
      ["BPM", 96, 240], ["BPM", 192, 60], ["SFL", 0, 192, 0], ["SFL", 192, 192, -1],
    ]));
    expect(tickAt(chart, 0.25)).toBe(48);
    expect(tickAt(chart, 0.5)).toBe(96);
    expect(tickAt(chart, 0.625)).toBe(144);
    expect(tickAt(chart, 0.75)).toBe(192);
    expect(tickAt(chart, 1)).toBe(216);
  });

  it("小节边界往返不漂移，保留拍内精度且位置不超出末次判定", () => {
    const chart = prepareChart({ ...fixture([
      ["BPM", 0, 90.125], ["BPM", 117, 173.3], ["MET", 480, 8, 3],
    ]), finalTick: 708 });
    for (const tick of [0, 117, 384, 480, 624, 708]) {
      expect(tickAt(chart, secondsAt(chart, tick))).toBe(tick);
    }
    expect(tickAt(chart, secondsAt(chart, 623.75))).toBeCloseTo(623.75, 8);
    expect(tickAt(chart, -0.1)).toBe(0);
    expect(tickAt(chart, 999)).toBe(708);
  });

  it("同一时刻采用最后一条 BPM，重复设定不产生切换标记", () => {
    const chart = prepareChart(fixture([
      ["BPM", 0, 150], ["BPM", 96, 150], ["BPM", 192, 180], ["BPM", 192, 150],
      ["BPM", 288, 90.125], ["BPM", 384, 90.125], ["BPM", 480, 150],
    ]));
    expect(chart.tempos.map(t => [t.tick, t.bpm])).toEqual([[0, 150], [288, 90.125], [480, 150]]);
    expect(tempoAt(chart, 287).bpm).toBe(150);
    expect(tempoAt(chart, 288).bpm).toBe(90.125);
    expect(chart.tempos[1].seconds).toBeCloseTo(1.2);
    expect(chart.tempos[2].seconds).toBeCloseTo(1.2 + 120 / 90.125);
  });

  it("按变速分段计时，变拍截断前一小节，忽略结束标记和谱面外事件", () => {
    const chart = prepareChart(fixture([
      ["BPM", 0, 120], ["BPM", 384, 240], ["BPM", 800, 90],
      ["MET", 0, 4, 4], ["MET", 480, 8, 3], ["MET", 768, 0, 0],
      ["TAP", 384, 0, 4], ["TAP", 480, 12, 4], ["TAP", 820, 0, 4],
    ]));
    expect(tempoAt(chart, 383).bpm).toBe(120);
    expect(tempoAt(chart, 384).bpm).toBe(240);
    expect(secondsAt(chart, 384)).toBe(2);
    expect(secondsAt(chart, 480)).toBe(2.25);
    expect(secondsAt(chart, 768)).toBe(3);
    expect(chart.measures).toEqual([
      { start: 0, end: 384, beat: 96, density: 0 },
      { start: 384, end: 480, beat: 96, density: 1 },
      { start: 480, end: 624, beat: 48, density: 1 },
      { start: 624, end: 768, beat: 48, density: 0 },
    ]);
  });

  it("跨小节的长条保留完整端点，滑条控制点不重复生成头部", () => {
    const chart = prepareChart(fixture([
      ["SLC", 96, 0, 2, 384, 4, 4, "SLD"],
      ["HXD", 192, 12, 4, 336, "CE"],
      ["SLD", 480, 4, 4, 96, 8, 2, "SLD"],
      ["SXD", 576, 0, 4, 96, 4, 4, "NCL", "LS"],
    ]));
    expect(chart.paths[0]).toMatchObject({ tick: 96, lane: 0, end: 480, endLane: 4, endWidth: 4 });
    expect(chart.notes.map(n => [n.kind, n.tick, n.edge, !!n.critical])).toEqual([
      ["SLIDE", 96, "head", false], ["HOLD", 192, "head", true], ["HOLD", 528, "tail", false],
      ["SLIDE", 576, "tail", false], ["SLIDE", 576, "head", true], ["SLIDE", 672, "tail", false],
    ]);
  });

  it("连续空中动作只显示可判定端点，AIR CRUSH 按间隔插值，不展开零间隔特效", () => {
    const chart = prepareChart(fixture([
      ["ASC", 0, 0, 4, "CHR", 5, 96, 4, 4, 5, "DEF"],
      ["ASD", 96, 4, 4, "ASC", 5, 96, 8, 4, 5, "DEF"],
      ["ALD", 384, 0, 2, 24, 4, 96, 8, 6, 4, "PNK"],
      ["ALD", 480, 8, 6, 0, 4, 96, 8, 2, 5],
    ]));
    expect(chart.notes.slice(0, 2)).toMatchObject([
      { tick: 0, kind: "ACTION", edge: "head" }, { tick: 192, kind: "ACTION", edge: "tail" },
    ]);
    expect(chart.notes.slice(2).map(n => [n.tick, n.lane, n.width])).toEqual([
      [384, 0, 2], [408, 2, 3], [432, 4, 4], [456, 6, 5],
    ]);
    expect(chart.total).toBe(32);
  });

  it("保留空中转折点和判定高度，纯表演段不生成音符，透明段仍保留判定", () => {
    const chart = prepareChart(fixture([
      ["AIR", 0, 4, 4, "TAP"],
      ["AHD", 48, 4, 4, "CHR", 48],
      ["ASC", 96, 4, 4, "AHD", 5, 96, 8, 4, 7.5, "DEF"],
      ["ASD", 192, 8, 4, "ASC", 7.5, 96, 10, 4, 4, "DEF"],
      ["ALD", 288, 6, 2, 0, 1, 2, 6, 2, 5, "DEF"],
      ["ALD", 384, 0, 2, 24, 7, 96, 8, 6, 1, "NON"],
    ]));
    expect(chart.paths.map(p => [p.kind, p.height, p.endHeight])).toEqual([
      ["ACTION", 5, 5], ["ACTION", 5, 7.5], ["ACTION", 7.5, 4], ["DECORATION", 1, 5],
    ]);
    expect(chart.notes.map(n => [n.tick, n.height])).toEqual([
      [0, 5], [48, 5], [96, 5], [288, 4], [384, 7], [408, 5.5], [432, 4], [456, 2.5],
    ]);
  });

  it("保留末次判定前能进入视野的后续彩色表演线，不添加判定或延长谱面", () => {
    const chart = prepareChart(fixture([
      ["TAP", 768, 0, 4],
      ["ALD", 774, 4, 2, 0, 5, 24, 8, 2, 9, "ORN", "DEF"],
      ["ALD", 798, 8, 2, 0, 9, 24, 12, 2, 5, "YEL"],
      ["ALD", 798, 8, 2, 12, 9, 24, 12, 2, 5, "RED"],
    ]));
    expect(chart.paths.map(p => [p.tick, p.airColor])).toEqual([[774, "ORN"], [798, "YEL"]]);
    expect(chart.notes.map(n => n.tick)).toEqual([768]);
    expect(chart.finalTick).toBe(768);
    expect(chart.measures).toHaveLength(2);
  });
});
