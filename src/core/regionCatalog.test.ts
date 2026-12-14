import { afterEach, describe, expect, it } from 'vitest';
import jpSources from '../data/jp/catalog-sources.json';
import type { SingleRating } from '../types';
import { createB50Export } from './b30Export';
import { CATALOG_DISPLAY_NAME, catalogByKey, installCatalogSnapshot } from './catalog';
import { getChartReleaseDate } from './chartReleaseDates';
import { calculateChartRating } from './rating';
import { getRegionCatalog } from './regionCatalog';

afterEach(() => installCatalogSnapshot(getRegionCatalog('cn')));

describe('region catalogs', () => {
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
    expect(catalogByKey.get('3003:MAS')).toMatchObject({ constant: null, level: '11+' });
    expect(catalogByKey.get('3078:ULT')?.constant).toBe(15.6);
    expect(catalogByKey.has('2586:ULT')).toBe(false);
  });

  it('keeps the JP audit consistent with confirmed, provisional and supplemented constants', () => {
    const { charts } = getRegionCatalog('jp');
    const audit = jpSources.constantAudit;
    const unresolved = charts.filter(c => c.constant === null).map(c => `${c.id}:${c.difficulty}`);
    expect(unresolved.sort()).toEqual([...audit.unresolvedKeys].sort());
    expect(unresolved).toEqual(['160:MAS', '3003:MAS']);
    expect(audit.unknown).toBe(unresolved.length);
    expect(audit.support + audit.previous + audit.supplement + audit.unknown).toBe(charts.length);
    installCatalogSnapshot(getRegionCatalog('jp'));
    expect(catalogByKey.get('2990:MAS')?.constant).toBe(12.5);
    expect(catalogByKey.get('278:MAS')?.constant).toBe(12);
    expect(catalogByKey.get('321:MAS')?.constant).toBe(13.7);
    expect(catalogByKey.get('3195:EXP')).toMatchObject({ noteDesigner: 'みぞれヤナギ', bpm: 200, notes: { total: 1961 } });
  });
});
