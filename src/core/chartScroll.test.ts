import { describe, expect, it } from "vitest";
import type { ChartRow } from "./chartCodec";
import { makePlayback } from "./chartPlayback";
import { prepareChart } from "./chartPreview";
import { formatSpeed, makeScrollProfiles } from "./chartScroll";

function chartWith(...rows: ChartRow[]) {
  return prepareChart({
    resolution: 384, bpmDef: [120, 120, 240, 120], metDef: [4, 4], total: 8, finalTick: 1152, rows,
  });
}

describe("谱面滚动变速", () => {
  it("跨 BPM 变化按真实秒累计距离，不改变时长和判定时间", () => {
    const chart = chartWith(["SFL", 192, 384, 0.5], ["BPM", 384, 240],
      ["TAP", 360, 4, 4], ["TAP", 384, 4, 4], ["TAP", 408, 4, 4]);
    const plain = makePlayback(chart);
    const variable = makePlayback(chart, true);
    expect(plain.profiles.base.position(3)).toBe(3);
    expect(variable.profiles.base.position(3)).toBe(2.25);
    expect(variable.profiles.base.speedAt(2.5)).toBe(1);
    expect(variable.duration).toBe(plain.duration);
    expect(variable.noteTimes).toEqual(plain.noteTimes);
    expect(variable.notePositions[1]).toBe(1.5);
    expect(plain.notePositions[1]).toBe(2);
  });

  it("保留 Aleph-0 ULT 的极低速段，实际停止时才显示停止", () => {
    const chart = chartWith(["SFL", 0, 384, 0.003906], ["SFL", 384, 384, 0],
      ["TAP", 384, 5, 2], ["TAP", 768, 9, 2]);
    const data = makePlayback(chart, true);
    const { base } = data.profiles;
    expect(formatSpeed(base.speedAt(1))).toBe("×0.003906");
    expect(formatSpeed(base.speedAt(2))).toBe("停止");
    expect(data.notePositions[0] - base.position(1)).toBeCloseTo(0.003906, 8);
    expect(data.notePositions[1]).toBe(data.notePositions[0]);
    expect(data.noteTimes[1]).toBe(4);
  });

  it("停谱和极低速时边缘光标按实际段长前进，不移动停止的音符", () => {
    const chart = chartWith(["SFL", 192, 288, 0], ["SFL", 480, 384, 0.003906],
      ["SFL", 864, 8, 0], ["SFL", 960, 1152, 0]);
    const { base } = makeScrollProfiles(chart, true);
    expect(base.slowProgress(0.5, 6)).toBe(-1);
    expect(base.slowProgress(1.75, 6)).toBeCloseTo(0.5);
    expect(base.position(1.75)).toBe(base.position(1));
    expect(base.slowProgress(3, 6)).toBeCloseTo(0.25);
    expect(base.slowProgress(4.51, 6)).toBe(-1);
    expect(base.slowProgress(5.5, 6)).toBeCloseTo(0.5);
    expect(base.slowProgress(6, 6)).toBe(-1);
    expect(makeScrollProfiles(chart, false).base.slowProgress(1.75, 6)).toBe(-1);
  });

  it("macrocosmos 的短促加速后直接进入低速，常速预览仍与时间轴同步", () => {
    const chart = chartWith(["SFL", 0, 4, 750], ["SFL", 4, 60, 0.3], ["SFL", 64, 16, 0.5],
      ["TAP", 4, 0, 4], ["TAP", 64, 0, 4]);
    const data = makePlayback(chart, true);
    expect(data.profiles.base.speedAt(0)).toBe(750);
    expect(data.profiles.base.speedAt(data.noteTimes[0])).toBe(0.3);
    expect(data.notePositions[1] - data.notePositions[0]).toBeCloseTo(0.3 * 60 / 192);
    expect(makePlayback(chart).notePositions).toEqual(data.noteTimes);
  });

  it("停止时保持视距，倒退后仍能找到远端重新入画的音符", () => {
    const { base } = makeScrollProfiles(chartWith(["SFL", 192, 192, 0], ["SLP", 576, 192, -2, 0]), true);
    expect(base.position(1.5)).toBe(1);
    expect(base.position(2)).toBe(1);
    expect(base.position(3)).toBe(2);
    expect(base.position(4)).toBe(0);
    expect(base.horizon(0, 0.5)).toBe(4.5);
    expect(base.horizon(1.5, 1)).toBe(6);
    expect(base.horizon(0, 1)).toBe(5);
  });

  it("局部变速按原轨道完整包含和起音时间选组，重叠取高编号，可提前影响入场", () => {
    const chart = chartWith(["SLP", 0, 192, 2, 1], ["SLP", 0, 192, 3, 2],
      ["SLA", 384, 0, 8, 24, 2], ["SLA", 384, 0, 12, 24, 1],
      ["TAP", 384, 4, 4], ["TAP", 384, 6, 4], ["TAP", 384, 10, 4], ["TAP", 408, 4, 4]);
    const data = makePlayback(chart, true);
    expect(data.noteCurves.map(curve => curve.position(2))).toEqual([4, 3, 2, 2]);
    expect(data.profiles.base.position(2)).toBe(2);
    expect(data.profiles.forPoint({ tick: 383.5, lane: 4, width: 4 }).position(2)).toBe(4);
  });

  it("局部停谱的速度提示与边缘光标同步，不影响另一组的加速", () => {
    const chart = chartWith(["SLP", 0, 384, 2, 1], ["SLP", 0, 384, 0, 2],
      ["SLA", 0, 0, 8, 384, 1], ["SLA", 0, 8, 8, 384, 2],
      ["TAP", 192, 0, 4], ["TAP", 192, 8, 4]);
    const { base, displayCurve, forPoint } = makeScrollProfiles(chart, true);
    expect(base.speedAt(1)).toBe(1);
    expect(forPoint(chart.notes[0]).speedAt(1)).toBe(2);
    expect(displayCurve(1)).toBe(forPoint(chart.notes[1]));
    expect(displayCurve(1).slowProgress(1, 6)).toBeCloseTo(0.5);
    expect(displayCurve(2)).toBe(base);
    expect(makeScrollProfiles(chart, false).displayCurve(1).slowProgress(1, 6)).toBe(-1);
  });

  it("末音同刻的变速保留给播放，静态标记只定位到有效小节", () => {
    const chart = chartWith(["SFL", 192, 96, 1], ["SFL", 384, 96, 0.5],
      ["SFL", 1152, 384, 0], ["TAP", 1152, 8, 4]);
    expect(chart.scrollChanges.map(s => s.tick)).toEqual([384]);
    expect(makeScrollProfiles(chart, true).base.speedAt(6)).toBe(0);
  });

  it("未分配到轨道的分组不产生变速标记或影响默认速度", () => {
    const chart = chartWith(["SLP", 0, 192, 100, 1], ["TAP", 96, 0, 4]);
    expect(chart.scrolls).toEqual([]);
    expect(makePlayback(chart, true).noteCurves[0].position(0.5)).toBe(0.5);
  });

  it("分割跨变速段的滑条，保持轨道连续并处理不同分组的两端", () => {
    const chart = chartWith(["SFL", 96, 96, -1], ["SLA", 384, 12, 4, 1, 1],
      ["SLD", 0, 0, 4, 384, 8, 4], ["HLD", 0, 12, 4, 384]);
    const data = makePlayback(chart, true);
    const slide = data.paths.filter(p => p.kind === "SLIDE");
    expect(slide.map(p => [p.tick, p.end, p.lane, p.endLane])).toEqual([[0, 96, 0, 2], [96, 192, 2, 4], [192, 384, 4, 8]]);
    const hold = data.paths.find(p => p.kind === "HOLD")!;
    expect(hold.fromCurve.position(2)).toBe(1);
    expect(hold.toCurve.position(2)).toBe(2);
    expect(makePlayback(chart).paths).toHaveLength(2);
  });

  it("后开始的变速段结束后恢复外层倍率，保留单 tick 的高速变化", () => {
    const { base } = makeScrollProfiles(chartWith(["SFL", 0, 384, 0.5], ["SFL", 96, 1, 500], ["DCM", 0, 500, 100]), true);
    expect(base.speedAt(0.5)).toBe(500);
    expect(base.speedAt(0.51)).toBe(0.5);
    expect(base.position(2)).toBeCloseTo(1 + 499.5 / 192);
    expect(base.horizon(0.5, 1)).toBeCloseTo(0.502);
  });
});
