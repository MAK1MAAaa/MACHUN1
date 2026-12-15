import { describe, expect, it } from "vitest";
import { after, approachTime, makePlayback, playbackTime, projectedDepth, scrollSpeeds, wallDepth } from "./chartPlayback";
import { prepareChart } from "./chartPreview";

describe("谱面播放", () => {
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
