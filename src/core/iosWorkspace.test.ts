import { describe, expect, it } from 'vitest';
import type { WorkspaceSnapshot } from '../accountTypes';
import { catalogByKey } from './catalog';
import type { callIos } from './iosBridge';
import { createIosApiFetch } from './iosWorkspace';
import { getRegionCatalog } from './regionCatalog';
import { EMPTY_STATE } from './storage';
import { createSyncClient } from './syncClient';

function createTestPhone() {
  const stored = new Map<string, object>();
  const requests: Record<string, unknown>[] = [];
  const operations: string[] = [];
  const coverRequests: { operation: string; params: Record<string, unknown> }[] = [];
  let keychainToken: string | null = null;
  let rejectWrite = false;
  let playerName = '测试玩家';
  let getScores: () => Promise<unknown> = async () => [];
  const bridge = (async (operation, params = {}) => {
    operations.push(operation);
    const storageKey = `${params.region}:${params.key}`;
    switch (operation) {
      case 'storage.read': return structuredClone(stored.get(storageKey) ?? null);
      case 'storage.write':
        if (rejectWrite && params.key === 'workspace') throw new Error('database failure');
        stored.set(storageKey, structuredClone(params.value as object));
        return true;
      case 'token.present': return Boolean(keychainToken);
      case 'token.write':
        keychainToken = params.token as string | null;
        return true;
      case 'covers.status':
      case 'covers.start':
        coverRequests.push({ operation, params });
        return { state: operation === 'covers.start' ? 'downloading' : 'idle', total: 1, cached: 0, failed: 0 };
      case 'lxns.request': {
        requests.push(params);
        const token = params.token ?? keychainToken;
        if (token !== 'working-token') return { status: 401, body: '' };
        const data = params.scores ? await getScores() : { friend_code: 123, name: playerName };
        return { status: 200, body: JSON.stringify({ success: true, data }) };
      }
      default: throw new Error('unexpected operation');
    }
  }) as typeof callIos;

  return {
    bridge, stored, requests, operations, coverRequests,
    setPlayerName(name: string) { playerName = name; },
    setScores(loader: typeof getScores) { getScores = loader; },
    rejectWrites() { rejectWrite = true; },
  };
}

const chart = catalogByKey.get('3:MAS')!;
const chartId = `${chart.id}:${chart.difficulty}`;

function action(local: typeof fetch, body: object) {
  return local('/api/workspace/actions', { method: 'POST', body: JSON.stringify(body) });
}

function importScore(id: string, score: number) {
  return { type: 'import', source: 'lxns', filename: 'scores.csv', raw: `id,level_index,score\n${id},3,${score}` };
}

async function workspace(local: typeof fetch): Promise<WorkspaceSnapshot> {
  return (await local('/api/workspace')).json();
}

describe('iOS workspace', () => {
  it('downloads MATE artwork by approved JPEG filename and keeps CN song IDs separate', async () => {
    const phone = createTestPhone();
    const cn = createIosApiFetch(phone.bridge, 'cn');
    const jp = createIosApiFetch(phone.bridge, 'jp');

    expect((await cn('/api/covers/status')).ok).toBe(true);
    expect((await jp('/api/covers/status?region=jp')).ok).toBe(true);
    expect((await jp('/api/covers/download?region=jp', { method: 'POST' })).ok).toBe(true);
    expect((await jp('/api/covers/status?region=cn')).status).toBe(400);

    const [cnStatus, jpStatus, jpStart] = phone.coverRequests;
    expect(cnStatus).toMatchObject({ operation: 'covers.status', params: { songIds: expect.arrayContaining(['3']) } });
    expect(cnStatus.params).not.toHaveProperty('filenames');
    expect(jpStatus).toMatchObject({ operation: 'covers.status', params: { filenames: expect.arrayContaining(['9ed72f77163e7346.jpg']) } });
    expect(jpStatus.params).not.toHaveProperty('songIds');
    const names = jpStatus.params.filenames as string[];
    expect(names.every(name => /^[A-Za-z0-9_-]+\.jpg$/.test(name))).toBe(true);
    expect(new Set(names).size).toBe(names.length);
    expect(jpStart).toEqual({ operation: 'covers.start', params: jpStatus.params });
    expect(phone.coverRequests).toHaveLength(3);
  });

  it('uses a separate workspace and chart index for MATE and keeps LXNS confined to CN', async () => {
    const phone = createTestPhone();
    const cn = createIosApiFetch(phone.bridge, 'cn');
    const jp = createIosApiFetch(phone.bridge, 'jp');
    const key = '2739:MAS';
    const cnChart = getRegionCatalog('cn').charts.find(chart => `${chart.id}:${chart.difficulty}` === key)!;
    const jpChart = getRegionCatalog('jp').charts.find(chart => `${chart.id}:${chart.difficulty}` === key)!;
    expect(cnChart.constant).not.toBe(jpChart.constant);

    const cnClient = createSyncClient(cn);
    await cnClient.bind('working-token');
    expect((await action(cn, { type: 'manual', key, score: '1000000' })).status).toBe(400);
    expect((await action(cn, { ...importScore(cnChart.id, 1_000_000), region: 'jp' })).status).toBe(400);
    expect((await action(cn, { ...importScore(cnChart.id, 1_000_000), region: 'cn' })).ok).toBe(true);
    expect((await action(cn, { type: 'export-nickname', nickname: '国服玩家' })).ok).toBe(true);

    phone.operations.length = 0;
    expect(await workspace(jp)).toMatchObject({ revision: 0, exportNickname: '', state: { scores: {} } });
    expect((await action(jp, { type: 'manual', key, score: '1005000' })).ok).toBe(true);
    expect((await action(jp, { type: 'aliases', id: jpChart.id, aliases: ['MATE 别名'] })).ok).toBe(true);
    expect((await jp('/api/catalog?region=jp')).ok).toBe(true);
    expect((await jp('/api/workspace?region=cn')).status).toBe(400);
    expect((await jp('/api/workspace?region=jp&region=cn')).status).toBe(400);
    expect((await jp('/api/workspace/migrate', { method: 'POST', body: '{}' })).status).toBe(404);
    expect((await action(jp, { type: 'import', source: 'lxns', filename: 'scores.csv', raw: '' })).status).toBe(400);
    const jpClient = createSyncClient(jp);
    await expect(jpClient.list()).resolves.toEqual([]);
    await expect(jpClient.unbind()).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect([...new Set(phone.operations)]).toEqual(['storage.read', 'storage.write']);

    const reopenedJp = createIosApiFetch(phone.bridge, 'jp');
    expect(await workspace(reopenedJp)).toMatchObject({ revision: 2, exportNickname: '', state: {
      scores: { [key]: { score: 1_005_000, constant: jpChart.constant } },
      nicknameOverrides: { [jpChart.id]: ['MATE 别名'] },
    } });
    expect((await action(reopenedJp, { type: 'clear' })).ok).toBe(true);
    expect(await workspace(createIosApiFetch(phone.bridge, 'cn'))).toMatchObject({ revision: 2, exportNickname: '国服玩家', state: {
      scores: { [key]: { score: 1_000_000, constant: cnChart.constant } },
      nicknameOverrides: {},
    } });
    await expect(cnClient.list()).resolves.toMatchObject([{ bound: true }]);
  });

  it('persists CSV scores, aliases and nickname across launches and restores a portable backup', async () => {
    const phone = createTestPhone();
    const local = createIosApiFetch(phone.bridge);
    expect((await action(local, { type: 'import', source: 'lxns', filename: 'scores.csv',
      raw: `id,level_index,score\n${chart.id},3,1000000` })).ok).toBe(true);
    expect((await action(local, { type: 'aliases', id: chart.id, aliases: ['个人别名'] })).ok).toBe(true);
    expect((await action(local, { type: 'export-nickname', nickname: '手机玩家' })).ok).toBe(true);

    const relaunched = createIosApiFetch(phone.bridge);
    const saved = await workspace(relaunched);
    expect(saved).toMatchObject({ revision: 3, exportNickname: '手机玩家', state: {
      scores: { [chartId]: { score: 1_000_000, source: 'lxns' } },
      nicknameOverrides: { [chart.id]: ['个人别名'] },
    } });

    expect((await action(relaunched, { type: 'clear' })).ok).toBe(true);
    expect((await workspace(relaunched)).state.scores).toEqual({});
    expect((await action(relaunched, { type: 'backup', mode: 'replace', raw: JSON.stringify({
      schemaVersion: 2, scores: Object.values(saved.state.scores), nicknameOverrides: saved.state.nicknameOverrides,
    }) })).ok).toBe(true);
    expect((await workspace(local)).state).toEqual(saved.state);
  });

  it('hides historical non-LXNS scores in CN without blocking a new LXNS import', async () => {
    const phone = createTestPhone();
    const foreignScore = {
      id: chart.id, title: chart.title, difficulty: chart.difficulty, constant: chart.constant,
      score: 1_010_000, rating: null, source: 'manual', updatedAt: '2026-10-04T12:00:00Z',
    };
    phone.stored.set('cn:workspace', {
      state: { ...EMPTY_STATE, scores: { [chartId]: foreignScore } }, revision: 1, legacyMigrated: true, exportNickname: '',
    });
    const local = createIosApiFetch(phone.bridge, 'cn');
    expect((await workspace(local)).state.scores).toEqual({});
    expect((await action(local, importScore(chart.id, 1_000_000))).ok).toBe(true);
    expect((await workspace(local)).state.scores[chartId]).toMatchObject({ source: 'lxns', score: 1_000_000 });
  });

  it('merges a delayed sync into the latest local data and keeps tokens out of persisted JSON', async () => {
    const phone = createTestPhone();
    const local = createIosApiFetch(phone.bridge);
    const client = createSyncClient(local);
    await expect(client.bind('working-token')).resolves.toMatchObject({ bound: true, identity: { id: '123', label: '测试玩家' } });
    phone.setPlayerName('落雪新昵称');
    let finishSync!: () => void;
    let startedSync!: () => void;
    const gate = new Promise<void>(resolve => { finishSync = resolve; });
    const started = new Promise<void>(resolve => { startedSync = resolve; });
    phone.setScores(async () => {
      startedSync();
      await gate;
      return [{ id: Number(chart.id), level_index: 3, score: 995_000, full_combo: 'alljustice' }];
    });
    const syncing = client.sync();
    await started;
    expect((await action(local, importScore(chart.id, 1_000_000))).ok).toBe(true);
    finishSync();
    const result = await syncing;
    expect(result.connection.identity).toEqual({ id: '123', label: '落雪新昵称' });
    expect(result.workspace?.state.scores[chartId]).toMatchObject({ score: 1_000_000, combo: 'aj', source: 'lxns' });
    expect(phone.requests).toEqual([
      { scores: false, token: 'working-token' }, { scores: false }, { scores: true },
    ]);
    expect(JSON.stringify([...phone.stored])).not.toContain('working-token');
    const reopened = createSyncClient(createIosApiFetch(phone.bridge));
    await expect(reopened.list()).resolves.toMatchObject([{ status: 'ready', identity: { id: '123', label: '落雪新昵称' } }]);
    await expect(reopened.unbind()).resolves.toMatchObject({ status: 'unbound' });
  });

  it('accepts a first manual entry and rejects concurrent overwrites and individual deletion', async () => {
    const phone = createTestPhone();
    const local = createIosApiFetch(phone.bridge, 'jp');
    const [entered, overwrite] = await Promise.all([
      action(local, { type: 'manual', key: chartId, score: '1000000' }),
      action(local, { type: 'manual', key: chartId, score: '1005000' }),
    ]);
    expect(entered.status).toBe(200);
    expect(overwrite.status).toBe(400);
    expect(await overwrite.json()).toMatchObject({ code: 'INVALID_REQUEST', error: '该谱面已有成绩' });
    expect((await action(local, { type: 'delete', key: chartId })).status).toBe(400);
    expect(await workspace(createIosApiFetch(phone.bridge, 'jp'))).toEqual({
      state: (await entered.json()).state, revision: 1, legacyMigrated: false, exportNickname: '',
    });
  });

  it('returns actionable errors and preserves the current scores if import or persistence fails', async () => {
    const phone = createTestPhone();
    const local = createIosApiFetch(phone.bridge);
    const client = createSyncClient(local);
    await expect(client.bind('expired')).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
    expect((await action(local, importScore(chart.id, 1_000_000))).ok).toBe(true);
    const invalid = await action(local, { type: 'import', source: 'lxns', filename: 'scores.csv', raw: 'broken' });
    expect(invalid.status).toBe(400);
    phone.rejectWrites();
    expect((await action(local, { type: 'clear' })).status).toBe(500);
    expect((await workspace(local)).state.scores[chartId].score).toBe(1_000_000);
  });
});
