import { chartKey } from "./catalog/chartKey";
import { portalSyncMode, SyncError } from '../../server/provider';
import { LxnsProvider } from '../../server/providers/lxns';
import type { WorkspaceSnapshot, WorkspaceResult, LocalState, WorkspaceRegion } from '../types/workspace';
import { BROWSER_SOURCES, SYNC_SOURCE, type SourceConnection, type SyncResult } from '../types/sync';
import type { CatalogChart } from '../types/catalog';
import { callAndroid, isAndroidApp } from './androidBridge';
import { callIos, isIosApp } from './iosBridge';
import { createNativeBrowserSources } from './regions/jp/nativeBrowserSources';
import { calculateChartRating } from './score/rating';
import { getRegionCatalog } from './catalog/regionCatalog';
import { workspaceRegion } from './regions';
import { acceptsScoreSource, REGION_RULES } from './regions/rules';
import { EMPTY_STATE } from './storage';
import { readSyncHistory, readOtogameCheckpoint } from './syncHistory';
import type { OtogameCheckpoint } from '../types/sources';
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
    if (!acceptsScoreSource(region, record.source)) continue;
    const chart = charts.get(key);
    if (chart) scores[key] = {
      ...record, title: chart.title, constant: chart.constant,
      rating: calculateChartRating(record.score, chart.constant),
    };
  }
  return { ...snapshot, state: { ...snapshot.state, scores } };
}

type Mutation = (state: LocalState) => WorkspaceMutation;
type ChangeOptions = { migrate?: boolean; replace?: boolean };

// The CN page and its JP settings can both update the same native CN snapshot.
let workspaceWrites: Promise<void> = Promise.resolve();

function createRegionStore(call: typeof callIos, region: WorkspaceRegion) {
  const regionalCatalog = getRegionCatalog(region);
  const charts = new Map(regionalCatalog.charts.map(chart => [chartKey(chart), chart]));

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

  async function stage(mutate: Mutation, { migrate = false, replace = false }: ChangeOptions): Promise<{
    result: WorkspaceResult;
    save: () => Promise<void>;
  }> {
    const stored = await getWorkspace();
    const before = visibleWorkspace(stored, charts, region);
    if (REGION_RULES[region].syncHistory && !before.state.syncHistory && !replace) {
      const [lxns, portals] = await Promise.all([
        read<SourceConnection>('source'),
        read<Record<string, Pick<SourceConnection, 'lastSuccessAt'>>>('browserSources'),
      ]);
      const lastSuccessAt = Object.fromEntries(BROWSER_SOURCES.map(source => [source, portals?.[source]?.lastSuccessAt]));
      before.state.syncHistory = readSyncHistory({ lastSuccessAt: { ...lastSuccessAt, lxns: lxns?.lastSuccessAt } });
    }
    if (migrate && before.legacyMigrated) {
      return { result: { ...before, notice: '旧浏览器数据已经迁移，未重复导入。' }, save: async () => {} };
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
    return {
      result: { ...snapshot, notice: result.notice, report: result.report },
      async save() {
        await write('workspace', { ...snapshot, state });
        checkpoint = state.syncHistory?.otogame ?? null;
      },
    };
  }

  async function getCheckpoint() {
    if (checkpoint === undefined) await getWorkspace();
    return checkpoint ?? undefined;
  }

  async function readBinding() {
    const [saved, present] = await Promise.all([read<SourceConnection>('source'), call<boolean>('token.present')]);
    return saved?.identity && present ? { ...saved, status: 'ready' as const, bound: true, error: null } : null;
  }

  async function setToken(token: string | null) {
    if (await call<boolean>('token.write', { token }) !== true) throw new Error('无法保存落雪 Token。');
  }

  return { call, regionalCatalog, charts, getWorkspace, getCheckpoint, stage, readBinding, setToken, read, write };
}

const conflictingAccounts = '国服和日服绑定了不同的落雪账号，请重新绑定后再同步两服。';

function createNativeApiFetch(call: typeof callIos, region: WorkspaceRegion): typeof fetch {
  const primary = createRegionStore(call, region);
  const { regionalCatalog, charts, getWorkspace } = primary;
  const cn = region === 'jp'
    ? createRegionStore((operation, params) => call('lxns.cn.' + operation, params), 'cn')
    : undefined;
  let credential = primary;
  let conflict = false;
  let sourceLoad: Promise<SourceConnection> | undefined;
  let sourceBusy = false;

  const lxns = new LxnsProvider(async (input, init) => {
    const token = new Headers(init?.headers).get('X-User-Token');
    // Existing CN credentials stay in their native keychain until the next explicit bind.
    const transport = token ? primary : credential;
    const { status, body } = await transport.call<{ status: number; body: string }>('lxns.request', {
      scores: String(input).endsWith('/scores'), ...(token ? { token } : {}),
    });
    return new Response([204, 205, 304].includes(status) ? null : body, { status });
  });

  function changeWorkspace(mutate: Mutation, options: ChangeOptions & { cnMutation?: Mutation } = {}): Promise<WorkspaceResult> {
    const task = workspaceWrites.then(async () => {
      // Validate both catalog mappings before either SQLite write. Only JP commits sync history.
      const current = await primary.stage(mutate, options);
      if (!cn || !options.cnMutation) {
        await current.save();
        return current.result;
      }
      const other = await cn.stage(options.cnMutation, {});
      await other.save();
      try { await current.save(); } catch {
        throw new SyncError('PARTIAL_IMPORT', '国服成绩已保存，日服保存失败，请重新同步或导入。', 500);
      }
      return { ...current.result, regionReports: { cn: other.result.report, jp: current.result.report } };
    });
    workspaceWrites = task.then(() => undefined, () => undefined);
    return task;
  }

  function getConnection(): Promise<SourceConnection> {
    sourceLoad ??= Promise.all([primary.readBinding(), cn?.readBinding()]).then(([saved, legacy]) => {
      credential = !saved && legacy && cn ? cn : primary;
      conflict = !!saved && !!legacy && saved.identity?.id !== legacy.identity?.id;
      if (conflict && saved) return { ...saved, status: 'auth_required' as const, identity: null, error: conflictingAccounts };
      return saved ?? legacy ?? unbound();
    }).catch(error => {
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
        connection.status = conflict || safe.code === 'AUTH_REQUIRED' || safe.code === 'IDENTITY_CHANGED' ? 'auth_required' : 'error';
        connection.error = safe.message;
        throw safe;
      }
    } finally { sourceBusy = false; }
  }

  async function clearLegacyBinding() {
    if (!cn) return;
    try {
      await cn.setToken(null);
      await cn.write('source', unbound());
    } catch (error) {
      sourceLoad = undefined;
      throw error;
    }
    credential = primary;
    conflict = false;
  }

  async function bind(connection: SourceConnection, token: unknown) {
    if (typeof token !== 'string' || !token.trim() || token.length > 4096 || /[\x00-\x1f]/.test(token)) {
      throw new SyncError('INVALID_TOKEN', '请输入有效的落雪个人 API Token。', 400);
    }
    Object.assign(connection, { status: 'binding', error: null });
    const identity = await lxns.identify(token.trim());
    const next: SourceConnection = { ...unbound(), status: 'ready', identity, bound: true };
    const previous = await primary.read<SourceConnection>('source') ?? unbound();
    await primary.write('source', next);
    try { await primary.setToken(token.trim()); } catch (error) {
      await primary.write('source', previous).catch(() => { sourceLoad = undefined; });
      throw error;
    }
    await clearLegacyBinding();
    return { connection: Object.assign(connection, next) };
  }

  async function unbind(connection: SourceConnection) {
    const next = unbound();
    await clearLegacyBinding();
    await primary.setToken(null);
    Object.assign(connection, next);
    await primary.write('source', next);
    return { connection };
  }

  async function sync(connection: SourceConnection): Promise<SyncResult> {
    if (conflict) throw new SyncError('IDENTITY_CHANGED', conflictingAccounts, 409);
    if (!connection.identity || !connection.bound) throw new SyncError('NOT_BOUND', '请先绑定落雪。', 409);
    Object.assign(connection, { status: 'syncing', error: null, lastAttemptAt: new Date().toISOString() });
    await credential.write('source', connection);
    const { identity, scores } = await lxns.fetchScores('', connection.identity);
    const result: SyncResult = { source: SYNC_SOURCE, connection, ...parseSyncScores(scores, SYNC_SOURCE, charts, region) };
    const cnResult: SyncResult | undefined = cn && {
      source: SYNC_SOURCE, connection, ...parseSyncScores(scores, SYNC_SOURCE, cn.charts, 'cn'),
    };
    const workspace = await changeWorkspace(state => mergeSyncResult(state, result, charts, region), {
      cnMutation: cn && cnResult ? state => mergeSyncResult(state, cnResult, cn.charts, 'cn') : undefined,
    });
    Object.assign(connection, { status: 'ready', identity, lastSuccessAt: workspace.state.syncHistory?.lastSuccessAt.lxns ?? new Date().toISOString() });
    // Score commit stays authoritative if writing sync history fails and the operation is retried.
    await credential.write('source', connection).catch(() => undefined);
    return { ...result, workspace, report: workspace.report ?? result.report, regionReports: workspace.regionReports };
  }

  const browserSources = region === 'jp'
    ? createNativeBrowserSources(call, charts,
      result => changeWorkspace(state => mergeSyncResult(state, result, charts, region)),
      primary.getCheckpoint,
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
            cnMutation: cn && body.type === 'import' && body.source === SYNC_SOURCE
              ? state => applyWorkspaceAction(state, { ...body, region: 'cn' }, cn.charts, 'cn') : undefined,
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
  return createNativeApiFetch((operation, params) => call(operation, { ...params, region: operation.startsWith('lxns.cn.') ? 'cn' : region }), region);
}

let iosFetch: typeof fetch | undefined;
let androidFetch: typeof fetch | undefined;
export const iosApiFetch: typeof fetch = (input, init) => (iosFetch ??= createIosApiFetch())(input, init);

let iosSettingsFetch: typeof fetch | undefined;
let androidSettingsFetch: typeof fetch | undefined;

export function selectWorkspaceFetch(webFetch: typeof fetch, region: WorkspaceRegion = workspaceRegion): typeof fetch {
  const settings = region === 'jp' && workspaceRegion === 'cn';
  if (!settings && region !== workspaceRegion && (isAndroidApp() || isIosApp())) {
    // A CN URL normally omits the region, so a JP router could silently serve the wrong workspace.
    return async () => new Response(JSON.stringify({ code: 'INVALID_REGION', error: '工作区区服无效。' }), { status: 400 });
  }
  if (isAndroidApp()) {
    if (settings) return androidSettingsFetch ??= createAndroidApiFetch((op, params) => callAndroid('settings.' + op, params), 'jp');
    return androidFetch ??= createAndroidApiFetch();
  }
  if (isIosApp()) {
    if (settings) return iosSettingsFetch ??= createIosApiFetch((op, params) => callIos('settings.' + op, params), 'jp');
    return iosApiFetch;
  }
  return webFetch;
}
