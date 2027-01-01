import { deepStrictEqual } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { gzipSync, gunzipSync } from 'node:zlib';
import { chartCommands, decodeChart, encodeChart } from '../src/features/chart-preview/engine/chartCodec.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const snapshot = 'v0.9.0:src/data/jp/catalog.json';
const difficulties = { '02': 'EXP', '03': 'MAS', '04': 'ULT' };
const commands = new Set(chartCommands);
const headers = { RESOLUTION: 1, BPM_DEF: 4, MET_DEF: 2, T_JUDGE_ALL: 1, T_FINAL_RES: 1 };

export function parseChart(text) {
  const header = new Map();
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    const [kind, ...fields] = line.split('\t');
    if (Object.hasOwn(headers, kind)) {
      header.set(kind, fields.map(Number));
    } else if (commands.has(kind)) {
      const [measure, offset, ...params] = fields;
      const resolution = header.get('RESOLUTION')?.[0];
      const tick = Number(measure) * resolution + Number(offset);
      if (!Number.isSafeInteger(tick) || tick < 0 || !/^\d+$/.test(measure) ||
          !/^\d+$/.test(offset) || Number(offset) >= resolution) throw new Error('谱面时刻无效');
      rows.push([kind, tick, ...params.map(value => /^[A-Za-z]/.test(value) ? value : Number(value))]);
    }
  }
  for (const [name, length] of Object.entries(headers)) {
    const values = header.get(name);
    if (values?.length !== length || !values.every(value => Number.isFinite(value) && value > 0)) {
      throw new Error(`缺少有效的 ${name}`);
    }
  }
  return {
    resolution: header.get('RESOLUTION')[0],
    bpmDef: header.get('BPM_DEF'),
    metDef: header.get('MET_DEF'),
    total: header.get('T_JUDGE_ALL')[0],
    finalTick: header.get('T_FINAL_RES')[0],
    rows,
  };
}

export function buildChartPreview(catalog, directory) {
  const allowed = new Map();
  for (const chart of catalog) {
    if (!Object.values(difficulties).includes(chart.difficulty)) continue;
    const key = `${chart.id}:${chart.difficulty}`;
    if (allowed.has(key)) throw new Error(`曲库包含重复谱面 ${key}`);
    allowed.set(key, chart);
  }
  const index = { version: 1, entries: {} };
  const audit = { counts: { EXP: 0, MAS: 0, ULT: 0 }, skipped: [], missing: [], mismatches: [], noReference: [] };
  const segments = [];
  let offset = 0;
  for (const folder of readdirSync(directory).sort()) {
    const match = /^music(\d{4})$/.exec(folder);
    if (!match) continue;
    for (const file of readdirSync(join(directory, folder)).sort()) {
      if (!file.endsWith('.c2s')) continue;
      const path = join(folder, file);
      // Header MUSIC and DIFFICULT are often zero; both path components must agree.
      const parts = /^(\d{4})_(02|03|04)\.c2s$/.exec(file);
      const key = parts && parts[1] === match[1] ? `${Number(parts[1])}:${difficulties[parts[2]]}` : null;
      const chart = allowed.get(key);
      if (!chart) {
        audit.skipped.push(path);
        continue;
      }
      try {
        const source = parseChart(readFileSync(join(directory, path), 'utf8'));
        const segment = gzipSync(encodeChart(source), { level: 9 });
        deepStrictEqual(decodeChart(gunzipSync(segment)), source, '解码校验失败');
        segments.push(segment);
        index.entries[key] = [offset, segment.length];
        offset += segment.length;
        audit.counts[chart.difficulty]++;
        const reference = chart.notes?.total;
        const entry = { key, title: chart.title, total: source.total, reference: reference ?? null };
        if (!Number.isInteger(reference) || reference <= 0) audit.noReference.push(entry);
        else if (source.total !== reference) audit.mismatches.push(entry);
      } catch (error) {
        throw new Error(`${path}：${error.message}`, { cause: error });
      }
    }
  }
  audit.missing = [...allowed.keys()].filter(key => !index.entries[key]);
  return { index, pack: Buffer.concat(segments), audit };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { values } = parseArgs({ options: { catalog: { type: 'string' } } });
  const catalog = JSON.parse(values.catalog ? readFileSync(values.catalog, 'utf8')
    : execFileSync('git', ['show', snapshot], { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));
  const { index, pack, audit } = buildChartPreview(catalog, join(root, 'filtered_music'));
  if (!pack.length) throw new Error('未找到与曲库匹配的谱面，未写入文件');
  const output = join(root, '.cache/chart-preview');
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, 'charts.bin'), pack);
  writeFileSync(join(output, 'index.json'), JSON.stringify(index));
  writeFileSync(join(output, 'audit.json'), JSON.stringify(audit, null, 2) + '\n');
  console.log(`已验证并打包 ${Object.keys(index.entries).length} 张谱面，共 ${pack.length} 字节。`, audit.counts);
  console.log(`跳过 ${audit.skipped.length}，缺谱 ${audit.missing.length}，物量差异 ${audit.mismatches.length}，无参考物量 ${audit.noReference.length}。详见 ${output}/audit.json`);
}
