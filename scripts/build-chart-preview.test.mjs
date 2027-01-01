import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decodeChart, encodeChart } from '../src/features/chart-preview/engine/chartCodec.ts';
import { buildChartPreview, parseChart } from './build-chart-preview.mjs';

const fixture = [
  'MUSIC 0', 'DIFFICULT 00', 'CREATOR Private', 'RESOLUTION 384',
  'BPM_DEF 160.125 160 270 90', 'MET_DEF 4 4', 'BPM 0 0 160.125', 'BPM 2 120 270',
  'MET 0 0 4 4', 'MET 2 120 8 7', 'SLP 1 0 160 -0.078125 2',
  'TAP 1 0 0 16', 'CHR 1 48 15 1 CE', 'SLC 1 192 4 3 288 5 6',
  'SXD 2 96 5 6 96 1 3 NCL LS', 'AIR 2 192 1 3 SLD', 'AHD 2 192 1 3 SLD 120 DEF',
  'ASC 2 312 1 3 CHR 5.0 0 -16 2 4.5 DEF', 'ALD 3 0 -16 2 12 4.5 48 31 16 5 PNK AxisZ',
  'T_JUDGE_ALL 15', 'T_FINAL_RES 1200',
].map(line => line.replaceAll(' ', '\t')).join('\r\n');

describe('离线谱面打包', () => {
  it('保留非等速时间轴、越界轨道、可选修饰符和跨小节端点，不包含作者等头部文本', () => {
    const data = encodeChart(parseChart(fixture));
    const decoded = decodeChart(data);
    expect(decoded).toEqual({
      resolution: 384, bpmDef: [160.125, 160, 270, 90], metDef: [4, 4], total: 15, finalTick: 1200,
      rows: [
        ['BPM', 0, 160.125], ['BPM', 888, 270], ['MET', 0, 4, 4], ['MET', 888, 8, 7],
        ['SLP', 384, 160, -0.078125, 2], ['TAP', 384, 0, 16], ['CHR', 432, 15, 1, 'CE'],
        ['SLC', 576, 4, 3, 288, 5, 6], ['SXD', 864, 5, 6, 96, 1, 3, 'NCL', 'LS'],
        ['AIR', 960, 1, 3, 'SLD'], ['AHD', 960, 1, 3, 'SLD', 120, 'DEF'],
        ['ASC', 1080, 1, 3, 'CHR', 5, 0, -16, 2, 4.5, 'DEF'],
        ['ALD', 1152, -16, 2, 12, 4.5, 48, 31, 16, 5, 'PNK', 'AxisZ'],
      ],
    });
    expect(Buffer.from(data).includes('Private')).toBe(false);
  });

  it('仅按目录和文件名匹配快照白名单，可按索引独立解压，物量差异不改曲库', () => {
    const directory = mkdtempSync(join(tmpdir(), 'machun-chart-preview-test-'));
    try {
      const folder = join(directory, 'music0007');
      mkdirSync(folder);
      writeFileSync(join(folder, '0007_02.c2s'), fixture);
      writeFileSync(join(folder, '0007_03.c2s'), fixture.replace('ALL\t15', 'ALL\t17'));
      for (const name of ['0007_01.c2s', '0007_04.c2s', '0008_03.c2s']) writeFileSync(join(folder, name), 'invalid');
      const catalog = [
        { id: '7', difficulty: 'ADV' }, { id: '7', difficulty: 'EXP', notes: { total: 12 } },
        { id: '7', difficulty: 'MAS', notes: { total: 0 } }, { id: '8', difficulty: 'MAS' },
      ];
      const { index, pack, audit } = buildChartPreview(catalog, directory);
      expect(index.version).toBe(1);
      expect(Object.keys(index.entries)).toEqual(['7:EXP', '7:MAS']);
      const [start, length] = index.entries['7:MAS'];
      expect(index.entries['7:EXP']).toEqual([0, start]);
      expect(start + length).toBe(pack.length);
      expect(decodeChart(gunzipSync(pack.subarray(start, start + length))).total).toBe(17);
      expect(audit.counts).toEqual({ EXP: 1, MAS: 1, ULT: 0 });
      expect(audit.skipped).toHaveLength(3);
      expect(audit.missing).toEqual(['8:MAS']);
      expect(audit.mismatches).toMatchObject([{ key: '7:EXP', total: 15, reference: 12 }]);
      expect(audit.noReference).toMatchObject([{ key: '7:MAS', total: 17 }]);
      expect(catalog[1].notes.total).toBe(12);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('拒绝无效时间、截断的速度参数和未知版本', () => {
    expect(() => parseChart(fixture.replace('TAP\t1\t0', 'TAP\t1\t384'))).toThrow('时刻');
    const chart = parseChart(fixture);
    chart.rows = [['SFL', 0, 96, -1.234567]];
    const data = encodeChart(chart);
    expect(() => decodeChart(data.subarray(0, -1))).toThrow('不完整');
    data[0] = 99;
    expect(() => decodeChart(data)).toThrow('格式');
  });
});
