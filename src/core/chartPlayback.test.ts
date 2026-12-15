import { describe, expect, it } from "vitest";
import { after, approachTime, collectHits, makeChangeCue, makePlayback, playbackTime, projectedDepth, scrollSpeeds, wallDepth } from "./chartPlayback";
import { prepareChart } from "./chartPreview";

describe("谱面播放", () => {
  it("独立显示 BPM 与滚速相反的变化，停止和恢复也能判断方向", () => {
    const tempo = makeChangeCue(), scroll = makeChangeCue();
    expect([tempo(176, 0), scroll(1, 0)]).toEqual([null, null]);
    expect([tempo(220, 20), scroll(0, 20)]).toEqual(["up", "down"]);
    expect([tempo(220, 800), scroll(0, 800)]).toEqual([null, null]);
    expect([tempo(170, 820), scroll(1, 820)]).toEqual(["down", "up"]);
  });

  it("密集变速合并为持续提示，按真实时间更新净方向并消退", () => {
    const cue = makeChangeCue();
    cue(1, 0);
    expect(cue(2, 10)).toBe("up");
    for (let ms = 20; ms <= 300; ms += 10) {
      expect(cue(ms % 20 ? 1 : 0, ms)).toBe("up");
    }
    expect(cue(0, 350)).toBe("down");
    expect(cue(0, 750)).toBe("down");
    expect(cue(0, 900)).toBeNull();
  });

  it("变速切开的表演线保留指定色，透明线仍保留判定，零间隔不产生打击", () => {
    const chart = prepareChart({
      resolution: 384, bpmDef: [150, 150, 150, 150], metDef: [4, 4], total: 3, finalTick: 768,
      rows: [
        ["ALD", 0, 3, 2, 0, 1, 384, 3, 2, 1, "VLT"],
        ["SFL", 96, 96, 0.5],
        ["ALD", 192, 8, 2, 48, 2, 96, 8, 2, 2, "NON"],
        ["ASD", 384, 2, 4, "ASC", 3, 96, 4, 4, 3, "GRN"],
      ],
    });
    expect(chart.paths.map(p => p.airColor)).toEqual(["VLT", "GRN"]);
    expect(chart.notes.map(n => n.tick)).toEqual([192, 240, 480]);
    expect(makePlayback(chart, true).paths.map(p => [p.tick, p.airColor])).toEqual([
      [0, "VLT"], [96, "VLT"], [192, "VLT"], [384, "GRN"],
    ]);
  });

  it("末音在变拍小节中间时立即停止，丢帧也能触发完整和弦", () => {
    const chart = prepareChart({
      resolution: 384, bpmDef: [120, 120, 240, 120], metDef: [4, 4], total: 2, finalTick: 480,
      rows: [["MET", 384, 8, 3], ["BPM", 384, 240], ["TAP", 480, 0, 4], ["FLK", 480, 12, 4, "L"]],
    });
    const data = makePlayback(chart);
    expect(data.noteTimes[1]).toBe(2.25);
    expect(data.duration).toBe(2.25);
    expect([...data.measures]).toEqual([0, 2]);
    expect(data.beats.slice(-2)).toEqual([2, 2.125]);
    expect(chart.measures).toHaveLength(2);
    expect(chart.finalTick).toBe(480);
    const keys = new Int32Array(16);
    collectHits(keys, data, playbackTime({ from: 2, since: 0, rate: 1 }, 270, data.duration), 2, 1);
    expect([keys[0], keys[15]]).toEqual([0, 1]);
    collectHits(keys, data, data.duration + 0.14, 2, 1);
    expect(keys.every(i => i === -1)).toBe(true);
  });

  it("最后一音在小节线上时不添加空小节或最短延时", () => {
    const data = makePlayback(prepareChart({
      resolution: 384, bpmDef: [120, 120, 120, 120], metDef: [4, 4], total: 1, finalTick: 384,
      rows: [["MET", 384, 384, 1], ["TAP", 384, 4, 4]],
    }));
    expect(data.duration).toBe(2);
    expect([...data.measures]).toEqual([0]);
  });

  it("以长线末次判定为准，不截在最后一个离散打击，也不等待表演线", () => {
    const data = makePlayback(prepareChart({
      resolution: 384, bpmDef: [120, 120, 120, 120], metDef: [4, 4], total: 4, finalTick: 192,
      rows: [["ALD", 0, 4, 2, 48, 1, 192, 4, 2, 1, "VLT"],
        ["ALD", 0, 8, 2, 0, 2, 384, 8, 2, 2, "GRN"]],
    }), true);
    expect(data.noteTimes.at(-1)).toBe(0.75);
    expect(data.duration).toBe(1);
    expect(data.ends.at(-1)).toBe(2);
  });

  it("同轨叠键只保留最近一次打击，忽略地雷、出界音符和滑条释放", () => {
    const data = makePlayback(prepareChart({
      resolution: 384, bpmDef: [120, 120, 120, 120], metDef: [4, 4], total: 6, finalTick: 384,
      rows: [
        ["SLD", 0, 4, 4, 192, 4, 4], ["TAP", 180, 8, 8], ["TAP", 192, -5, 4],
        ["TAP", 192, -2, 4], ["MNE", 192, 2, 4], ["TAP", 192, 14, 4], ["AIR", 192, 14, 4, "TAP"],
      ],
    }));
    const keys = new Int32Array(16);
    collectHits(keys, data, 1.02, 0, 1);
    expect([...keys].map(i => data.notes[i]?.tick ?? -1)).toEqual(
      [192, 192, -1, -1, -1, -1, -1, -1, 180, 180, 180, 180, 180, 180, 192, 192]);
    expect(keys[14]).toBe(keys[15]);
    collectHits(keys, data, 1.02, 1.01, 1);
    expect(keys.every(i => i === -1)).toBe(true);
  });

  it("暂停和跳转不补闪，慢放时闪光仍按实际经过的时间消退", () => {
    const data = makePlayback(prepareChart({
      resolution: 384, bpmDef: [120, 120, 120, 120], metDef: [4, 4], total: 1, finalTick: 384,
      rows: [["TAP", 192, 0, 16]],
    }));
    const keys = new Int32Array(16);
    collectHits(keys, data, 1, 0, 1);
    expect(keys.every(i => i === 0)).toBe(true);
    collectHits(keys, data, 1.01, Infinity, 1);
    expect(keys.every(i => i === -1)).toBe(true);
    collectHits(keys, data, 1.05, 0, 0.25);
    expect(keys.every(i => i === -1)).toBe(true);
    collectHits(keys, data, 0.95, 0, 1);
    expect(keys.every(i => i === -1)).toBe(true);
  });

  it("以时间差推进，暂停、丢帧、变更倍速和到达结尾都不会使位置漂移", () => {
    const clock = { from: 3, since: 1000, rate: 1 };
    expect(playbackTime(clock, 900, 6)).toBe(3);
    const paused = { from: playbackTime(clock, 2500, 6), since: null, rate: 0.5 };
    expect(playbackTime(paused, 8000, 6)).toBe(4.5);
    const resumed = { ...paused, since: 8000 };
    expect(playbackTime(resumed, 9000, 6)).toBe(5);
    expect(playbackTime(resumed, 15000, 6)).toBe(6);
  });

  it("按实际变速和变拍定位，同时下落的音符与跨过定位点的长条都保留", () => {
    const playback = makePlayback(prepareChart({
      resolution: 384, bpmDef: [120, 120, 240, 120], metDef: [4, 4], total: 8, finalTick: 768,
      rows: [
        ["BPM", 384, 240], ["MET", 384, 8, 4],
        ["TAP", 384, 0, 4], ["TAP", 384, 4, 4], ["HLD", 192, 8, 4, 48], ["HLD", 0, 12, 4, 672],
      ],
    }));
    expect([...playback.measures]).toEqual([0, 2, 2.5]);
    expect(playback.beats.slice(4, 8)).toEqual([2, 2.125, 2.25, 2.375]);
    expect(playback.duration).toBe(3);
    expect(after(playback.noteTimes, 2) - after(playback.noteTimes, 1.99)).toBe(2);
    expect(after(playback.through, 2)).toBe(0);
    expect(after(playback.through, 2.75)).toBe(2);
    expect(after(playback.measures, 2.5) - 1).toBe(2);
  });

  it("流速只影响可见时长，挡板从远端遮挡，判定线位置固定", () => {
    expect(scrollSpeeds.slice(0, 3)).toEqual([1, 1.25, 1.5]);
    expect(scrollSpeeds.slice(-7)).toEqual([14.75, 15, 16, 17, 18, 19, 20]);
    expect(approachTime(4)).toBe(approachTime(8) * 2);
    expect(projectedDepth(wallDepth(0), 0.4)).toBe(1);
    expect(projectedDepth(wallDepth(8), 0.4)).toBeGreaterThan(0.5);
    expect(wallDepth(15)).toBe(0);
    expect(wallDepth(16)).toBe(0);
    for (const speed of scrollSpeeds) expect(projectedDepth(0 / approachTime(speed), 0.4)).toBe(0);
  });
});
