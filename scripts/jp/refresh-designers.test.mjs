import { describe, expect, it } from 'vitest';
import { updateDesigners } from './refresh-designers.mjs';

describe('日服谱师补录', () => {
  const chart = { id: '6', title: 'Song', difficulty: 'ULT', constant: 13.7 };
  const source = { official_idx: '6', title: 'Song', charts: {
    EXPERT: { notes_designer: null }, MASTER: { notes_designer: 'MAS' }, ULTIMA: { notes_designer: 'ULT', const: 14 },
  } };

  it('仅更新对应难度的署名，记录缺少的署名并保留原定数', () => {
    const exp = { ...chart, difficulty: 'EXP', constant: null };
    expect(updateDesigners([chart, exp], [source])).toEqual({
      charts: [{ ...chart, noteDesigner: 'ULT' }, exp], missing: ['6:EXP'],
    });
  });

  it('拒绝曲名冲突或已有署名丢失的快照', () => {
    expect(() => updateDesigners([chart], [{ ...source, title: 'Other' }])).toThrow('谱面不匹配');
    expect(() => updateDesigners([{ ...chart, difficulty: 'EXP', noteDesigner: 'A' }], [source])).toThrow('缺少已有署名');
  });
});
