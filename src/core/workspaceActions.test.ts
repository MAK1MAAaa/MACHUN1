import { describe, expect, it } from 'vitest';
import type { LocalState } from '../types/workspace';
import type { SingleRating } from '../types/score';
import { chartKey } from './catalog/chartKey';
import { calculateChartRating } from './score/rating';
import { getRegionCatalog } from './catalog/regionCatalog';
import { EMPTY_STATE } from './storage';
import { applyWorkspaceAction, validateWorkspaceAction } from './workspaceActions';

const chart = getRegionCatalog('jp').charts.find(item => item.difficulty === 'MAS' && item.constant !== null)!;
const key = `${chart.id}:${chart.difficulty}`;
const charts = new Map([[key, chart]]);
const score = 1_005_000;
const musicDetail = { musicId: chart.id, level: 3, scoreMax: score };
const ratingDetail = { music: { name: chart.title }, difficulty: 3, score };

describe('Japanese workspace score corrections', () => {
  const original: SingleRating = {
    id: chart.id, title: chart.title, difficulty: chart.difficulty, constant: null,
    score, rating: null, source: 'rin', combo: 'aj', fullChain: 'gold', clear: 'hard',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };

  it('can lower a synced score using the current chart while preserving its achievements', () => {
    const state = { ...EMPTY_STATE, scores: { [key]: original } };
    const corrected = 990_000;
    const result = applyWorkspaceAction(state, { type: 'edit', key, score: String(corrected) }, charts, 'jp');
    expect(result.state.scores[key]).toMatchObject({
      score: corrected, constant: chart.constant, rating: calculateChartRating(corrected, chart.constant),
      source: 'manual', combo: 'aj', fullChain: 'gold', clear: 'hard',
    });
    expect(result.state.scores[key].updatedAt).not.toBe(original.updatedAt);
    expect(state.scores[key]).toBe(original);
    expect(() => applyWorkspaceAction(state, { type: 'manual', key, score: String(corrected) }, charts, 'jp'))
      .toThrow('已有成绩');
  });

  it('deletes only the selected difficulty and allows retrying a completed deletion', () => {
    const other = { ...original, difficulty: 'EXP' } satisfies SingleRating;
    const otherKey = chartKey(other);
    const state: LocalState = {
      ...EMPTY_STATE,
      scores: { [key]: original, [otherKey]: other },
      nicknameOverrides: { [chart.id]: ['测试别名'] },
    };
    const input = { type: 'delete', key };
    const result = applyWorkspaceAction(state, input, charts, 'jp').state;
    expect(result.scores).toEqual({ [otherKey]: other });
    expect(result.nicknameOverrides).toEqual(state.nicknameOverrides);
    expect(state.scores).toHaveProperty(key, original);
    expect(applyWorkspaceAction(result, input, charts, 'jp').state).toBe(result);
  });

  it('rejects stale edits, invalid scores, and actions targeting charts outside the current catalog', () => {
    const state = { ...EMPTY_STATE, scores: { [key]: original } };
    const edit = { type: 'edit', key, score: '1000000' };
    expect(() => applyWorkspaceAction(EMPTY_STATE, edit, charts, 'jp')).toThrow('成绩已不存在');
    expect(() => applyWorkspaceAction(state, { ...edit, score: '1010001' }, charts, 'jp')).toThrow('整数');
    expect(() => applyWorkspaceAction(state, { ...edit, key: 'unknown:MAS' }, charts, 'jp')).toThrow('不在当前曲库');
    expect(() => applyWorkspaceAction(state, { type: 'delete', key: 'unknown:MAS' }, charts, 'jp')).toThrow('不在当前曲库');
  });

  it.each(['manual', 'edit', 'delete'])('rejects the %s action on the Chinese workspace even for a shared chart', type => {
    const input = { type, key, score: '1000000' };
    const state = { ...EMPTY_STATE, scores: { [key]: { ...original, source: 'lxns' as const } } };
    expect(() => validateWorkspaceAction(input, 'cn')).toThrow('国服仅支持落雪成绩');
    expect(() => applyWorkspaceAction(state, input, charts, 'cn')).toThrow('国服仅支持落雪成绩');
    expect(state.scores[key].score).toBe(score);
  });
});

describe('workspace score file imports', () => {
  it.each([
    ['munet', { gameId: 'SDHD', userMusicDetailList: [musicDetail] }],
    ['rin', { userMusicDetailList: [musicDetail] }],
    ['rin', { data: { new_rating_list: [ratingDetail] } }],
    ['otogame', { data: { base_rating_list: [ratingDetail] } }],
    ['lxns', { success: true, data: [{ id: chart.id, level_index: 3, score }] }],
  ] as const)('imports an original %s JSON into the MATE catalog', (source, payload) => {
    const input = { type: 'import', source, raw: JSON.stringify(payload), filename: 'scores.json' };
    validateWorkspaceAction(input, 'jp');
    const { state, report } = applyWorkspaceAction(EMPTY_STATE, input, charts, 'jp');
    expect(state.scores[key]).toMatchObject({ source, score, constant: chart.constant });
    expect(report).toMatchObject({ importedScores: 1, invalidEntries: 0 });
    expect(EMPTY_STATE.scores).toEqual({});
  });

  it.each([
    ['cn', 'munet'], ['cn', 'rin'], ['cn', 'otogame'], ['jp', 'unknown'],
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
