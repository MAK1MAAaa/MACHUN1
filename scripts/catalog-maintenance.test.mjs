import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it('各服刷新仅写自己的曲库，共用物量同步保留同一谱面的两套定数', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'machun-catalog-'));
  const data = join(root, 'src/data');
  const save = (file, value) => writeFileSync(join(data, file), JSON.stringify(value));
  const load = file => JSON.parse(readFileSync(join(data, file), 'utf8'));
  const run = (script, ...args) => execFileSync(process.execPath, [join(root, 'scripts', script), ...args], { cwd: data });
  try {
    cpSync(new URL('.', import.meta.url), join(root, 'scripts'), { recursive: true });
    for (const name of ['cn', 'jp']) mkdirSync(join(data, name), { recursive: true });
    save('cn/catalog-sources.json', { date: '2024-01-01', gameVersion: 10000 });
    save('cn/chart-release-dates.json', { '9:MAS': '2023-01-01' });
    const jp = [{ id: '6', title: 'Song', difficulty: 'MAS', constant: 13.8, notes: { total: 15 } }];
    save('jp/catalog.json', jp);
    save('jp/catalog-sources.json', { date: '2024-03-01', snapshotUpdate: { removedSongIds: ['9'] } });
    save('songs.json', {
      versions: [{ version: 10000, title: 'CHUNITHM' }],
      songs: [{ id: 6, title: 'Song', genre: 'VARIETY', version: 10000,
        difficulties: [{ difficulty: 3, level: '13', level_value: 13.1 }] }],
    });
    save('aliases.json', { aliases: [] });
    run('cn/refresh-catalog.mjs', '10000', '2024-02-01', 'songs.json', 'aliases.json');
    expect(load('cn/catalog-sources.json').retiredChartKeys).toEqual(['9:MAS']);
    expect(load('cn/chart-release-dates.json')).toEqual({ '6:MAS': null });
    expect(load('cn/song-chart-details.json')).toEqual([]);
    expect(load('jp/catalog.json')).toEqual(jp);

    save('designers.json', { songs: [{ official_idx: '6', title: 'Song', charts: { MASTER: { notes_designer: 'JP' } } }] });
    save('deleted.json', [{ id: 9, title: 'Removed', lev_mas: '12', deleted_date: '20240203' }]);
    save('archive.json', []);
    run('jp/refresh-designers.mjs', 'designers.json');
    run('jp/refresh-retired.mjs', 'deleted.json', 'archive.json');
    expect(load('jp/retired-songs.json').songs).toEqual({ 9: 'Removed' });
    expect(load('cn/catalog.json')[0].noteDesigner).toBeUndefined();

    const music = join(root, 'filtered_music/music0006');
    mkdirSync(music, { recursive: true });
    writeFileSync(join(music, '0006_03.c2s'), 'T_JUDGE_ALL 1\nT_JUDGE_TAP 1\nT_JUDGE_HLD 0\nT_JUDGE_SLD 0\nT_JUDGE_AIR 0\nT_JUDGE_FLK 0');
    run('sync-chart-notes.mjs');
    expect(load('cn/catalog.json')[0]).toMatchObject({ constant: 13.1, notes: { total: 1 } });
    expect(load('jp/catalog.json')[0]).toMatchObject({ constant: 13.8, noteDesigner: 'JP', notes: { total: 1 } });
    expect(readdirSync(data)).not.toContain('catalog.json');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
