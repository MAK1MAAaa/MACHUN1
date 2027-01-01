import type { WorkspaceResult, WorkspaceRegion } from "../src/types/workspace";
import { parseSyncScores } from "../src/core/sync/scores";
import { catalogByKey } from "../src/core/catalog";
import { DEFAULT_WORKSPACE_REGION } from "../src/core/regions/rules";
import { SYNC_SOURCE, type SourceConnection, type SyncResult } from "../src/types/sync";
import type { CatalogChart } from "../src/types/catalog";
import { SyncError } from "../src/core/sync/provider";
import type { SourceStore, SavedSource } from "./store";
import { LxnsProvider } from "../src/core/sync/providers/lxns";
import type { WorkspaceRepository } from "./workspace";

interface ManagerOptions {
  store: SourceStore;
  legacyCnStore?: SourceStore;
  workspaces?: Record<WorkspaceRegion, WorkspaceRepository>;
  lxns?: LxnsProvider;
  charts?: Map<string, CatalogChart>;
  region?: WorkspaceRegion;
}

type LxnsRegion = { store: SourceStore; workspace: WorkspaceRepository };
const accountConflict = "国服和日服绑定了不同的落雪账号，请重新绑定后再同步两服。";
const unbound: SavedSource = { binding: null, lastAttemptAt: null, lastSuccessAt: null };

export function createSharedLxnsManager(cn: LxnsRegion, jp: LxnsRegion, lxns?: LxnsProvider) {
  return new SourceManager({
    store: jp.store, legacyCnStore: cn.store, lxns, region: "jp",
    workspaces: { cn: cn.workspace, jp: jp.workspace },
  });
}

export function safeError(error: unknown): SyncError {
  if (error instanceof SyncError) return error;
  return new SyncError("SERVICE_ERROR", "本地服务无法完成操作，请检查网络和本地目录权限后重试。", 500);
}

export class SourceManager {
  private saved!: SavedSource;
  private credentialStore: SourceStore;
  private connection!: SourceConnection;
  private conflictingAccounts = false;
  private task?: Promise<unknown>;
  private closing = false;
  private readonly lxns: LxnsProvider;

  constructor(private readonly options: ManagerOptions) {
    this.credentialStore = options.store;
    this.lxns = options.lxns ?? new LxnsProvider();
  }

  async initialize(): Promise<void> {
    await this.options.store.initialize();
    const primary = await this.options.store.load(SYNC_SOURCE);
    const legacy = this.options.legacyCnStore;
    await legacy?.initialize();
    const cn = await legacy?.load(SYNC_SOURCE);
    // Leave existing credentials in place until the user explicitly binds or unbinds.
    const reuseCn = !primary.binding && cn?.binding;
    const saved = reuseCn ? cn : primary;
    this.credentialStore = reuseCn && legacy ? legacy : this.options.store;
    this.conflictingAccounts = !!primary.binding && !!cn?.binding && primary.binding.identity.id !== cn.binding.identity.id;
    this.saved = saved;
    this.connection = {
      source: SYNC_SOURCE, status: saved.binding ? "ready" : "unbound", bound: Boolean(saved.binding),
      identity: saved.binding?.identity ?? null, lastAttemptAt: saved.lastAttemptAt,
      lastSuccessAt: saved.lastSuccessAt, error: null,
    };
    if (this.conflictingAccounts) {
      this.connection.status = "auth_required";
      this.connection.identity = null;
      this.connection.error = accountConflict;
    }
  }

  connections(): SourceConnection[] {
    return [structuredClone(this.connection)];
  }

  private available(): void {
    if (this.closing) throw new SyncError("SHUTTING_DOWN", "服务正在关闭。", 503);
    if (this.task) throw new SyncError("BUSY", "该来源正在处理，请等待完成。", 409);
  }

  private operate<T>(work: () => Promise<T>): Promise<T> {
    const task = Promise.resolve().then(work).catch(error => {
      const safe = safeError(error);
      this.connection.status = this.conflictingAccounts || safe.code === "AUTH_REQUIRED" || safe.code === "IDENTITY_CHANGED" ? "auth_required" : "error";
      this.connection.error = safe.message;
      throw safe;
    }).finally(() => { this.task = undefined; });
    this.task = task;
    return task;
  }

  async bind(token?: string): Promise<SourceConnection> {
    this.available();
    const normalized = token?.trim();
    if (!normalized || normalized.length > 4096 || /[\r\n\x00-\x1f]/.test(normalized)) {
      throw new SyncError("INVALID_TOKEN", "请输入有效的落雪个人 API Token。", 400);
    }
    this.connection.status = "binding";
    this.connection.error = null;
    return this.operate(async () => {
      const identity = await this.lxns.identify(normalized);
      const saved = { binding: { identity, token: normalized }, lastAttemptAt: null, lastSuccessAt: null };
      await this.options.store.save(SYNC_SOURCE, saved);
      try {
        await this.options.legacyCnStore?.save(SYNC_SOURCE, unbound);
      } catch (error) {
        const previous = this.credentialStore === this.options.store ? this.saved : unbound;
        await this.options.store.save(SYNC_SOURCE, previous);
        throw error;
      }
      this.credentialStore = this.options.store;
      this.conflictingAccounts = false;
      this.saved = saved;
      Object.assign(this.connection, {
        status: "ready", bound: true, identity, error: null, lastAttemptAt: null, lastSuccessAt: null,
      });
      return structuredClone(this.connection);
    });
  }

  async unbind(): Promise<SourceConnection> {
    this.available();
    return this.operate(async () => {
      await this.options.legacyCnStore?.save(SYNC_SOURCE, unbound);
      await this.options.store.save(SYNC_SOURCE, unbound);
      this.credentialStore = this.options.store;
      this.conflictingAccounts = false;
      this.saved = unbound;
      Object.assign(this.connection, {
        status: "unbound", bound: false, identity: null, error: null, lastAttemptAt: null, lastSuccessAt: null,
      });
      return structuredClone(this.connection);
    });
  }

  async sync(mergeSync?: (result: SyncResult) => Promise<WorkspaceResult>, region = this.options.region ?? DEFAULT_WORKSPACE_REGION): Promise<SyncResult> {
    this.available();
    if (this.conflictingAccounts) throw new SyncError("IDENTITY_CHANGED", accountConflict, 409);
    const binding = this.saved.binding;
    if (!binding) throw new SyncError("NOT_BOUND", "请先绑定落雪。", 409);
    this.connection.status = "syncing";
    this.connection.error = null;
    const started = { ...this.saved, lastAttemptAt: new Date().toISOString() };
    this.connection.lastAttemptAt = started.lastAttemptAt;
    return this.operate(async () => {
      await this.credentialStore.save(SYNC_SOURCE, started);
      this.saved = started;
      const { identity, scores } = await this.lxns.fetchScores(binding.token, binding.identity);
      const connection = structuredClone(this.connection);
      const { workspaces } = this.options;
      let result: SyncResult;
      if (workspaces) {
        result = workspaces.jp.syncLxns(workspaces.cn, scores, connection, region);
      } else {
        const parsed = parseSyncScores(scores, SYNC_SOURCE, this.options.charts ?? catalogByKey, region);
        result = { source: SYNC_SOURCE, ...parsed, connection };
        const workspace = await mergeSync?.(result);
        result = { ...result, workspace, report: workspace?.report ?? result.report };
      }
      const completedAt = result.workspace?.state.syncHistory?.lastSuccessAt.lxns ?? new Date().toISOString();
      const saved = { ...this.saved, binding: { ...binding, identity }, lastSuccessAt: completedAt };
      await this.credentialStore.save(SYNC_SOURCE, saved);
      this.saved = saved;
      Object.assign(this.connection, { identity, lastSuccessAt: completedAt, status: "ready" });
      return { ...result, connection: structuredClone(this.connection) };
    });
  }

  async close(): Promise<void> {
    this.closing = true;
    await this.task?.catch(() => undefined);
  }
}
