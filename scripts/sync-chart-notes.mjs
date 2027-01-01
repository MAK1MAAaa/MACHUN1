import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const music = fileURLToPath(new URL('../filtered_music/', import.meta.url));
const parts = { ALL: 'total', TAP: 'tap', HLD: 'hold', SLD: 'slide', AIR: 'air', FLK: 'flick' };
const difficulties = { EXP: '02', MAS: '03', ULT: '04' };

function readCounts(file) {
  const counts = {};
  const source = readFileSync(file, 'utf8');
  for (const [, key, value] of source.matchAll(/^T_JUDGE_(\w+)[ \t]+(\d+)[ \t]*$/gm)) {
    if (!Object.hasOwn(parts, key)) continue;
    const name = parts[key];
    if (Object.hasOwn(counts, name)) throw new Error(`${file} 重复的 T_JUDGE_${key}`);
    counts[name] = Number(value);
  }
  for (const [key, name] of Object.entries(parts)) {
    if (!Number.isSafeInteger(counts[name])) throw new Error(`${file} 缺少有效的 T_JUDGE_${key}`);
  }
  const { total, tap, hold, slide, air, flick } = counts;
  if (!total || total !== tap + hold + slide + air + flick) throw new Error(`${file} 物量合计与 T_JUDGE_ALL 不符`);
  return { total, tap, hold, slide, air, flick };
}

export function syncChartNotes(catalog, directory = music) {
  let matched = 0;
  let changed = 0;
  let totalsChanged = 0;
  const charts = catalog.map(chart => {
    if (!Object.hasOwn(difficulties, chart.difficulty) || !/^\d{1,4}$/.test(chart.id)) return chart;
    const id = chart.id.padStart(4, '0');
    const file = join(directory, 'music' + id, `${id}_${difficulties[chart.difficulty]}.c2s`);
    if (!existsSync(file)) return chart;
    matched++;
    const notes = readCounts(file);
    if (Object.values(parts).every(key => chart.notes[key] === notes[key])) return chart;
    changed++;
    if (notes.total !== chart.notes.total) totalsChanged++;
    return { ...chart, notes };
  });
  return { charts, matched, changed, totalsChanged };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const regions = ['cn', 'jp'].map(region => {
    const name = `${region}/catalog.json`;
    const file = new URL('../src/data/' + name, import.meta.url);
    const catalog = JSON.parse(readFileSync(file, 'utf8'));
    return { name, file, ...syncChartNotes(catalog) };
  });
  if (!regions.some(region => region.matched)) throw new Error('filtered_music 中未找到匹配的 .c2s 谱面');
  for (const { name, file, charts, matched, changed, totalsChanged } of regions) {
    if (changed) writeFileSync(file, JSON.stringify(charts, null, 2) + '\n');
    console.log(`${name} 匹配 ${matched} 张，更新总物量 ${totalsChanged} 张，仅更新分类 ${changed - totalsChanged} 张`);
  }
}
