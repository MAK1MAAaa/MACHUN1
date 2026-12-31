import { describe, expect, it, vi } from 'vitest';
import type { WorkspaceSnapshot } from '../accountTypes';
import { BROWSER_SOURCES, SYNC_SOURCES, type BrowserSource, type SourceIdentity } from '../syncTypes';
import { catalogByKey } from './catalog';
import type { callIos } from './iosBridge';
import { createIosApiFetch } from './iosWorkspace';
import { createAndroidApiFetch, selectWorkspaceFetch } from './nativeWorkspace';
import { calculateChartRating } from './rating';
import { getRegionCatalog } from './regionCatalog';
import type { WorkspaceRegion } from './regions';
import { EMPTY_STATE } from './storage';
import { createSyncClient } from './syncClient';

function createTestPhone() {
  const clone = structuredClone; // Native storage remains independent of the WebView runtime.
  const stored = new Map<string, object>();
  const requests: Record<string, unknown>[] = [];
  const operations: string[] = [];
  const portalRequests: { operation: string; params: Record<string, unknown> }[] = [];
  const portalIdentities = new Map<BrowserSource, SourceIdentity>();
  const portalBindings = new Map<BrowserSource, (identity: SourceIdentity | null) => void>();
  const portalScores = new Map<BrowserSource, unknown>();
  const portalErrors = new Map<BrowserSource, { code: string; error: string }>();
  const keychain = new Map<WorkspaceRegion, string>();
  let rejectWrite: WorkspaceRegion | 'all' | undefined;
  let playerName = '测试玩家';
  let getScores: (region: WorkspaceRegion) => Promise<unknown> = async () => [];
  const bridgeFor = (documentRegion: WorkspaceRegion) => (async (operation, params = {}) => {
    operations.push(operation);
    let region = documentRegion;
    if (region === 'cn' && operation.startsWith('settings.')) {
      region = 'jp';
      operation = operation.slice('settings.'.length);
    }
    if (region === 'jp' && operation.startsWith('lxns.cn.')) {
      region = 'cn';
      operation = operation.slice('lxns.cn.'.length);
      if (operation.startsWith('storage.')) expect(['workspace', 'source']).toContain(params.key);
      else if (operation === 'token.write') expect(params.token).toBeNull();
      else expect(['lxns.request', 'token.present']).toContain(operation);
      if (operation === 'lxns.request') expect(params.token).toBeUndefined();
    }
    const storageKey = `${region}:${params.key}`;
    if (operation.startsWith('portal.')) {
      portalRequests.push({ operation, params });
      const source = BROWSER_SOURCES.find(source => source === params.source);
      const resume = operation === 'portal.sync' && source === 'otogame' && params.checkpoint !== undefined;
      if (region !== 'jp' || !source || Object.keys(params).length !== (resume ? 2 : 1)) throw new Error('unexpected portal request');
      switch (operation) {
        case 'portal.identity': return { ok: true, value: portalIdentities.get(source) ?? null };
        case 'portal.bind': {
          const value = await new Promise<SourceIdentity | null>(resolve => { portalBindings.set(source, resolve); });
          portalBindings.delete(source);
          if (value) portalIdentities.set(source, value);
          return { ok: true, value };
        }
        case 'portal.cancel':
          portalBindings.get(source)?.(null);
          return { ok: true, value: true };
        case 'portal.unbind':
          portalIdentities.delete(source);
          return { ok: true, value: true };
        case 'portal.syncB50':
        case 'portal.sync': {
          const failure = portalErrors.get(source);
          return failure ? { ok: false, ...failure } : { ok: true, value: portalScores.get(source) };
        }
        default: throw new Error('unexpected portal operation');
      }
    }
    if (operation.startsWith('storage.') && params.region !== region) throw new Error('unexpected workspace region');
    switch (operation) {
      case 'storage.read': return clone(stored.get(storageKey) ?? null);
      case 'storage.write':
        if ((rejectWrite === 'all' || rejectWrite === region) && params.key === 'workspace') throw new Error('database failure');
        stored.set(storageKey, clone(params.value as object));
        return true;
      case 'token.present': return keychain.has(region);
      case 'token.write':
        if (params.token === null) keychain.delete(region);
        else keychain.set(region, params.token as string);
        return true;
      case 'lxns.request': {
        requests.push(params);
        const token = params.token ?? keychain.get(region);
        const player = token === 'working-token' ? { friend_code: 123, name: playerName }
          : token === 'jp-token' ? { friend_code: 456, name: '日服测试玩家' } : null;
        if (!player) return { status: 401, body: '' };
        const data = params.scores ? await getScores(region) : player;
        return { status: 200, body: JSON.stringify({ success: true, data }) };
      }
      default: throw new Error('unexpected operation');
    }
  }) as typeof callIos;
  const androidBridgeFor = (region: WorkspaceRegion): typeof callIos => async (operation, params = {}) => {
    const { region: requestedRegion, ...options } = params;
    const target = operation.includes('lxns.cn.') ? 'cn' : operation.startsWith('settings.') ? 'jp' : region;
    expect(requestedRegion).toBe(target);
    return bridgeFor(region)(operation, operation.includes('storage.') ? params : options);
  };

  return {
    bridge: bridgeFor('cn'), bridgeFor, androidBridgeFor,
    stored, requests, operations, portalRequests, portalIdentities, portalScores, portalErrors,
    async completePortalBinding(source: BrowserSource, identity: SourceIdentity) {
      await vi.waitFor(() => expect(portalBindings.has(source)).toBe(true));
      portalBindings.get(source)!(identity);
    },
    setPlayerName(name: string) { playerName = name; },
    setScores(loader: typeof getScores) { getScores = loader; },
    rejectWrites(region: WorkspaceRegion | 'all' = 'all') { rejectWrite = region; },
    allowWrites() { rejectWrite = undefined; },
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

describe('Android workspace', () => {
  it('starts, imports scores, and cancels requests on older WebViews without newer browser APIs', async () => {
    const phone = createTestPhone();
    const controller = new AbortController();
    const signal = controller.signal;
    Object.defineProperty(signal, 'throwIfAborted', { value: undefined });
    vi.stubGlobal('structuredClone', undefined);
    vi.stubGlobal('AbortSignal', {});
    try {
      const local = createAndroidApiFetch(phone.androidBridgeFor('jp'), 'jp');
      const response = await local('/api/workspace', { signal });
      expect(await response.json()).toMatchObject({ revision: 0, state: EMPTY_STATE });
      const client = createSyncClient(local, () => signal);
      await expect(client.list()).resolves.toHaveLength(SYNC_SOURCES.length);
      await expect(client.bind('jp-token')).resolves.toMatchObject({ source: 'lxns', bound: true });
      expect((await action(local, importScore(chart.id, 1_005_000))).ok).toBe(true);
      expect((await workspace(local)).state.scores[chartId].score).toBe(1_005_000);
      expect(EMPTY_STATE.scores).toEqual({});
      controller.abort();
      await expect(local('/api/workspace', { signal })).rejects.toMatchObject({ name: 'AbortError' });
      expect(globalThis.structuredClone).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('supports LXNS and JP file imports alongside portal login', async () => {
    const phone = createTestPhone();
    const bridge = phone.androidBridgeFor('jp');
    const jp = createAndroidApiFetch(bridge, 'jp');
    const client = createSyncClient(jp);
    await expect(client.list()).resolves.toMatchObject(SYNC_SOURCES.map(source => ({ source, bound: false })));
    await expect(client.bind('jp-token')).resolves.toMatchObject({ source: 'lxns', bound: true });
    expect((await action(jp, {
      type: 'import', source: 'rin', filename: 'scores.json',
      raw: JSON.stringify({ userMusicDetailList: [{ musicId: Number(chart.id), level: 3, scoreMax: 1_005_000 }] }),
    })).ok).toBe(true);
    const reopened = createAndroidApiFetch(bridge, 'jp');
    expect((await workspace(reopened)).state.scores[chartId]).toMatchObject({ source: 'rin', score: 1_005_000 });
    expect(phone.portalRequests.map(({ operation }) => operation)).toEqual(BROWSER_SOURCES.map(() => 'portal.identity'));
  });
});

describe('iOS workspace', () => {
  it('does not expose cover download or cache routes to the native bridge', async () => {
    const phone = createTestPhone();
    for (const local of [createIosApiFetch(phone.bridge, 'cn'), createAndroidApiFetch(phone.androidBridgeFor('jp'), 'jp')]) {
      expect((await local('/api/covers/status')).status).toBe(404);
      expect((await local('/api/covers/cached')).status).toBe(404);
      expect((await local('/api/covers/download', { method: 'POST' })).status).toBe(404);
    }
    expect(phone.operations).toEqual([]);
  });

  it('uses a separate workspace and chart index for MATE and confines the three browser sources to JP', async () => {
    const phone = createTestPhone();
    const cn = createIosApiFetch(phone.bridge, 'cn');
    const jp = createIosApiFetch(phone.bridgeFor('jp'), 'jp');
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
    expect((await action(jp, { ...importScore(jpChart.id, 1_006_000), region: 'cn' })).status).toBe(400);
    const jpClient = createSyncClient(jp);
    await expect(jpClient.list()).resolves.toMatchObject([
      ...BROWSER_SOURCES.map(source => ({ source, status: 'unbound', bound: false })),
      { source: 'lxns', status: 'ready', bound: true, identity: { id: '123' } },
    ]);
    await expect(cnClient.bind(undefined, 'munet')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(new Set(phone.operations)).toEqual(new Set(['storage.read', 'storage.write', 'token.present', 'portal.identity', 'lxns.cn.storage.read', 'lxns.cn.token.present']));
    expect(phone.portalRequests).toEqual(BROWSER_SOURCES.map(source => ({ operation: 'portal.identity', params: { source } })));

    const reopenedJp = createIosApiFetch(phone.bridgeFor('jp'), 'jp');
    expect(await workspace(reopenedJp)).toMatchObject({ revision: 2, exportNickname: '', state: {
      scores: { [key]: { score: 1_005_000, constant: jpChart.constant } },
      nicknameOverrides: { [jpChart.id]: ['MATE 别名'] },
    } });
    expect((await action(reopenedJp, { ...importScore(jpChart.id, 1_006_000), region: 'jp' })).ok).toBe(true);
    expect((await workspace(reopenedJp)).state.scores[key]).toMatchObject({ source: 'lxns', score: 1_006_000, constant: jpChart.constant });
    expect((await action(reopenedJp, { type: 'clear' })).ok).toBe(true);
    expect(await workspace(createIosApiFetch(phone.bridge, 'cn'))).toMatchObject({ revision: 3, exportNickname: '国服玩家', state: {
      scores: { [key]: { score: 1_006_000, constant: cnChart.constant } },
      nicknameOverrides: {},
    } });
    await expect(cnClient.list()).resolves.toMatchObject([{ bound: true }]);
  });

  it('uses a legacy CN credential once for both catalogs, keeping regional bests and lamps', async () => {
    const phone = createTestPhone();
    const cn = createIosApiFetch(phone.bridge, 'cn');
    const jp = createIosApiFetch(phone.bridgeFor('jp'), 'jp');
    await createSyncClient(cn).bind('working-token');
    const client = createSyncClient(jp);
    const jpChart = getRegionCatalog('jp').charts.find(item => item.id === '2739' && item.difficulty === 'MAS')!;
    const key = '2739:MAS';
    const score = 1_007_000;
    await action(jp, { type: 'manual', key, score: '1008500' });
    await action(cn, { type: 'aliases', id: '2739', aliases: ['国服别名'] });
    phone.setScores(async region => {
      expect(region).toBe('cn');
      return [2739, 595, 2891].map(id => ({ id, level_index: 3, score, full_combo: 'alljustice' }));
    });
    const result = await client.sync();
    expect(phone.requests.filter(req => req.scores)).toEqual([{ scores: true }]);
    expect(result.regionReports).toMatchObject({ cn: { importedScores: 2 }, jp: { importedScores: 1 } });
    expect(result.workspace?.state.scores[key]).toMatchObject({
      source: 'manual', score: 1_008_500, combo: 'aj', constant: jpChart.constant,
      rating: calculateChartRating(1_008_500, jpChart.constant),
    });
    expect(result.workspace?.state.scores['2891:MAS']).toBeDefined();
    expect(result.workspace?.state.scores['595:MAS']).toBeUndefined();
    const cnState = (await workspace(cn)).state;
    expect(cnState.scores[key]).toMatchObject({
      source: 'lxns', score, combo: 'aj', constant: catalogByKey.get(key)!.constant,
      rating: calculateChartRating(score, catalogByKey.get(key)!.constant),
    });
    expect(cnState.nicknameOverrides['2739']).toEqual(['国服别名']);
    expect(cnState.scores['595:MAS']).toBeDefined();
    expect(cnState.scores['2891:MAS']).toBeUndefined();
    const reopened = createSyncClient(createIosApiFetch(phone.bridgeFor('jp'), 'jp'));
    expect(await reopened.list()).toContainEqual(expect.objectContaining({
      source: 'lxns', bound: true, identity: { id: '123', label: '测试玩家' }, lastSuccessAt: result.connection.lastSuccessAt,
    }));
    await reopened.unbind();
    await expect(createSyncClient(createIosApiFetch(phone.bridgeFor('jp'), 'jp')).sync()).rejects.toMatchObject({ code: 'NOT_BOUND' });
    expect((await workspace(cn)).state).toEqual(cnState);
    expect(JSON.stringify([...phone.stored])).not.toContain('working-token');
  });

  it('blocks conflicting legacy identities until explicitly rebound, without blocking file imports', async () => {
    const phone = createTestPhone();
    await createSyncClient(createIosApiFetch(phone.bridgeFor('jp'), 'jp')).bind('jp-token');
    await createSyncClient(createIosApiFetch(phone.bridge, 'cn')).bind('working-token');
    const jp = createIosApiFetch(phone.bridgeFor('jp'), 'jp');
    const client = createSyncClient(jp);
    expect(await client.list()).toContainEqual(expect.objectContaining({
      status: 'auth_required', identity: null, error: expect.stringContaining('不同的落雪账号'),
    }));
    await expect(client.sync()).rejects.toMatchObject({ code: 'IDENTITY_CHANGED' });
    expect(phone.requests.filter(req => req.scores)).toHaveLength(0);
    expect((await action(jp, importScore(chart.id, 1_001_000))).ok).toBe(true);
    await client.bind('jp-token');
    await expect(client.sync()).resolves.toMatchObject({ connection: { identity: { id: '456' }, status: 'ready' } });
    await client.unbind();
    await expect(createSyncClient(createIosApiFetch(phone.bridgeFor('jp'), 'jp')).sync()).rejects.toMatchObject({ code: 'NOT_BOUND' });
    expect(JSON.stringify([...phone.stored])).not.toMatch(/working-token|jp-token/);
  });

  it.each(['iOS', 'Android'])('opens JP settings on a CN page without changing the %s primary workspace', async platform => {
    const phone = createTestPhone();
    const port = {
      onmessage: (_event: { data: string }) => {},
      async postMessage(message: string) {
        const { id, operation, params } = JSON.parse(message);
        try {
          const value = await phone.androidBridgeFor('cn')(operation, params);
          port.onmessage({ data: JSON.stringify({ id, value }) });
        } catch {
          port.onmessage({ data: JSON.stringify({ id, error: 'Invalid Android bridge request' }) });
        }
      },
    };
    vi.stubGlobal('window', platform === 'Android'
      ? { location: { origin: 'https://appassets.androidplatform.net' }, machunAndroid: port }
      : { webkit: { messageHandlers: { machun: {
        postMessage: ({ operation, params }: { operation: string; params: Record<string, unknown> }) => phone.bridge(operation, params),
      } } } });
    try {
      const jp = selectWorkspaceFetch(fetch, 'jp');
      const cn = selectWorkspaceFetch(fetch, 'cn');
      expect(selectWorkspaceFetch(fetch, 'jp')).toBe(jp);
      expect((await jp('/api/workspace?region=cn')).status).toBe(400);
      expect((await cn('/api/workspace?region=jp')).status).toBe(400);
      expect((await jp('/api/sources?region=jp')).ok).toBe(true);
      expect(phone.operations).toContain('settings.portal.identity');
      expect(phone.operations).toContain('settings.lxns.cn.token.present');
      const [imported, renamed] = await Promise.all([
        action(jp, { ...importScore(chart.id, 1_005_000), region: 'jp' }),
        action(cn, { type: 'aliases', id: chart.id, aliases: ['个人别名'] }),
      ]);
      expect(imported.ok && renamed.ok).toBe(true);
      expect(phone.operations).toContain('settings.lxns.cn.storage.write');
      expect((await workspace(cn)).state).toMatchObject({
        scores: { [chartId]: { score: 1_005_000 } }, nicknameOverrides: { [chart.id]: ['个人别名'] },
      });
      expect((await action(jp, { type: 'clear' })).ok).toBe(true);
      expect((await workspace(jp)).state.scores).toEqual({});
      expect((await workspace(cn)).state.scores[chartId].score).toBe(1_005_000);
    } finally { vi.unstubAllGlobals(); }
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

  it('accepts a first manual entry and rejects concurrent overwrites', async () => {
    const phone = createTestPhone();
    const local = createIosApiFetch(phone.bridgeFor('jp'), 'jp');
    const [entered, overwrite] = await Promise.all([
      action(local, { type: 'manual', key: chartId, score: '1000000' }),
      action(local, { type: 'manual', key: chartId, score: '1005000' }),
    ]);
    expect(entered.status).toBe(200);
    expect(overwrite.status).toBe(400);
    expect(await overwrite.json()).toMatchObject({ code: 'INVALID_REQUEST', error: '该谱面已有成绩' });
    expect(await workspace(createIosApiFetch(phone.bridgeFor('jp'), 'jp'))).toEqual({
      state: (await entered.json()).state, revision: 1, legacyMigrated: false, exportNickname: '',
    });
  });

  it('persists edits and single-chart deletions in JP while rejecting both actions in CN', async () => {
    const phone = createTestPhone();
    const cn = createIosApiFetch(phone.bridge, 'cn');
    const jp = createIosApiFetch(phone.bridgeFor('jp'), 'jp');
    const songId = '2739';
    const key = `${songId}:MAS`;
    const otherKey = `${songId}:EXP`;
    const jpChart = getRegionCatalog('jp').charts.find(chart => chart.id === songId && chart.difficulty === 'MAS')!;
    const achievements = { combo: 'aj', fullChain: 'gold', clear: 'hard' };
    const edit = { type: 'edit', key, score: '1000000' };
    const remove = { type: 'delete', key };

    expect((await action(cn, importScore(songId, 1_004_000))).ok).toBe(true);
    const cnBefore = await workspace(cn);
    expect(cnBefore.state.scores[key]).toMatchObject({ score: 1_004_000, source: 'lxns' });
    for (const input of [edit, remove]) {
      const rejected = await action(cn, input);
      expect(rejected.status).toBe(400);
      expect(await rejected.json()).toMatchObject({ code: 'INVALID_REQUEST' });
    }

    expect((await action(jp, {
      type: 'import', source: 'rin', filename: 'scores.json',
      raw: JSON.stringify({ userMusicDetailList: [
        { musicId: songId, level: 3, scoreMax: 1_008_000, ...achievements },
        { musicId: songId, level: 2, scoreMax: 1_005_000 },
      ] }),
    })).ok).toBe(true);
    const jpBefore = await workspace(jp);
    expect(jpBefore.state.scores[key]).toMatchObject({ score: 1_008_000, source: 'rin', ...achievements });
    expect(jpBefore.state.scores[otherKey]).toMatchObject({ score: 1_005_000, source: 'rin' });

    expect((await action(jp, edit)).ok).toBe(true);
    const reopened = createIosApiFetch(phone.bridgeFor('jp'), 'jp');
    const edited = (await workspace(reopened)).state.scores[key];
    expect(edited).toMatchObject({
      score: 1_000_000, source: 'manual', rating: calculateChartRating(1_000_000, jpChart.constant), ...achievements,
    });
    expect(edited.rating).not.toBe(jpBefore.state.scores[key].rating);

    expect((await action(reopened, remove)).ok).toBe(true);
    expect((await workspace(createIosApiFetch(phone.bridgeFor('jp'), 'jp'))).state.scores).toEqual({
      [otherKey]: jpBefore.state.scores[otherKey],
    });
    expect(await workspace(createIosApiFetch(phone.bridge, 'cn'))).toEqual(cnBefore);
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

describe.each([
  { platform: 'iOS', createFetch: (phone: ReturnType<typeof createTestPhone>, region: WorkspaceRegion) => createIosApiFetch(phone.bridgeFor(region), region) },
  { platform: 'Android', createFetch: (phone: ReturnType<typeof createTestPhone>, region: WorkspaceRegion) => createAndroidApiFetch(phone.androidBridgeFor(region), region) },
])('$platform JP browser sources', ({ createFetch }) => {
  const songId = '2739';
  const key = `${songId}:MAS`;
  const identity = { id: 'local-player', label: '日服玩家', cardId: 'local-card' };
  const score = 1_008_123;
  const detail = { musicId: songId, level: 3, scoreMax: score, full_combo: 'alljustice' };
  const payloads = {
    munet: { gameId: 'SDHD', userMusicDetailList: [detail] },
    rin: { userMusicDetailList: [detail] },
    otogame: { data: { old_rating_list: [{ song_id: songId, difficulty: 'MAS', score, full_combo: 'alljustice' }] } },
  };

  it('retains the last successful sync time when the CN write fails and retries both regions', async () => {
    const phone = createTestPhone();
    const cn = createFetch(phone, 'cn');
    const jp = createFetch(phone, 'jp');
    const client = createSyncClient(jp);
    await client.bind('jp-token');
    phone.setScores(async () => [{ id: Number(songId), level_index: 3, score }]);
    phone.rejectWrites('cn');
    await expect(client.sync()).rejects.toMatchObject({ code: 'SERVICE_ERROR' });
    expect((await workspace(jp)).revision).toBe(0);
    expect((await workspace(cn)).revision).toBe(0);
    expect(await client.list()).toContainEqual(expect.objectContaining({ source: 'lxns', lastSuccessAt: null, status: 'error' }));
    phone.allowWrites();
    const retried = await client.sync();
    expect(retried.regionReports).toMatchObject({ cn: { importedScores: 1 }, jp: { importedScores: 1 } });
    expect((await workspace(jp)).state.syncHistory?.lastSuccessAt.lxns).toBe(retried.connection.lastSuccessAt);
  });

  it('validates both LXNS regions before writing and safely retries a failed second save', async () => {
    const phone = createTestPhone();
    const cn = createFetch(phone, 'cn');
    const jp = createFetch(phone, 'jp');
    expect((await action(jp, { ...importScore(songId, score), raw: 'id,level_index,score' })).status).toBe(400);
    expect((await workspace(cn)).revision).toBe(0);
    const file = { type: 'import', source: 'lxns', filename: 'scores.json', region: 'jp',
      raw: JSON.stringify([{ id: Number(songId), level_index: 3, score }]) };
    phone.rejectWrites('jp');
    const failed = await action(jp, file);
    expect(failed.status).toBe(500);
    expect(await failed.json()).toMatchObject({ code: 'PARTIAL_IMPORT' });
    expect((await workspace(cn)).state.scores[key].score).toBe(score);
    expect((await workspace(jp)).revision).toBe(0);
    phone.allowWrites();
    const retried = await action(jp, file);
    expect(await retried.json()).toMatchObject({
      regionReports: { cn: { importedScores: 0 }, jp: { importedScores: 1 } },
    });
    expect((await workspace(jp)).state.scores[key].score).toBe(score);
  });

  it('reports only unrecognized charts after merging historical Rin scores', async () => {
    const phone = createTestPhone();
    phone.portalIdentities.set('rin', identity);
    const client = createSyncClient(createFetch(phone, 'jp'));
    const rows = [
      ...[8171, 8224, 8269, 8249, 8263, 8241, 8278].map(id => [id, 5]),
      [417, 4], [417, 3], [2039, 2], [2226, 3], [12, 3], [2009, 2],
      [2497, 2], [2498, 2], [2490, 3], [2496, 3],
    ].map(([musicId, level]) => ({ musicId, level, scoreMax: 1_000_000 }));
    phone.portalScores.set('rin', { userMusicDetailList: rows });
    const skipped = await client.sync('rin');
    expect(skipped.report).toMatchObject({ parsedScores: 17, skippedScores: 17, unknownCharts: 0, invalidEntries: 0 });
    expect(skipped.workspace?.state.scores).toEqual({});

    phone.portalScores.set('rin', { userMusicDetailList: [...rows, detail, { ...detail, musicId: 999999 }] });
    const mixed = await client.sync('rin');
    expect(mixed.report).toMatchObject({ importedScores: 1, skippedScores: 17, unknownCharts: 1, invalidEntries: 0 });
    expect(mixed.workspace?.state.scores[key]?.score).toBe(score);
  });

  it('restores Oto checkpoints after relaunch and keeps them with committed scores on write failure', async () => {
    const phone = createTestPhone();
    phone.portalIdentities.set('otogame', identity);
    const jp = createFetch(phone, 'jp');
    const client = createSyncClient(jp);
    const checkpoint = { accountKey: 'b'.repeat(64), title: 'A song', playDate: 42, score, difficulty: 3 };
    phone.portalScores.set('otogame', { scores: [detail], checkpoint });
    const first = await client.sync('otogame');
    expect(first.report.parsedScores).toBe(1);
    const history = (await workspace(jp)).state.syncHistory;
    expect(history).toMatchObject({ otogame: checkpoint, lastSuccessAt: { otogame: first.connection.lastSuccessAt } });
    const reopened = createFetch(phone, 'jp');
    phone.rejectWrites();
    phone.portalScores.set('otogame', { scores: [], checkpoint: { ...checkpoint, playDate: 43 } });
    await expect(createSyncClient(reopened).sync('otogame')).rejects.toThrow();
    expect(phone.portalRequests).toContainEqual({ operation: 'portal.sync', params: { source: 'otogame', checkpoint } });
    expect((await workspace(reopened)).state.syncHistory).toEqual(history);
  });

  it('merges an Oto B50 update while retaining prior achievements and scores outside the list', async () => {
    const phone = createTestPhone();
    phone.portalIdentities.set('otogame', identity);
    const jp = createFetch(phone, 'jp');
    const client = createSyncClient(jp);
    phone.portalScores.set('otogame', [detail, { musicId: songId, level: 2, scoreMax: 999_999 }]);
    await client.sync('otogame');
    phone.portalScores.set('otogame', [{ musicId: songId, difficulty: 3, score: 1_009_000 }]);
    const result = await client.sync('otogame', 'b50');
    expect(phone.portalRequests).toContainEqual({ operation: 'portal.syncB50', params: { source: 'otogame' } });
    expect(result.workspace?.state.scores[key]).toMatchObject({ source: 'otogame', score: 1_009_000, combo: 'aj' });
    expect(result.workspace?.state.scores[`${songId}:EXP`]?.score).toBe(999_999);
    expect(result.report).toMatchObject({ updatedScores: 1, importedScores: 0 });
    expect((await jp('/api/sources/rin/sync', { method: 'POST', body: '{"mode":"b50"}' })).status).toBe(400);
  });

  it.each(BROWSER_SOURCES)('binds, syncs, restores and unlinks %s without writing into CN', async source => {
    const phone = createTestPhone();
    const jp = createFetch(phone, 'jp');
    const cn = createFetch(phone, 'cn');
    const client = createSyncClient(jp);
    const jpChart = getRegionCatalog('jp').charts.find(chart => chart.id === songId && chart.difficulty === 'MAS')!;
    await expect(action(cn, importScore(songId, 1_004_000))).resolves.toMatchObject({ ok: true });
    const cnBefore = await workspace(cn);
    const awaitingLogin = await client.bind(undefined, source);
    expect(awaitingLogin).toMatchObject({ source, status: 'binding', bound: false, identity: null });
    await phone.completePortalBinding(source, identity);
    await vi.waitFor(async () => {
      expect(await client.list()).toContainEqual(expect.objectContaining({ source, status: 'ready', bound: true, identity }));
    });

    phone.portalScores.set(source, payloads[source]);
    const synced = await client.sync(source);
    expect(synced).toMatchObject({
      source,
      report: { importedScores: 1, invalidEntries: 0 },
      connection: { source, status: 'ready', bound: true, identity, lastSuccessAt: expect.any(String) },
    });
    expect(synced.workspace?.state.scores[key]).toMatchObject({ source, score, constant: jpChart.constant, combo: 'aj' });
    expect(await workspace(cn)).toEqual(cnBefore);
    expect(phone.operations).not.toContain('token.write');
    expect(phone.requests).toEqual([]);

    const reopened = createSyncClient(createFetch(phone, 'jp'));
    expect(await reopened.list()).toContainEqual(expect.objectContaining({
      source, status: 'ready', bound: true, identity, lastSuccessAt: synced.connection.lastSuccessAt,
    }));
    expect((await reopened.unbind(source))).toMatchObject({ source, status: 'unbound', identity: null });
    expect(phone.portalIdentities.has(source)).toBe(false);
    expect((await workspace(jp)).state.scores[key]).toMatchObject({ source, score });
    expect(await workspace(cn)).toEqual(cnBefore);
  });

  it('cancels a pending relogin without removing the existing portal account', async () => {
    const phone = createTestPhone();
    phone.portalIdentities.set('munet', identity);
    const client = createSyncClient(createFetch(phone, 'jp'));

    expect(await client.bind(undefined, 'munet')).toMatchObject({ status: 'binding', identity });
    await vi.waitFor(() => expect(phone.portalRequests).toContainEqual({ operation: 'portal.bind', params: { source: 'munet' } }));
    expect(await client.unbind('munet')).toMatchObject({ status: 'ready', bound: true, identity });
    expect(phone.portalIdentities.get('munet')).toEqual(identity);
    expect(phone.portalRequests).toContainEqual({ operation: 'portal.cancel', params: { source: 'munet' } });
    expect(phone.portalRequests.some(request => request.operation === 'portal.unbind')).toBe(false);
  });

  it.each(['rin', 'otogame'] as const)('lets %s retry a loading portal without binding again', async source => {
    const phone = createTestPhone();
    phone.portalIdentities.set(source, identity);
    phone.portalScores.set(source, payloads[source]);
    phone.portalErrors.set(source, { code: 'PORTAL_LOADING', error: '来源网页仍在加载，请稍后重试。' });
    const jp = createFetch(phone, 'jp');
    const client = createSyncClient(jp);

    await expect(client.sync(source)).rejects.toMatchObject({ code: 'PORTAL_LOADING' });
    expect(await client.list()).toContainEqual(expect.objectContaining({
      source, status: 'error', bound: true, identity, lastSuccessAt: null,
    }));
    expect((await workspace(jp)).state.scores).toEqual({});

    phone.portalErrors.delete(source);
    const synced = await client.sync(source);
    expect(synced.connection).toMatchObject({ status: 'ready', identity, lastSuccessAt: expect.any(String) });
    expect(synced.workspace?.state.scores[key]).toMatchObject({ source, score });
    expect(phone.portalRequests.some(request => request.operation === 'portal.bind')).toBe(false);
  });

  it('reports an expired portal session and preserves the synced scores and success time', async () => {
    const phone = createTestPhone();
    phone.portalIdentities.set('rin', identity);
    phone.portalScores.set('rin', payloads.rin);
    const jp = createFetch(phone, 'jp');
    const client = createSyncClient(jp);
    const synced = await client.sync('rin');
    const before = await workspace(jp);
    const stale = { code: 'AUTH_REQUIRED', error: '请重新登录。' };

    phone.portalErrors.set('rin', stale);
    await expect(client.sync('rin')).rejects.toMatchObject({ code: stale.code, message: stale.error });
    expect(await client.list()).toContainEqual(expect.objectContaining({
      source: 'rin', status: 'auth_required', lastSuccessAt: synced.connection.lastSuccessAt,
    }));
    expect(await workspace(jp)).toEqual(before);
  });
});
