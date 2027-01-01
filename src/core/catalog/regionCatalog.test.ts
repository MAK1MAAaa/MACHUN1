import { afterEach, describe, expect, it } from 'vitest';
import jpSources from '../../data/jp/catalog-sources.json';
import songAliases from '../../data/song-aliases.json';
import type { SingleRating } from '../../types/score';
import { createB50Export } from '../score/b30Export';
import { CATALOG_DISPLAY_NAME, catalogByKey, installCatalogSnapshot } from './index';
import { getChartReleaseDate } from './chartReleaseDates';
import { calculateChartRating } from '../score/rating';
import { buildRecordsRows, EMPTY_RECORDS_FILTERS } from '../../features/records/recordsView';
import { getRegionCatalog } from './regionCatalog';
import { normalizeSearchText } from './search';

afterEach(() => installCatalogSnapshot(getRegionCatalog('cn')));

describe('region catalogs', () => {
  it('matches each alias supplement to a known song and keeps normalized names unique', () => {
    const songs = new Map([...getRegionCatalog('cn').charts, ...getRegionCatalog('jp').charts]
      .map(chart => [chart.id, chart.title]));
    for (const [id, { title, aliases }] of Object.entries(songAliases)) {
      expect(songs.get(id), id).toBe(title);
      const names = new Set(aliases.map(normalizeSearchText));
      expect(names.size, title).toBe(aliases.length);
      expect(names.has('') || names.has(normalizeSearchText(title)), title).toBe(false);
    }
  });

  it.each(['cn', 'jp'] as const)('finds unplayed charts by original, supplemental and personal names in %s', region => {
    const { charts } = getRegionCatalog(region);
    const find = (query: string) => buildRecordsRows(charts, {}, { '2010': ['我的夜曲'] },
      { ...EMPTY_RECORDS_FILTERS, query }).map(row => row.chart.id);
    const song = charts.filter(chart => chart.id === '2010');
    expect(song.length).toBeGreaterThan(0);
    for (const query of ['夜驱', 'yoru NI kakeru', '我的夜曲']) {
      expect(find(query)).toEqual(song.map(chart => chart.id));
    }
    expect(find('草先生的数学课堂')).toContain('428');
    expect(find('阿列夫0')).toContain('428');
    expect(find('即刻轮回').includes('3102')).toBe(region === 'jp');
  });

  it('keeps regional credits for all published EXP, MAS and ULT charts apart from documented gaps', () => {
    for (const region of ['cn', 'jp'] as const) {
      const { charts } = getRegionCatalog(region);
      const missing = charts.filter(c => ['EXP', 'MAS', 'ULT'].includes(c.difficulty) && !c.noteDesigner)
        .map(c => `${c.id}:${c.difficulty}`);
      expect(missing.sort()).toEqual(region === 'cn' ? [] : [...jpSources.noteDesignerSource.missing].sort());
    }
  });

  it('uses each region’s metadata, constants and dates even for the same chart ID', () => {
    const chart = { id: '2739', difficulty: 'MAS' } as const;

    installCatalogSnapshot(getRegionCatalog('jp'));
    expect(CATALOG_DISPLAY_NAME).toBe('CHUNITHM MATE PLUS');
    expect(catalogByKey.get('2739:MAS')?.constant).toBe(15.6);
    expect(getChartReleaseDate(chart)).toBe('2025-02-27');

    installCatalogSnapshot(getRegionCatalog('cn'));
    expect(CATALOG_DISPLAY_NAME).toBe('中二节奏 2027');
    expect(catalogByKey.get('2739:MAS')?.constant).toBe(15.5);
    expect(getChartReleaseDate(chart)).toBe('2026-03-05');
  });

  it('uses the active region’s current version to group B50 records', () => {
    const mate = getRegionCatalog('jp');
    installCatalogSnapshot(mate);

    const records: SingleRating[] = ['242:MAS', '2739:MAS', '3188:MAS'].map(key => {
      const { id, title, difficulty, constant } = catalogByKey.get(key)!;
      return { id, title, difficulty, constant, score: 1_009_000,
        rating: calculateChartRating(1_009_000, constant), source: 'manual', updatedAt: mate.date };
    });
    const b50 = createB50Export(records, catalogByKey, mate.version);

    expect(b50.old30.filter(slot => slot !== null).map(slot => slot.id).sort()).toEqual(['242', '2739']);
    expect(b50.new20[0]?.id).toBe('3188');
  });

  it('loads Mate Plus additions, adjusted constants and unavailable charts', () => {
    installCatalogSnapshot(getRegionCatalog('jp'));
    expect(catalogByKey.get('3115:ULT')).toMatchObject({ constant: 14.2, level: '14', version: 'MATE PLUS' });
    expect(getChartReleaseDate({ id: '3115', difficulty: 'ULT' })).toBe('2026-12-10');
    expect(catalogByKey.get('2384:MAS')).toMatchObject({ constant: 15, level: '15' });
    expect(catalogByKey.get('3003:MAS')).toMatchObject({ constant: 11.8, level: '11+' });
    expect(catalogByKey.get('3019:MAS')).toMatchObject({ constant: 13.7, level: '13+' });
    expect(catalogByKey.get('3078:ULT')?.constant).toBe(15.6);
    expect(catalogByKey.has('2586:ULT')).toBe(false);
  });

  it('dates the new JP songs and the additional ULT without redating the original charts', () => {
    const jp = getRegionCatalog('jp');
    installCatalogSnapshot(jp);
    expect(jp.date).toBe('2026-12-24');
    expect(jp.charts).toHaveLength(jpSources.coverage.expectedCharts);
    expect(jp.charts.filter(c => getChartReleaseDate(c) === jp.date)).toHaveLength(13);
    for (const [id, constant] of [['3189', 13.6], ['3117', 14.4], ['3118', 13.3]] as const) {
      const charts = jp.charts.filter(c => c.id === id);
      expect(charts.map(c => c.difficulty)).toEqual(['BAS', 'ADV', 'EXP', 'MAS']);
      expect(charts.every(c => getChartReleaseDate(c) === jp.date && c.version === 'MATE PLUS')).toBe(true);
      expect(catalogByKey.get(`${id}:MAS`)?.constant).toBe(constant);
    }
    expect(catalogByKey.get('798:ULT')).toMatchObject({ constant: 15, version: 'AMAZON PLUS', notes: { total: 2670 } });
    expect(getChartReleaseDate({ id: '798', difficulty: 'ULT' })).toBe(jp.date);
    expect(getChartReleaseDate({ id: '798', difficulty: 'MAS' })).toBe('2019-10-03');
  });

  it('keeps the JP audit consistent with confirmed, provisional and supplemented constants', () => {
    const { charts } = getRegionCatalog('jp');
    const audit = jpSources.constantAudit;
    const unresolved = charts.filter(c => c.constant === null).map(c => `${c.id}:${c.difficulty}`);
    expect(unresolved.sort()).toEqual([...audit.unresolvedKeys].sort());
    expect(unresolved).toEqual([]);
    expect(audit.unknown).toBe(unresolved.length);
    expect(audit.support + audit.previous + audit.supplement + audit.unknown).toBe(charts.length);
    installCatalogSnapshot(getRegionCatalog('jp'));
    expect(catalogByKey.get('160:MAS')?.constant).toBe(12.2);
    expect(catalogByKey.get('2990:MAS')?.constant).toBe(12.5);
    expect(catalogByKey.get('278:MAS')?.constant).toBe(12);
    expect(catalogByKey.get('321:MAS')?.constant).toBe(13.7);
    expect(catalogByKey.get('3195:EXP')).toMatchObject({ noteDesigner: 'みぞれヤナギ', bpm: 200, notes: { total: 1961 } });
  });
});
