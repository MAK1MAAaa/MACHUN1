import type { OtogameCheckpoint } from '../../../types/sources';
import { SyncError, requireIdentity } from '../../../core/sync/provider';
import type { WorkspaceResult } from '../../../types/workspace';
import { BROWSER_SOURCES, type BrowserSource, type SourceConnection, type SourceIdentity, type SyncResult } from '../../../types/sync';
import type { CatalogChart } from '../../../types/catalog';
import type { NativeCall } from '../bridge';
import { cloneWorkspaceData } from '../../../core/workspace/runtime';
import { parseSyncScores } from '../../../core/sync/scores';

type History = Pick<SourceConnection, 'lastAttemptAt' | 'lastSuccessAt'> & { identity: SourceIdentity };
type Histories = Partial<Record<BrowserSource, History>>;
type BrowserConnection = SourceConnection & { source: BrowserSource };
type Operation = {
  kind: 'bind' | 'sync' | 'unbind';
  done: Promise<unknown>;
  cancellation?: Promise<SourceConnection>;
};
type Slot = { connection: BrowserConnection; operation?: Operation };
type PortalReply<T> = { ok: true; value: T } | { ok: false; code: string; error: string };

function connectionFor(source: BrowserSource, identity: SourceIdentity | null, history?: History): BrowserConnection {
  const matches = identity && history?.identity.id === identity.id && history.identity.cardId === identity.cardId;
  return {
    source, identity, bound: Boolean(identity), status: identity ? 'ready' : 'unbound',
    lastAttemptAt: matches ? history.lastAttemptAt : null,
    lastSuccessAt: matches ? history.lastSuccessAt : null,
    error: null,
  };
}

export function createNativeBrowserSources(
  call: NativeCall,
  charts: Map<string, CatalogChart>,
  merge: (result: SyncResult) => Promise<WorkspaceResult>,
  getCheckpoint: () => Promise<OtogameCheckpoint | undefined>,
) {
  const storage = { key: 'browserSources', region: 'jp' };
  let loading: Promise<Map<BrowserSource, Slot>> | undefined;
  let historyWrites: Promise<unknown> = Promise.resolve();

  async function portal<T>(action: 'identity' | 'bind' | 'cancel' | 'unbind' | 'sync' | 'syncB50', source: BrowserSource, checkpoint?: OtogameCheckpoint): Promise<T> {
    let reply: PortalReply<T>;
    try {
      reply = await call<PortalReply<T>>(`portal.${action}`, { source, ...(checkpoint ? { checkpoint } : {}) });
    } catch {
      throw new SyncError('PORTAL_UNAVAILABLE', '无法连接本机网页登录服务，请稍后重试。', 503);
    }
    if (reply.ok) return reply.value;
    const status = reply.code === 'AUTH_REQUIRED' ? 401
      : reply.code === 'IDENTITY_CHANGED' || reply.code === 'BUSY' ? 409 : 502;
    throw new SyncError(reply.code, reply.error, status);
  }

  async function readHistory() {
    return await call<Histories | null>('storage.read', storage) ?? {};
  }

  function slots() {
    loading ??= (async () => {
      const history = await readHistory();
      return new Map(await Promise.all(BROWSER_SOURCES.map(async source => {
        const identity = await portal<SourceIdentity | null>('identity', source);
        return [source, { connection: connectionFor(source, identity, history[source]) }] as const;
      })));
    })().catch(error => {
      loading = undefined;
      throw error;
    });
    return loading;
  }

  function remember(connection: BrowserConnection) {
    const { source, identity, lastAttemptAt, lastSuccessAt } = connection;
    const task = historyWrites.then(async () => {
      const history = await readHistory();
      if (identity) history[source] = { identity, lastAttemptAt, lastSuccessAt };
      else delete history[source];
      if (await call<boolean>('storage.write', { ...storage, value: history }) !== true) {
        throw new Error('日服同步记录保存失败。');
      }
    });
    historyWrites = task.catch(() => undefined);
    return task;
  }

  function operate<T>(slot: Slot, kind: Operation['kind'], work: () => Promise<T>): Promise<T> {
    if (slot.operation) throw new SyncError('BUSY', '该来源正在处理，请等待完成。', 409);
    const done = Promise.resolve().then(work).catch(error => {
      const safe = error instanceof SyncError ? error : new SyncError('SERVICE_ERROR', '本机成绩操作失败，请稍后重试。', 500);
      slot.connection.status = safe.code === 'AUTH_REQUIRED' || safe.code === 'IDENTITY_CHANGED' ? 'auth_required' : 'error';
      slot.connection.error = safe.message;
      throw safe;
    }).finally(() => { slot.operation = undefined; });
    slot.operation = { kind, done };
    return done;
  }

  return {
    async list(): Promise<SourceConnection[]> {
      return [...(await slots()).values()].map(slot => cloneWorkspaceData(slot.connection));
    },
    async bind(source: BrowserSource): Promise<SourceConnection> {
      const slot = (await slots()).get(source)!;
      const previous = slot.connection;
      const task = operate(slot, 'bind', async () => {
        const identity = await portal<SourceIdentity | null>('bind', source);
        if (!identity) {
          slot.connection = previous;
          return;
        }
        slot.connection = connectionFor(source, identity);
        await remember(slot.connection).catch(() => undefined);
      });
      slot.connection = { ...previous, status: 'binding', error: null };
      // Keep the UI responsive while the user signs in and confirms in the native portal.
      void task.catch(() => undefined);
      return cloneWorkspaceData(slot.connection);
    },
    async unbind(source: BrowserSource): Promise<SourceConnection> {
      const slot = (await slots()).get(source)!;
      const binding = slot.operation;
      if (binding?.kind === 'bind') {
        binding.cancellation ??= (async () => {
          await portal('cancel', source);
          await binding.done.catch(() => undefined);
          return cloneWorkspaceData(slot.connection);
        })();
        return binding.cancellation;
      }
      return operate(slot, 'unbind', async () => {
        await portal('unbind', source);
        slot.connection = connectionFor(source, null);
        await remember(slot.connection).catch(() => undefined);
        return cloneWorkspaceData(slot.connection);
      });
    },
    async sync(source: BrowserSource, mode?: 'b50'): Promise<SyncResult> {
      const slot = (await slots()).get(source)!;
      const identity = slot.connection.identity;
      if (!identity) throw new SyncError('NOT_BOUND', '请先绑定该来源。', 409);
      if (slot.connection.status === 'auth_required') throw new SyncError('AUTH_REQUIRED', '请重新登录该来源。', 401);
      const task = operate(slot, 'sync', async () => {
        await remember(slot.connection).catch(() => undefined);
        const checkpoint = source === 'otogame' && !mode ? await getCheckpoint() : undefined;
        const payload = await portal<unknown>(mode === 'b50' ? 'syncB50' : 'sync', source, checkpoint);
        const currentIdentity = await portal<SourceIdentity | null>('identity', source);
        if (!currentIdentity) throw new SyncError('AUTH_REQUIRED', '请重新登录该来源。', 401);
        requireIdentity(currentIdentity, identity);
        const parsed = parseSyncScores(payload, source, charts, 'jp', checkpoint);
        const result = { source, ...parsed, connection: cloneWorkspaceData(slot.connection) };
        const workspace = await merge(result);
        Object.assign(slot.connection, { status: 'ready', lastSuccessAt: workspace.state.syncHistory?.lastSuccessAt[source] ?? new Date().toISOString() });
        // The scores have committed even if updating the sync history fails.
        await remember(slot.connection).catch(() => undefined);
        return { ...result, workspace, report: workspace.report ?? parsed.report, connection: cloneWorkspaceData(slot.connection) };
      });
      Object.assign(slot.connection, { status: 'syncing', error: null, lastAttemptAt: new Date().toISOString() });
      return task;
    },
  };
}
