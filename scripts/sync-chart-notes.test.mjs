import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { syncChartNotes } from './sync-chart-notes.mjs';

const chart = {
  id: '7', difficulty: 'MAS', constant: 13.4, level: '13',
  notes: { total: 15, tap: 2, hold: 1, slide: 3, air: 4, flick: 5 },
};
const counts = [
  'MUSIC\t0', 'DIFFICULT\t00', 'T_NOTE_ALL\t8', 'T_JUDGE_TAP\t1', 'T_JUDGE_HLD\t2',
  'T_JUDGE_SLD\t3', 'T_JUDGE_AIR\t4', 'T_JUDGE_FLK\t5', 'T_JUDGE_ALL\t15',
].join('\r\n');

describe('本地谱面物量同步', () => {
  let directory;
  let folder;
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'machun-notes-'));
    folder = join(directory, 'music0007');
    mkdirSync(folder);
  });
  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  it('按文件名分别读取判定数，保留区服定数，缺谱不改，重复同步无变化', () => {
    writeFileSync(join(folder, '0007_03.c2s'), counts);
    writeFileSync(join(folder, '0007_02.c2s'), counts.replace('FLK\t5', 'FLK\t0').replace('ALL\t15', 'ALL\t10'));
    writeFileSync(join(folder, '0008_03.c2s'), 'invalid');
    const original = [chart, { ...chart, difficulty: 'EXP', constant: 9 }, { ...chart, id: '8' }, { ...chart, difficulty: 'ULT' }];
    const result = syncChartNotes(original, directory);
    expect(result).toMatchObject({ matched: 2, changed: 2, totalsChanged: 1 });
    const notes = { total: 15, tap: 1, hold: 2, slide: 3, air: 4, flick: 5 };
    expect(result.charts).toEqual([
      { ...chart, notes }, { ...original[1], notes: { ...notes, total: 10, flick: 0 } }, ...original.slice(2),
    ]);
    expect(syncChartNotes(result.charts, directory).changed).toBe(0);
    expect(syncChartNotes(original, join(directory, 'absent')).charts).toEqual(original);
  });

  it.each([
    [counts.replace('T_JUDGE_HLD', 'T_REC_HLD'), /T_JUDGE_HLD/],
    [counts + '\r\nT_JUDGE_TAP\t2', /重复/],
    [counts.replace('ALL\t15', 'ALL\t20'), /合计/],
  ])('拒绝不完整、重复或合计错误的判定数 %#', (data, error) => {
    writeFileSync(join(folder, '0007_03.c2s'), data);
    expect(() => syncChartNotes([chart], directory)).toThrow(error);
  });
});
