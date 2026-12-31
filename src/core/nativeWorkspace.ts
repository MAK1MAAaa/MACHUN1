import { portalSyncMode, SyncError } from '../../server/provider';
import { LxnsProvider } from '../../server/providers/lxns';
import type { WorkspaceSnapshot, WorkspaceResult } from '../accountTypes';
import { BROWSER_SOURCES, SYNC_SOURCE, type SourceConnection, type SyncResult } from '../syncTypes';
import type { CatalogChart, LocalState } from '../types';
import { callAndroid, isAndroidApp } from './androidBridge';
import { callIos, isIosApp } from './iosBridge';
import { createNativeBrowserSources } from './nativeBrowserSources';
import { catalogCoverFilename } from './catalogCoverFilename';
import { calculateChartRating } from './rating';
import { getRegionCatalog } from './regionCatalog';
import { workspaceRegion, type WorkspaceRegion } from './regions';
import { EMPTY_STATE } from './storage';
import { readSyncHistory, readOtogameCheckpoint, type OtogameCheckpoint } from './syncHistory';
import { mergeSyncResult, parseSyncScores } from './sync';
import { applyWorkspaceAction, mergeLegacyWorkspace, parseLegacyWorkspace, validateWorkspaceAction, type WorkspaceMutation } from './workspaceActions';
import { cloneWorkspaceData, throwIfAborted } from './workspaceRuntime';

type StorageKey = 'workspace' | 'source' | 'browserSources';

const unbound = (): SourceConnection => ({
  source: SYNC_SOURCE, status: 'unbound', bound: false, identity: null,
  lastAttemptAt: null, lastSuccessAt: null, error: null,
});

function invalid(error: unknown) {
  return new SyncError('INVALID_REQUEST', error instanceof Error ? error.message : '工作区请求格式无效。', 400);
}

function visibleWorkspace(snapshot: WorkspaceSnapshot, charts: Map<string, CatalogChart>, region: WorkspaceRegion): WorkspaceSnapshot {
  const scores: LocalState['scores'] = {};
  for (const [key, record] of Object.entries(snapshot.state.scores)) {
    if (region === 'cn' && record.source !== SYNC_SOURCE) continue;
    const chart = charts.get(key);
    if (chart) scores[key] = {
      ...record, title: chart.title, constant: chart.constant,
      rating: calculateChartRating(record.score, chart.constant),
    };
  }
  return { ...snapshot, state: { ...snapshot.state, scores } };
}

function createNativeApiFetch(call: typeof callIos, region: WorkspaceRegion): typeof fetch {
  const regionalCatalog = getRegionCatalog(region);
  const charts = new Map(regionalCatalog.charts.map(chart => [`${chart.id}:${chart.difficulty}`, chart]));
  let coverRegistration: Promise<unknown> | undefined;
  async function coverRequest(operation: 'covers.status' | 'covers.cached' | 'covers.start') {
    const registered = coverRegistration;
    if (registered) {
      await registered;
      const result = await call(operation);
      if (result !== null) return result;
      // A recreated native store has no manifest. Only one caller should resend it.
      if (registered !== coverRegistration) {
        await coverRegistration;
        return call(operation);
      }
    }
    const filenames = new Set<string>();
    for (const region of ['jp', 'cn'] as const) {
      for (const chart of getRegionCatalog(region).charts) {
        const name = catalogCoverFilename(chart.coverUrl);
        if (name) filenames.add(name);
      }
    }
    coverRegistration = call(operation, { filenames: [...filenames] });
    try { return await coverRegistration; }
    catch (error) { coverRegistration = undefined; throw error; }
  }
  let workspaceWrites: Promise<unknown> = Promise.resolve();
  let sourceLoad: Promise<SourceConnection> | undefined;
  let sourceBusy = false;

  const lxns = new LxnsProvider(async (input, init) => {
    const token = new Headers(init?.headers).get('X-User-Token');
    const { status, body } = await call<{ status: number; body: string }>('lxns.request', {
      scores: String(input).endsWith('/scores'), ...(token ? { token } : {}),
    });
    return new Response([204, 205, 304].includes(status) ? null : body, { status });
  });

  async function read<T>(key: StorageKey): Promise<T | null> {
    return await call<T | null>('storage.read', { key, region });
  }

  async function write(key: StorageKey, value: object): Promise<void> {
    if (await call<boolean>('storage.write', { key, value, region }) !== true) throw new Error('本机数据保存失败。');
  }

  // Reuse the committed boundary without moving the entire score list across the native bridge.
  let checkpoint: OtogameCheckpoint | null | undefined;
  async function getWorkspace(): Promise<WorkspaceSnapshot> {
    const value = await read<WorkspaceSnapshot>('workspace') ?? {
      state: cloneWorkspaceData(EMPTY_STATE), revision: 0, legacyMigrated: false, exportNickname: '',
    };
    checkpoint = readOtogameCheckpoint(value.state.syncHistory?.otogame) ?? null;
    return value;
  }

  function changeWorkspace(
    mutate: (state: LocalState) => WorkspaceMutation,
    { migrate = false, replace = false } = {},
  ): Promise<WorkspaceResult> {
    const task = workspaceWrites.then(async () => {
      const stored = await getWorkspace();
      const before = visibleWorkspace(stored, charts, region);
      if (region === 'jp' && !before.state.syncHistory && !replace) {
        const [lxns, portals] = await Promise.all([
          read<SourceConnection>('source'),
          read<Record<string, Pick<SourceConnection, 'lastSuccessAt'>>>('browserSources'),
        ]);
        const lastSuccessAt = Object.fromEntries(BROWSER_SOURCES.map(source => [source, portals?.[source]?.lastSuccessAt]));
        before.state.syncHistory = readSyncHistory({ lastSuccessAt: { ...lastSuccessAt, lxns: lxns?.lastSuccessAt } });
      }
      if (migrate && before.legacyMigrated) {
        return { ...before, notice: '旧浏览器数据已经迁移，未重复导入。' };
      }
      let result: WorkspaceMutation;
      try { result = mutate(before.state); } catch (error) { throw invalid(error); }
      const snapshot = {
        state: result.state, revision: before.revision + 1,
        legacyMigrated: migrate || before.legacyMigrated,
        exportNickname: result.exportNickname ?? before.exportNickname,
      };
      // A catalog refresh can hide removed charts. Preserve those rows until the user clears or replaces data.
      const state = replace ? snapshot.state : {
        ...snapshot.state,
        scores: {
          ...Object.fromEntries(Object.entries(stored.state.scores).filter(([key]) => !charts.has(key))),
          ...snapshot.state.scores,
        },
      };
      await write('workspace', { ...snapshot, state });
      checkpoint = state.syncHistory?.otogame ?? null;
      return { ...snapshot, notice: result.notice, report: result.report };
    });
    workspaceWrites = task.catch(() => undefined);
    return task;
  }

  function getConnection(): Promise<SourceConnection> {
    sourceLoad ??= Promise.all([
      read<SourceConnection>('source'),
      call<boolean>('token.present'),
    ]).then(([saved, tokenPresent]) => saved?.identity && tokenPresent
      ? { ...saved, status: 'ready' as const, bound: true, error: null }
      : unbound()).catch(error => {
      sourceLoad = undefined;
      throw error;
    });
    return sourceLoad;
  }

  async function sourceOperation<T>(work: (connection: SourceConnection) => Promise<T>): Promise<T> {
    if (sourceBusy) throw new SyncError('BUSY', '该来源正在处理，请等待完成。', 409);
    sourceBusy = true;
    try {
      const connection = await getConnection();
      try { return await work(connection); } catch (error) {
        const safe = error instanceof SyncError ? error : new SyncError('SERVICE_ERROR', '无法保存落雪状态，请稍后重试。', 500);
        connection.status = safe.code === 'AUTH_REQUIRED' || safe.code === 'IDENTITY_CHANGED' ? 'auth_required' : 'error';
        connection.error = safe.message;
        throw safe;
      }
    } finally { sourceBusy = false; }
  }

  async function setToken(token: string | null) {
    if (await call<boolean>('token.write', { token }) !== true) throw new Error('无法保存落雪 Token。');
  }

  async function bind(connection: SourceConnection, token: unknown) {
    if (typeof token !== 'string' || !token.trim() || token.length > 4096 || /[\x00-\x1f]/.test(token)) {
      throw new SyncError('INVALID_TOKEN', '请输入有效的落雪个人 API Token。', 400);
    }
    const previous = { ...connection };
    Object.assign(connection, { status: 'binding', error: null });
    const identity = await lxns.identify(token.trim());
    const next: SourceConnection = { ...unbound(), status: 'ready', identity, bound: true };
    await write('source', next);
    try { await setToken(token.trim()); } catch (error) {
      await write('source', previous).catch(() => { sourceLoad = undefined; });
      throw error;
    }
    return { connection: Object.assign(connection, next) };
  }

  async function unbind(connection: SourceConnection) {
    const next = unbound();
    await setToken(null);
    Object.assign(connection, next);
    await write('source', next);
    return { connection };
  }

  async function sync(connection: SourceConnection): Promise<SyncResult> {
    if (!connection.identity || !connection.bound) throw new SyncError('NOT_BOUND', '请先绑定落雪。', 409);
    Object.assign(connection, { status: 'syncing', error: null, lastAttemptAt: new Date().toISOString() });
    await write('source', connection);
    // An empty transport token makes the native service use its saved credential.
    const { identity, scores } = await lxns.fetchScores('', connection.identity);
    const { records, report } = parseSyncScores(scores, SYNC_SOURCE, charts, region);
    const result: SyncResult = { source: SYNC_SOURCE, records, report, connection };
    const workspace = await changeWorkspace(state => mergeSyncResult(state, result, charts, region));
    Object.assign(connection, { status: 'ready', identity, lastSuccessAt: workspace.state.syncHistory?.lastSuccessAt.lxns ?? new Date().toISOString() });
    // Score commit stays authoritative if writing sync history fails and the operation is retried.
    await write('source', connection).catch(() => undefined);
    return { ...result, workspace, report: workspace.report ?? report };
  }

  const browserSources = region === 'jp'
    ? createNativeBrowserSources(call, charts,
      result => changeWorkspace(state => mergeSyncResult(state, result, charts, region)),
      async () => {
        if (checkpoint === undefined) await getWorkspace();
        return checkpoint ?? undefined;
      },
    )
    : undefined;

  return async (input, init) => {
    throwIfAborted(init?.signal);
    const method = init?.method ?? 'GET';
    let result: unknown;
    try {
      // Old WebViews include a custom scheme's authority in pathname (//app/api/...).
      // This standard base is used for parsing only. All requests stay in the native router.
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'https://app.invalid/');
      const regions = url.searchParams.getAll('region');
      if (regions.length && (regions.length !== 1 || regions[0] !== region)) {
        throw new SyncError('INVALID_REGION', '工作区区服无效。', 400);
      }
      const path = url.pathname;
      if (region !== 'cn' && path === '/api/workspace/migrate') {
        throw new SyncError('NOT_FOUND', '接口不存在。', 404);
      }
      const body: Record<string, unknown> = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      const browserRoute = browserSources && /^\/api\/sources\/([^/]+)\/(bind|binding|sync)$/.exec(path);
      const browserSource = browserRoute && BROWSER_SOURCES.find(item => item === browserRoute[1]);
      if (browserSources && browserRoute && browserSource) {
        const action = browserRoute[2];
        if ((action === 'binding' ? 'DELETE' : 'POST') !== method) {
          throw new SyncError('METHOD_NOT_ALLOWED', '不支持该请求方法。', 405);
        }
        const mode = portalSyncMode(browserSource, action, body);
        if (action === 'bind') result = { connection: await browserSources.bind(browserSource) };
        else if (action === 'binding') result = { connection: await browserSources.unbind(browserSource) };
        else result = await browserSources.sync(browserSource, mode);
        throwIfAborted(init?.signal);
        return new Response(JSON.stringify(result), {
          status: action === 'bind' ? 202 : 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      switch (`${method} ${path}`) {
        case 'GET /api/catalog':
          result = regionalCatalog;
          break;
        case 'GET /api/workspace':
          await workspaceWrites;
          result = visibleWorkspace(await getWorkspace(), charts, region);
          break;
        case 'POST /api/workspace/actions':
          try { validateWorkspaceAction(body, region); } catch (error) { throw invalid(error); }
          result = await changeWorkspace(state => applyWorkspaceAction(state, body, charts, region), {
            replace: body.type === 'clear' || (body.type === 'backup' && body.mode === 'replace'),
          });
          break;
        case 'POST /api/workspace/migrate': {
          let legacy: LocalState;
          try { legacy = parseLegacyWorkspace(body); } catch (error) { throw invalid(error); }
          result = await changeWorkspace(state => mergeLegacyWorkspace(state, legacy, charts), { migrate: true });
          break;
        }
        case 'GET /api/sources': {
          const [connection, portals] = await Promise.all([getConnection(), browserSources?.list()]);
          result = { sources: [...(portals ?? []), connection] };
          break;
        }
        case 'POST /api/sources/lxns/bind':
          result = await sourceOperation(connection => bind(connection, body.token));
          break;
        case 'DELETE /api/sources/lxns/binding':
          result = await sourceOperation(unbind);
          break;
        case 'POST /api/sources/lxns/sync':
          result = await sourceOperation(sync);
          break;
        case 'GET /api/covers/cached':
          result = await coverRequest('covers.cached');
          break;
        case 'GET /api/covers/status':
          result = await coverRequest('covers.status');
          break;
        case 'POST /api/covers/download':
          result = await coverRequest('covers.start');
          break;
        default:
          throw new SyncError('NOT_FOUND', '接口不存在。', 404);
      }
    } catch (error) {
      const failure = error instanceof SyncError ? error : new SyncError('SERVICE_ERROR', '本机数据操作失败，请稍后重试。', 500);
      return new Response(JSON.stringify({ error: failure.message, code: failure.code }), { status: failure.status });
    }
    throwIfAborted(init?.signal);
    return new Response(JSON.stringify(result), { headers: { 'Content-Type': 'application/json' } });
  };
}

export function createIosApiFetch(call: typeof callIos = callIos, region: WorkspaceRegion = workspaceRegion): typeof fetch {
  return createNativeApiFetch(call, region);
}

export function createAndroidApiFetch(call: typeof callAndroid = callAndroid, region: WorkspaceRegion = workspaceRegion): typeof fetch {
  return createNativeApiFetch((operation, params) => call(operation, { ...params, region }), region);
}

let iosFetch: typeof fetch | undefined;
let androidFetch: typeof fetch | undefined;
export const iosApiFetch: typeof fetch = (input, init) => (iosFetch ??= createIosApiFetch())(input, init);

export function selectWorkspaceFetch(webFetch: typeof fetch): typeof fetch {
  if (isAndroidApp()) return androidFetch ??= createAndroidApiFetch();
  return isIosApp() ? iosApiFetch : webFetch;
}
