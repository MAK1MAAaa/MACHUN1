import type { OtogameCheckpoint } from "../../src/types/sources";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { WorkspaceResult } from "../../src/types/workspace";
import { parseSyncScores } from "../../src/core/sync/scores";
import { BROWSER_SOURCES, type BrowserSource, type SourceConnection, type SourceIdentity, type SyncResult } from "../../src/types/sync";
import type { CatalogChart } from "../../src/types/catalog";
import { browserLauncher, type BrowserLauncher, type BrowserSession } from "./browser";
import type { JpSavedSource, JpSourceStore } from "./sourceStore";
import { safeError } from "../manager";
import { SyncError, type BrowserProvider } from "../../src/core/sync/provider";

type OperationKind = "bind" | "sync" | "unbind";

interface Operation {
  kind: OperationKind;
  abort: AbortController;
  previousBinding?: { profile?: string; connection: SourceConnection };
  session?: BrowserSession;
  done: Promise<unknown>;
}

interface Slot {
  saved: JpSavedSource;
  connection: SourceConnection;
  operation?: Operation;
}

interface JpSourceManagerOptions {
  store: JpSourceStore;
  providers: Record<BrowserSource, BrowserProvider>;
  charts: Map<string, CatalogChart>;
  getCheckpoint?: () => OtogameCheckpoint | undefined;
  mergeSync: (result: SyncResult) => Promise<WorkspaceResult>;
  launcher?: BrowserLauncher;
  bindTimeoutMs?: number;
  bindPollMs?: number;
}

function connectionFor(source: BrowserSource, saved: JpSavedSource): SourceConnection {
  return {
    source, status: saved.binding ? "ready" : "unbound", bound: Boolean(saved.binding),
    identity: saved.binding?.identity ?? null,
    lastAttemptAt: saved.lastAttemptAt, lastSuccessAt: saved.lastSuccessAt, error: null,
  };
}

function missingProfile(): SyncError {
  return new SyncError("AUTH_REQUIRED", "本地登录会话缺失，请重新登录该来源。", 401);
}

function isPortalPage(url: string, origin: string): boolean {
  try { return new URL(url).origin === origin; } catch { return false; }
}

export class JpSourceManager {
  private readonly slots = new Map<BrowserSource, Slot>();
  private readonly launcher: BrowserLauncher;
  private closing = false;

  constructor(private readonly options: JpSourceManagerOptions) {
    this.launcher = options.launcher ?? browserLauncher;
  }

  async initialize(): Promise<void> {
    await this.options.store.initialize();
    for (const source of BROWSER_SOURCES) {
      const saved = this.options.store.load(source);
      const connection = connectionFor(source, saved);
      if (saved.binding && !(await this.options.store.hasProfile(saved.binding.profile))) {
        Object.assign(connection, { status: "auth_required", error: missingProfile().message });
      }
      this.slots.set(source, { saved, connection });
    }
  }

  connections(): SourceConnection[] {
    return BROWSER_SOURCES.map(source => structuredClone(this.slot(source).connection));
  }

  private slot(source: BrowserSource): Slot {
    const slot = this.slots.get(source);
    if (!slot) throw new SyncError("INVALID_SOURCE", "不支持该成绩来源。", 404);
    return slot;
  }

  private operate<T>(slot: Slot, kind: OperationKind, work: (operation: Operation) => Promise<T>, replacing?: Operation): Promise<T> {
    if (this.closing) throw new SyncError("SHUTTING_DOWN", "服务正在关闭。", 503);
    if (slot.operation && slot.operation !== replacing) {
      throw new SyncError("BUSY", "该来源正在处理，请等待完成。", 409);
    }
    const abort = new AbortController();
    const done = Promise.resolve().then(() => work(operation)).catch(error => {
      const safe = safeError(error);
      if (!abort.signal.aborted) {
        slot.connection.status = safe.code === "AUTH_REQUIRED" || safe.code === "IDENTITY_CHANGED" ? "auth_required" : "error";
        slot.connection.error = safe.message;
      }
      throw safe;
    }).finally(() => {
      if (slot.operation === operation) slot.operation = undefined;
    });
    const operation: Operation = {
      kind, abort, done,
      ...(kind === "bind" ? { previousBinding: {
        profile: slot.saved.binding?.profile, connection: structuredClone(slot.connection),
      } } : {}),
    };
    slot.operation = operation;
    return done;
  }

  async bind(source: BrowserSource): Promise<SourceConnection> {
    const slot = this.slot(source);
    const pending = this.operate(slot, "bind", operation => this.bindBrowser(source, slot, operation));
    Object.assign(slot.connection, { status: "binding", error: null });
    // Return while the user completes login in their dedicated browser window.
    void pending.catch(() => undefined);
    return structuredClone(slot.connection);
  }

  private async bindBrowser(source: BrowserSource, slot: Slot, operation: Operation): Promise<void> {
    const { store, providers } = this.options;
    const signal = operation.abort.signal;
    signal.throwIfAborted();
    const profile = await store.createProfile(source);
    let committed = false;
    try {
      signal.throwIfAborted();
      const provider = providers[source];
      const session = await this.launcher.open(store.profilePath(profile), provider.loginUrl, true);
      operation.session = session;
      signal.throwIfAborted();
      const identity = await this.waitForIdentity(session, provider, signal);
      await session.context.close();
      operation.session = undefined;
      signal.throwIfAborted();
      const previous = slot.saved.binding;
      const saved = { binding: { identity, profile }, lastAttemptAt: null, lastSuccessAt: null };
      slot.saved = store.save(source, saved);
      committed = true;
      if (previous) await store.removeProfile(previous.profile).catch(() => undefined);
      slot.connection = connectionFor(source, slot.saved);
    } finally {
      await operation.session?.context.close().catch(() => undefined);
      operation.session = undefined;
      if (!committed) await store.removeProfile(profile).catch(() => undefined);
    }
  }

  private async waitForIdentity(session: BrowserSession, provider: BrowserProvider, signal: AbortSignal): Promise<SourceIdentity> {
    const origin = new URL(provider.loginUrl).origin;
    const deadline = Date.now() + (this.options.bindTimeoutMs ?? 5 * 60_000);
    const rejected = new Set<string>();
    const unchanged = new Error("Waiting for new login credentials");
    let transientFailures = 0;
    while (Date.now() < deadline) {
      signal.throwIfAborted();
      const pages = session.context.pages().filter(page => !page.isClosed());
      if (pages.length === 0) break;
      // Some login flows return into another tab. Inspect only the source portal.
      const portal = pages.findLast(page => isPortalPage(page.url(), origin));
      if (portal) {
        session.page = portal;
        // A single verification may renew credentials or check multiple endpoints.
        // Only remember hashes, scoped to this binding, after a definitive rejection.
        const attempted = new Set<string>();
        try {
          const identity = await provider.identify({
            ...session,
            checkLoginCredentials(...parts) {
              const digest = createHash("sha256").update(JSON.stringify(parts)).digest("hex");
              if (rejected.has(digest)) throw unchanged;
              attempted.add(digest);
            },
          });
          if (Date.now() < deadline) return identity;
          break;
        } catch (error) {
          signal.throwIfAborted();
          if (error === unchanged || (error instanceof SyncError && error.code === "AUTH_REQUIRED")) {
            for (const digest of attempted) rejected.add(digest);
            transientFailures = 0;
          } else {
            if (error instanceof SyncError && error.code !== "NETWORK_ERROR" && error.code !== "UPSTREAM_UNAVAILABLE") throw error;
            if (++transientFailures > 3) throw error;
          }
        }
      }
      await delay(Math.min(this.options.bindPollMs ?? 1500, Math.max(0, deadline - Date.now())), undefined, { signal });
    }
    throw new SyncError("LOGIN_CANCELLED", "登录窗口已关闭或等待超时，请重新登录。", 408);
  }

  async unbind(source: BrowserSource): Promise<SourceConnection> {
    const slot = this.slot(source);
    const binding = slot.operation?.kind === "bind" ? slot.operation : undefined;
    return this.operate(slot, "unbind", async () => {
      const { store } = this.options;
      if (binding) {
        binding.abort.abort();
        await binding.session?.context.close().catch(() => undefined);
        await binding.done.catch(() => undefined);
        if (binding.previousBinding && binding.previousBinding.profile === slot.saved.binding?.profile) {
          slot.connection = binding.previousBinding.connection;
          return structuredClone(slot.connection);
        }
      } else {
        if (slot.saved.binding) await store.removeProfile(slot.saved.binding.profile);
        const saved = { binding: null, lastAttemptAt: null, lastSuccessAt: null };
        slot.saved = store.save(source, saved);
      }
      slot.connection = connectionFor(source, slot.saved);
      return structuredClone(slot.connection);
    }, binding);
  }

  async sync(source: BrowserSource, mode?: "b50"): Promise<SyncResult> {
    if (mode && source !== "otogame") throw new SyncError("INVALID_REQUEST", "该来源不支持同步 B50。", 400);
    const slot = this.slot(source);
    const binding = slot.saved.binding;
    if (!binding) throw new SyncError("NOT_BOUND", "请先绑定该来源。", 409);
    if (slot.connection.status === "auth_required") {
      throw new SyncError("AUTH_REQUIRED", "请重新登录该来源。", 401);
    }
    const task = this.operate(slot, "sync", async operation => {
      const { store, providers, charts, mergeSync } = this.options;
      const signal = operation.abort.signal;
      const started = { ...slot.saved, lastAttemptAt: new Date().toISOString() };
      store.save(source, started);
      slot.saved = started;
      slot.connection.lastAttemptAt = started.lastAttemptAt;
      if (!(await store.hasProfile(binding.profile))) throw missingProfile();
      signal.throwIfAborted();
      const provider = providers[source];
      const checkpoint = source === "otogame" && !mode ? this.options.getCheckpoint?.() : undefined;
      const session = await this.launcher.open(store.profilePath(binding.profile), provider.loginUrl, false);
      operation.session = session;
      let payload: unknown;
      try {
        signal.throwIfAborted();
        if (!isPortalPage(session.page.url(), new URL(provider.loginUrl).origin)) {
          throw new SyncError("AUTH_REQUIRED", "登录已过期，请重新登录该来源。", 401);
        }
        payload = await provider.fetchScores(session, binding.identity, progress => {
          if (slot.operation === operation && !signal.aborted) slot.connection.progress = structuredClone(progress);
        }, mode, checkpoint);
      } finally {
        delete slot.connection.progress;
        await session.context.close().catch(() => undefined);
        operation.session = undefined;
      }
      signal.throwIfAborted();
      const parsed = parseSyncScores(payload, source, charts, "jp", checkpoint);
      const result = { source, ...parsed, connection: structuredClone(slot.connection) };
      const workspace = await mergeSync(result);
      slot.saved = store.save(source, { ...slot.saved, lastSuccessAt: workspace.state.syncHistory?.lastSuccessAt[source] ?? new Date().toISOString() });
      slot.connection = connectionFor(source, slot.saved);
      return { ...result, report: workspace.report ?? parsed.report, connection: structuredClone(slot.connection), workspace };
    });
    Object.assign(slot.connection, { status: "syncing", error: null });
    return task;
  }

  async close(): Promise<void> {
    this.closing = true;
    await Promise.all([...this.slots.values()].map(async ({ operation }) => {
      if (!operation) return;
      operation.abort.abort();
      await operation.session?.context.close().catch(() => undefined);
      await operation.done.catch(() => undefined);
    }));
  }
}
