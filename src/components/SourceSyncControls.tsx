import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createSyncClient } from "../core/syncClient";
import { otogamePlaySummary, type SyncHistory } from "../core/syncHistory";
import type { ExternalScoreSource, SourceImportReport } from "../core/sources";
import { SYNC_SOURCE, SYNC_SOURCES, type ConnectionStatus, type SourceConnection, type SyncResult } from "../syncTypes";

type PendingOperation = "bind" | "sync" | "b50" | "unbind";
export type SyncOutcome = { source: ExternalScoreSource } & ({ report: SourceImportReport } | { error: string });

function initialConnections() {
  return Object.fromEntries(SYNC_SOURCES.map(source => [source, {
    source, status: "unbound", bound: false, identity: null,
    lastAttemptAt: null, lastSuccessAt: null, error: null,
  } satisfies SourceConnection])) as Record<ExternalScoreSource, SourceConnection>;
}

const STATUS_LABEL: Record<ConnectionStatus, string> = {
  unbound: "未绑定", binding: "等待网页登录", ready: "已绑定", syncing: "正在同步",
  auth_required: "需要重新绑定", error: "操作失败",
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "本地同步请求失败";
}

export function useSourceSync(onSynced: (result: SyncResult) => void, enabled = true) {
  const abort = useRef(new AbortController());
  const client = useRef(createSyncClient(fetch, () => abort.current.signal)).current;
  const [connections, setConnections] = useState(initialConnections);
  const [pending, setPending] = useState<Partial<Record<ExternalScoreSource, PendingOperation>>>({});
  const [serviceError, setServiceError] = useState<string | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [errors, setErrors] = useState<Partial<Record<ExternalScoreSource, string>>>({});
  const [outcome, setOutcome] = useState<SyncOutcome | null>(null);
  const dismissOutcome = useCallback(() => setOutcome(null), []);
  const operations = useRef<Partial<Record<ExternalScoreSource, PendingOperation>>>({});
  const revisions = useRef({ munet: 0, rin: 0, otogame: 0, lxns: 0 });
  const listRevision = useRef(0);
  const syncedCallback = useRef(onSynced);
  useEffect(() => { syncedCallback.current = onSynced; }, [onSynced]);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    const request = ++listRevision.current;
    const started = { ...revisions.current };
    try {
      const sources = await client.list();
      if (request !== listRevision.current) return;
      setConnections(current => {
        const next = { ...current };
        for (const connection of sources) {
          const source = connection.source;
          if (SYNC_SOURCES.includes(source) && started[source] === revisions.current[source]) {
            next[source] = connection;
          }
        }
        return next;
      });
      setServiceError(null);
    } catch (error) {
      if (request === listRevision.current) setServiceError(errorText(error));
    } finally {
      if (request === listRevision.current) setLoading(false);
    }
  }, [client, enabled]);

  useEffect(() => {
    if (abort.current.signal.aborted) abort.current = new AbortController();
    void refresh();
    return () => {
      abort.current.abort();
      for (const source of SYNC_SOURCES) revisions.current[source]++;
      listRevision.current++;
      operations.current = {};
    };
  }, [refresh]);

  const busy = Object.values(pending).some(Boolean) || Object.values(connections).some(connection =>
    connection.status === "binding" || connection.status === "syncing");
  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => { void refresh(); }, 1_500);
    return () => window.clearInterval(timer);
  }, [busy, refresh]);

  const run = async (source: ExternalScoreSource, operation: PendingOperation, token?: string): Promise<boolean> => {
    const connection = connections[source];
    if (!enabled || operations.current[source] || connection.status === "syncing") return false;
    if (connection.status === "binding" && (operation !== "unbind" || source === SYNC_SOURCE)) return false;
    const syncing = operation === "sync" || operation === "b50";
    if (syncing && (loading || !connection.bound || connection.status === "auth_required")) return false;
    operations.current[source] = operation;
    const started = ++revisions.current[source];
    setPending(current => ({ ...current, [source]: operation }));
    setErrors(current => ({ ...current, [source]: undefined }));
    try {
      if (syncing) {
        setOutcome(current => current?.source === source ? null : current);
        const result = await client.sync(source, operation === "b50" ? "b50" : undefined);
        if (started !== revisions.current[source]) return false;
        syncedCallback.current(result);
        setOutcome({ source, report: result.report });
        setConnections(current => ({ ...current, [source]: result.connection }));
      } else {
        const next = operation === "bind" ? await client.bind(token, source) : await client.unbind(source);
        if (started !== revisions.current[source]) return false;
        setConnections(current => ({ ...current, [source]: next }));
      }
      setServiceError(null);
      return true;
    } catch (error) {
      if (started === revisions.current[source]) {
        const message = errorText(error);
        setErrors(current => ({ ...current, [source]: message }));
        if (syncing) setOutcome({ source, error: message });
      }
      return false;
    } finally {
      if (started === revisions.current[source]) {
        revisions.current[source]++;
        delete operations.current[source];
        setPending(current => ({ ...current, [source]: undefined }));
        void refresh();
      }
    }
  };

  return { connections, pending, serviceError, loading, errors, refresh, run, busy, outcome, dismissOutcome };
}

type SourceSyncController = ReturnType<typeof useSourceSync>;

export function SourceSyncControls({ source, controller, history, importLabel, onImport }: {
  source: ExternalScoreSource;
  importLabel: string;
  onImport: () => void;
  controller: SourceSyncController;
  history?: SyncHistory;
}) {
  const [token, setToken] = useState("");
  const [editingToken, setEditingToken] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreId = useId();
  const connection = controller.connections[source];
  const operation = controller.pending[source];
  const usesToken = source === SYNC_SOURCE;
  const isOtogame = source === "otogame";
  const lastSuccessAt = history ? history.lastSuccessAt[source] : connection.lastSuccessAt;
  const latest = isOtogame ? otogamePlaySummary(history?.otogame) : undefined;
  const running = connection.status === "binding" || connection.status === "syncing";
  const busy = Boolean(operation) || running;
  const syncDisabled = busy || controller.loading || !connection.bound || connection.status === "auth_required";
  const showToken = usesToken && (!connection.bound || connection.status === "auth_required" || editingToken);
  const canUnbind = connection.bound || running || Boolean(operation) || connection.status !== "unbound";
  const error = controller.errors[source] ?? connection.error;
  const errorInNotice = controller.outcome?.source === source && "error" in controller.outcome && controller.outcome.error === error;
  const status = operation === "unbind" ? "正在清除绑定"
    : operation === "b50" ? "正在同步 B50"
    : operation === "sync" ? "正在同步"
    : operation === "bind" ? "正在建立绑定"
    : usesToken && connection.status === "binding" ? "正在验证 Token"
    : STATUS_LABEL[connection.status];

  const bind = async () => {
    if (usesToken && !showToken) {
      setEditingToken(true);
      return;
    }
    if (await controller.run(source, "bind", token)) {
      setToken("");
      setEditingToken(false);
    }
  };

  const bindButton = (primary: boolean) => <button type="button" className={primary ? "primary" : undefined}
    disabled={busy || controller.loading || (showToken && !token.trim())} onClick={() => { void bind(); }}>
    {usesToken ? (showToken ? "保存 Token" : "更换 Token")
      : connection.bound || connection.status === "auth_required" ? "重新登录" : "绑定账号"}
  </button>;
  const unbindButton = canUnbind && <button type="button" className="source-unbind-button"
    disabled={Boolean(operation) || controller.loading || connection.status === "syncing" || (usesToken && running)}
    onClick={async () => {
      if (await controller.run(source, "unbind")) { setToken(""); setEditingToken(false); }
    }}>{!usesToken && connection.status === "binding" ? "取消绑定" : "解绑"}</button>;
  const importButton = <button type="button" onClick={onImport} aria-label={importLabel} title={importLabel}>导入文件</button>;
  // One main action per source: sync a working connection, otherwise restore it.
  const canSync = connection.bound && connection.status !== "auth_required" && !showToken;

  return <div className="source-sync-controls">
    <div className="source-connection-heading">
      <span className={`source-connection-status ${connection.status}`} role="status">{controller.loading ? "正在读取绑定" : status}</span>
      {connection.identity && <span className="source-identity" title={connection.identity.id}>{connection.identity.label}{connection.identity.cardId ? ` · 卡 ${connection.identity.cardId}` : ""}</span>}
    </div>
    {showToken && <label className="source-token">
      <span>个人 API Token</span>
      <input type="password" value={token} onChange={(event) => setToken(event.target.value)} placeholder="首次绑定时填写" autoComplete="off" disabled={busy} />
    </label>}
    {!usesToken && connection.status === "binding" && <p className="source-sync-note">请在打开的网页中完成登录。</p>}
    {connection.status === "syncing" && connection.progress && <p className="source-sync-note" role="status">
      已读取 {connection.progress.completedPages} 页。
      {connection.progress.retryAt && `下次尝试 ${new Date(connection.progress.retryAt).toLocaleTimeString("zh-CN", { hour12: false })}`}
    </p>}
    <div className="source-actions source-sync-actions">
      {canSync ? <>
        <button type="button" className="primary" disabled={syncDisabled} onClick={() => { void controller.run(source, "sync"); }}>
          {operation === "sync" || (!isOtogame && connection.status === "syncing") ? "正在同步" : isOtogame ? "同步全部" : "同步成绩"}
        </button>
        {isOtogame && <button type="button" disabled={syncDisabled} onClick={() => { void controller.run(source, "b50"); }}>
          {operation === "b50" ? "正在同步 B50" : "同步 B50"}
        </button>}
      </> : bindButton(true)}
      {editingToken && connection.bound && <button type="button" onClick={() => { setToken(""); setEditingToken(false); }}>取消</button>}
      {canUnbind
        ? <button type="button" className="source-more-button" aria-expanded={moreOpen} aria-controls={moreId} onClick={() => setMoreOpen(!moreOpen)}>更多</button>
        : importButton}
    </div>
    {canUnbind && <div id={moreId} className="source-actions source-more" hidden={!moreOpen}>
      {importButton}{canSync && bindButton(false)}{unbindButton}
    </div>}
    <div className="source-sync-history">
      <span>上次同步：{lastSuccessAt ? new Date(lastSuccessAt).toLocaleString("zh-CN") : "尚未同步"}</span>
      {connection.lastAttemptAt && connection.lastAttemptAt !== lastSuccessAt && <span>最近尝试：{new Date(connection.lastAttemptAt).toLocaleString("zh-CN")}</span>}
      {isOtogame && <span className="source-latest-play">
        同步全部 · 最近一首：{latest ? <>
          <span title={latest.title}>{latest.title}</span>
          <span>{latest.difficulty} {latest.score}</span>
        </> : "暂无记录"}
      </span>}
    </div>
    {error && <p className="source-sync-error" role={errorInNotice ? undefined : "alert"}>{error}</p>}
  </div>;
}
