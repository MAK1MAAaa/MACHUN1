import { describe, expect, it } from 'vitest';
import { getRegionCatalog } from './regionCatalog';
import { EMPTY_STATE } from './storage';
import { applyWorkspaceAction, validateWorkspaceAction } from './workspaceActions';

const chart = getRegionCatalog('jp').charts.find(item => item.difficulty === 'MAS' && item.constant !== null)!;
const key = `${chart.id}:${chart.difficulty}`;
const charts = new Map([[key, chart]]);
const score = 1_005_000;
const musicDetail = { musicId: chart.id, level: 3, scoreMax: score };
const ratingDetail = { music: { name: chart.title }, difficulty: 3, score };

describe('workspace score file imports', () => {
  it.each([
    ['munet', { gameId: 'SDHD', userMusicDetailList: [musicDetail] }],
    ['rin', { userMusicDetailList: [musicDetail] }],
    ['rin', { data: { new_rating_list: [ratingDetail] } }],
    ['otogame', { data: { base_rating_list: [ratingDetail] } }],
  ] as const)('imports an original %s JSON into the MATE catalog', (source, payload) => {
    const input = { type: 'import', source, raw: JSON.stringify(payload), filename: 'scores.json' };
    validateWorkspaceAction(input, 'jp');
    const { state, report } = applyWorkspaceAction(EMPTY_STATE, input, charts, 'jp');
    expect(state.scores[key]).toMatchObject({ source, score, constant: chart.constant });
    expect(report).toMatchObject({ importedScores: 1, invalidEntries: 0 });
    expect(EMPTY_STATE.scores).toEqual({});
  });

  it.each([
    ['cn', 'munet'], ['cn', 'rin'], ['cn', 'otogame'], ['jp', 'lxns'], ['jp', 'unknown'],
  ] as const)('rejects the %s / %s source combination', (region, source) => {
    const input = { type: 'import', source, raw: '[]', filename: 'scores.json' };
    expect(() => validateWorkspaceAction(input, region)).toThrow();
    expect(() => applyWorkspaceAction(EMPTY_STATE, input, charts, region)).toThrow();
  });

  it('rejects MATE files with no recognizable score fields', () => {
    for (const raw of ['{}', '{"score":1005000}', '{"userMusicDetailList":[{"musicId":1}]}']) {
      const input = { type: 'import', source: 'rin', raw, filename: 'scores.json' };
      expect(() => applyWorkspaceAction(EMPTY_STATE, input, charts, 'jp')).toThrow('没有可识别的成绩');
    }
  });
});
