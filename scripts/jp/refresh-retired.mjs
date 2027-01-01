import { readFile, writeFile } from 'node:fs/promises';

// Run with local snapshots of the two pinned archives, in the order below.
const sources = {
  otogeDb: 'https://raw.githubusercontent.com/zvuc/otoge-db/4405d79d4a35d559fb15555b761dfe1f6f9a09c0/chunithm/data/music-ex-deleted.json',
  chuniPenguin: 'https://raw.githubusercontent.com/beer-psi/chuni-penguin/cc3c2aaf520fbfef6446e2f61cccc7829488e798/chuni_penguin/database/seeds/songs.json',
};
const [deletedFile, songsFile] = process.argv.slice(2);
if (!deletedFile || !songsFile) throw new Error('用法：node scripts/jp/refresh-retired.mjs music-ex-deleted.json songs.json');
const file = name => new URL('../../src/data/jp/' + name, import.meta.url);
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
const { date, snapshotUpdate } = await readJson(file('catalog-sources.json'));
const active = new Set((await readJson(file('catalog.json'))).map(chart => chart.id));
const songs = {};
function add({ id, title }) {
  if (!/^\d+$/.test(String(id)) || !title?.trim()) throw new Error('删除曲缺少 ID 或标题');
  if (active.has(String(id))) return;
  if (songs[id] && songs[id] !== title) throw new Error('删除曲 ID 冲突：' + id);
  songs[id] = title;
}

for (const song of await readJson(deletedFile)) {
  if (song.lev_mas && !song.we_kanji && song.deleted_date && song.deleted_date <= date.replaceAll('-', '')) add(song);
}
for (const song of await readJson(songsFile)) {
  if (song.removed && !song.available && song.release && song.release <= date
    && song.charts.some(chart => chart.difficulty === 'MAS')) add(song);
}
for (const id of snapshotUpdate.removedSongIds) {
  if (!active.has(id) && !songs[id]) throw new Error('删除曲档案缺失：' + id);
}
await writeFile(file('retired-songs.json'), JSON.stringify({ asOf: date, sources, songs }, null, 2) + '\n');
console.log('日服历史删除曲：' + Object.keys(songs).length);
