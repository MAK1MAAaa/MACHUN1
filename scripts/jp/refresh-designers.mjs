import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { noteDesignerName } from '../note-designer.mjs';

const songsUrl = 'https://static.chunisupport.net/v1/songs.json';
const difficulties = { EXP: 'EXPERT', MAS: 'MASTER', ULT: 'ULTIMA' };

export function updateDesigners(catalog, songs) {
  const byId = new Map(songs.map(song => [song.official_idx, song]));
  if (byId.size !== songs.length) throw new Error('ChuniSupport 曲目 ID 重复');
  const missing = [];
  const charts = catalog.map(chart => {
    const { id, title, difficulty, noteDesigner: previous, ...rest } = chart;
    const name = difficulties[difficulty];
    if (!name) return chart;
    const song = byId.get(id);
    const source = song?.charts?.[name];
    const key = `${id}:${difficulty}`;
    if (song?.title !== title || !source) throw new Error(`ChuniSupport 谱面不匹配：${key} ${title}`);
    const noteDesigner = noteDesignerName(source.notes_designer);
    if (!noteDesigner && previous) throw new Error(`ChuniSupport 缺少已有署名：${key}`);
    if (!noteDesigner) missing.push(key);
    return { id, title, difficulty, noteDesigner, ...rest };
  });
  return { charts, missing };
}

async function loadSongs(filename) {
  if (filename) return readFile(filename, 'utf8');
  const response = await fetch(songsUrl, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`ChuniSupport 下载失败（${response.status}）`);
  return response.text();
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file:').href) {
  const directory = new URL('../../src/data/jp/', import.meta.url);
  const file = name => new URL(name, directory);
  const catalog = JSON.parse(await readFile(file('catalog.json'), 'utf8'));
  const metadata = JSON.parse(await readFile(file('catalog-sources.json'), 'utf8'));
  const raw = await loadSongs(process.argv[2]);
  const { charts, missing } = updateDesigners(catalog, JSON.parse(raw).songs);
  metadata.noteDesignerSource = { songsUrl, sha256: createHash('sha256').update(raw).digest('hex'), missing };
  await writeFile(file('catalog.json'), JSON.stringify(charts, null, 2) + '\n');
  await writeFile(file('catalog-sources.json'), JSON.stringify(metadata, null, 2) + '\n');
  console.log(`日服已收录 ${charts.filter(chart => chart.noteDesigner).length} 张谱面署名，缺少 ${missing.length} 张。`);
}
