import { describe, expect, it } from "vitest";
import { chartIntervals } from "./chartIntervals";
import { prepareChart, type PreviewNote } from "./chartPreview";

function taps(...ticks: number[]): PreviewNote[] {
  return ticks.map(tick => ({ tick, kind: "TAP", lane: 0, width: 2 }));
}

describe("谱面间隔", () => {
  it("同拍合并，跨小节、变拍和变 BPM 时仍按全音符的 tick 数标注", () => {
    const chart = prepareChart({
      resolution: 384, bpmDef: [120, 120, 240, 120], metDef: [4, 4], total: 5, finalTick: 768,
      rows: [
        ["TAP", 336, 0, 4], ["TAP", 360, 4, 4], ["TAP", 360, 8, 4],
        ["BPM", 384, 240], ["MET", 384, 8, 3], ["TAP", 384, 8, 4], ["TAP", 408, 12, 4],
      ],
    });
    expect(chartIntervals(chart)).toMatchObject([{ start: 336, end: 408, step: 24, label: "1/16" }]);
  });

  it("区分等分与附点间隔，非标准间距保留最简分数", () => {
    const notes = taps(0, 48, 80, 104, 120, 132, 140, 212, 232, 328);
    expect(chartIntervals({ notes, resolution: 384 }).map(run => run.label))
      .toEqual(["1/8", "1/12", "1/16", "1/24", "1/32", "1/48", "3/16", "5/96", "1/4"]);
  });

  it("忽略地面长条尾和避让音符，同位置另有主动动作则保留", () => {
    const notes: PreviewNote[] = [
      { tick: 0, kind: "HOLD", lane: 0, width: 4, edge: "head" },
      { tick: 12, kind: "MINE", lane: 8, width: 2 },
      { tick: 24, kind: "HOLD", lane: 0, width: 4, edge: "tail" },
      { tick: 48, kind: "SLIDE", lane: 2, width: 4, edge: "head" },
      { tick: 72, kind: "SLIDE", lane: 8, width: 4, edge: "tail" },
      { tick: 96, kind: "ACTION", lane: 8, width: 4, edge: "tail" },
      ...taps(96, 144),
    ];
    expect(chartIntervals({ notes, resolution: 384 })).toMatchObject([{ start: 0, end: 144, label: "1/8" }]);
  });

  it("长休止前后独立标注，不足两拍点时留空", () => {
    expect(chartIntervals({ notes: taps(0, 0), resolution: 480 })).toEqual([]);
    expect(chartIntervals({ notes: taps(0, 40, 960, 1000), resolution: 480 })).toMatchObject([
      { start: 0, end: 40, label: "1/12" }, { start: 960, end: 1000, label: "1/12" },
    ]);
  });
});
