import { afterEach, describe, expect, it } from 'vitest';
import jpSources from '../../../data/jp/catalog-sources.json';
import { catalogByKey, installCatalogSnapshot } from '../../catalog';
import { getChartReleaseDate } from '../../catalog/chartReleaseDates';
import { getRegionCatalog } from '../../catalog/regionCatalog';

afterEach(() => installCatalogSnapshot(getRegionCatalog('cn')));

describe('JP catalog', () => {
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
