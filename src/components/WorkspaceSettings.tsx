import { useEffect, useRef, useState, type ReactNode } from "react";
import { isIosApp } from "../core/iosBridge";
import type { WorkspaceRegion } from "../core/regions";
import type { ExternalScoreSource } from "../core/sources";
import { DIFFICULTIES } from "../types";
import type { SyncHistory } from "../core/syncHistory";
import { SYNC_SOURCE, SYNC_SOURCES } from "../syncTypes";
import { CloseButton } from "./CloseButton";
import { SourceSyncControls, type useSourceSync } from "./SourceSyncControls";
import type { useCoverDownload } from "./useCoverDownload";
import "./WorkspaceSettings.css";

const LXNS_API_DOCS = "https://maimai.lxns.net/docs/api/chunithm";

const SOURCE_CARDS: Record<ExternalScoreSource, {
  title: string;
  importLabel: string;
  format: string;
  portal?: { url: string; label: string };
}> = {
  munet: {
    title: "MuNET",
    importLabel: "选择 MuNET JSON 文件",
    format: "选择 MuNET 导出的完整 CHUNITHM 存档，文件需包含 userMusicDetailList 成绩列表。",
    portal: { url: "https://portal.mumur.net/", label: "打开 MuNET 门户" },
  },
  rin: {
    title: "Rin服",
    importLabel: "选择 Rin JSON 文件",
    format: "在 Rin 门户依次进入「中二节奏 → 设定 → 导出玩家存档」，选择导出的 JSON 文件。",
    portal: { url: "https://portal.naominet.live/", label: "打开 Rin 门户" },
  },
  otogame: {
    title: "大饼",
    importLabel: "选择大饼 JSON 文件",
    format: "支持大饼的 Rating／Record 成绩 JSON，包括 Rating 对象曲列表。",
    portal: { url: "https://u.otogame.net/", label: "打开大饼" },
  },
  lxns: {
    title: "国服 · 落雪",
    importLabel: "选择落雪 CSV / JSON",
    format: "支持 chunithm-scores.csv 的 id、level_index、score、upload_time 列，以及落雪标准 success/code/data JSON。",
    portal: { url: LXNS_API_DOCS, label: "API 文档" },
  },
};

const syncTime = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
});

export function backupSummaryRows(history: SyncHistory): [string, string][] {
  const rows = SYNC_SOURCES.map<[string, string]>(source => {
    const timestamp = history.lastSuccessAt[source];
    return [SOURCE_CARDS[source].title, timestamp && Number.isFinite(Date.parse(timestamp)) ? syncTime.format(new Date(timestamp)) : "未同步"];
  });
  const latest = history.otogame;
  rows.push(["大饼 · 同步全部", latest
    ? [latest.title.replace(/\s+/g, " "), DIFFICULTIES[latest.difficulty] ?? "WE", latest.score.toLocaleString("en-US")].join("  ")
    : "暂无记录"]);
  return rows;
}

interface WorkspaceSettingsProps {
  region: WorkspaceRegion;
  covers: Pick<ReturnType<typeof useCoverDownload>, "label" | "disabled" | "start">;
  sourceSync: ReturnType<typeof useSourceSync>;
  exportNickname: { value: string; busy: boolean; save: (nickname: string) => Promise<void> };
  onImportSource: (source: ExternalScoreSource, file: File) => void;
  dataActions?: {
    history: SyncHistory;
    pending: boolean;
    busy: boolean;
    importBackup: (file: File) => void;
    exportBackup: () => void;
    clear: () => void;
  };
  onOpenChange: (open: boolean) => void;
  feedback?: ReactNode;
}

export function WorkspaceSettings({ region, covers, sourceSync, exportNickname, onImportSource, dataActions, onOpenChange, feedback }: WorkspaceSettingsProps) {
  const settings = useRef<HTMLDialogElement>(null);
  const help = useRef<HTMLDialogElement>(null);
  const sourceFile = useRef<HTMLInputElement>(null);
  const backupFile = useRef<HTMLInputElement>(null);
  const sourcePicker = useRef<HTMLDivElement>(null);
  const sourceToggle = useRef<HTMLButtonElement>(null);
  const [selectedSource, setSelectedSource] = useState<ExternalScoreSource>("munet");
  const [sourceMenuOpen, setSourceMenuOpen] = useState(false);
  const [nicknameDraft, setNicknameDraft] = useState<string | null>(null);
  const nickname = nicknameDraft ?? exportNickname.value;
  const isChina = region === "cn";
  const source = isChina ? SYNC_SOURCE : selectedSource;
  const card = SOURCE_CARDS[source];
  const usesToken = source === SYNC_SOURCE;
  const helpTitle = usesToken ? "国服 · 落雪同步方法" : `${card.title} 同步与导入帮助`;

  useEffect(() => { setNicknameDraft(null); }, [exportNickname.value]);

  useEffect(() => {
    if (!sourceMenuOpen) return;
    sourcePicker.current?.querySelector<HTMLButtonElement>('.workspace-source-options [aria-pressed="true"]')?.focus();
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !sourcePicker.current?.contains(event.target)) setSourceMenuOpen(false);
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [sourceMenuOpen]);

  function closeSourceMenu() {
    setSourceMenuOpen(false);
    sourceToggle.current?.focus({ preventScroll: true });
  }

  return <>
    <button type="button" className="workspace-settings-trigger" aria-haspopup="dialog" aria-controls="workspace-settings"
      onClick={() => {
        settings.current?.showModal();
        onOpenChange(true);
      }}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 6h5m4 0h7M4 12h9m4 0h3M4 18h3m4 0h9" />
        <circle cx="11" cy="6" r="2" /><circle cx="15" cy="12" r="2" /><circle cx="9" cy="18" r="2" />
      </svg>
      设置
    </button>
    <dialog ref={settings} className="workspace-settings-dialog" id="workspace-settings" aria-labelledby="workspace-settings-title"
      onClose={() => {
        setSourceMenuOpen(false);
        setNicknameDraft(null);
        onOpenChange(false);
      }} onClick={event => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}>
      <header className="workspace-settings-heading">
        <h2 id="workspace-settings-title">设置</h2>
        <CloseButton className="workspace-settings-close" label="关闭设置" onClick={() => settings.current?.close()} />
      </header>
      <div className="workspace-settings-content">
        {dataActions && <section className="backup-summary" aria-labelledby="backup-summary-title">
          <h3 id="backup-summary-title">最近成功同步</h3>
          <dl>
            {backupSummaryRows(dataActions.history).map(([name, value]) =>
              <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
          </dl>
        </section>}
        <section className={`account-data-toolbar${dataActions ? " account-data-toolbar-expanded" : ""}`} aria-labelledby="account-data-title">
          <h3 id="account-data-title">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <ellipse cx="12" cy="5.5" rx="8" ry="3" />
              <path d="M4 5.5v13c0 4 16 4 16 0v-13M4 12c0 4 16 4 16 0" />
            </svg>
            本地数据
          </h3>
          <div className="account-data-actions">
            {dataActions && <>
              <button type="button" disabled={dataActions.busy} onClick={() => backupFile.current?.click()}>导入备份</button>
              <button type="button" disabled={dataActions.busy} onClick={dataActions.exportBackup}>导出备份</button>
            </>}
            <button type="button" disabled={covers.disabled} onClick={() => { void covers.start(); }}>{covers.label}</button>
            {dataActions && <button type="button" className="account-clear-data" disabled={dataActions.busy} onClick={dataActions.clear}>
              清除数据
            </button>}
          </div>
          {dataActions && <input ref={backupFile} type="file" accept=".json,application/json" aria-label="备份文件" hidden
            onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) dataActions.importBackup(file);
            }} />}
        </section>
        <section className="workspace-source-settings" inert={dataActions?.pending} aria-labelledby="workspace-sources-title">
          <div className="workspace-source-heading">
            <h3 id="workspace-sources-title">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M7 17a5 5 0 0 1-.9-9.92 6.5 6.5 0 0 1 12.4 1.56A4.25 4.25 0 0 1 17 17M12 12v9m-3-3 3 3 3-3" />
              </svg>
              成绩来源
            </h3>
            {!isChina && <div ref={sourcePicker} className="workspace-source-control"
              onBlur={event => {
                const next = event.relatedTarget;
                // WebKit can move focus to the dialog before clicking a button inside the menu.
                if (next instanceof Node && next !== settings.current && !event.currentTarget.contains(next)) setSourceMenuOpen(false);
              }}
              onKeyDown={event => {
                if (event.key === "Escape" && sourceMenuOpen) {
                  event.preventDefault();
                  event.stopPropagation();
                  closeSourceMenu();
                  return;
                }
                if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                event.preventDefault();
                if (!sourceMenuOpen) {
                  setSourceMenuOpen(true);
                  return;
                }
                const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(".workspace-source-options button"));
                const current = options.findIndex(option => option === event.target);
                const step = event.key === "ArrowDown" ? 1 : -1;
                const next = current < 0 ? (step > 0 ? 0 : options.length - 1) : (current + step + options.length) % options.length;
                options[next]?.focus();
              }}>
              <button ref={sourceToggle} type="button" className="workspace-source-picker"
                aria-label="选择成绩来源" aria-describedby="workspace-source-current"
                aria-expanded={sourceMenuOpen} aria-controls="workspace-source-options"
                onClick={() => setSourceMenuOpen(open => !open)}>
                <span id="workspace-source-current">{card.title}</span>
              </button>
              <div id="workspace-source-options" className="workspace-source-options"
                role="group" aria-label="成绩来源选项" hidden={!sourceMenuOpen}>
                {SYNC_SOURCES.map(option => <button key={option} type="button" aria-pressed={option === selectedSource}
                  aria-controls="workspace-source-card" onClick={() => {
                    setSelectedSource(option);
                    closeSourceMenu();
                  }}>{SOURCE_CARDS[option].title}</button>)}
              </div>
            </div>}
          </div>
          {sourceSync.serviceError && <div className="source-service-error" role="alert">
            <p>{sourceSync.serviceError}</p>
            <button type="button" onClick={() => { void sourceSync.refresh(); }}>重新连接</button>
          </div>}
          <article id="workspace-source-card" className={`source-card ${source}`}>
            <div className="source-card-heading">
              <h3>{card.title}</h3>
              <button type="button" className="source-help-button" aria-haspopup="dialog" aria-controls="source-help"
                aria-label={usesToken ? "查看国服落雪同步帮助" : `查看 ${helpTitle}`}
                onClick={() => help.current?.showModal()}>?</button>
            </div>
            <SourceSyncControls key={source} source={source} controller={sourceSync} showSuccessTime={!dataActions} />
            <div className="source-actions split">
              <button type="button" className="source-import-button" onClick={() => sourceFile.current?.click()}>{card.importLabel}</button>
              {card.portal && <a href={card.portal.url} target="_blank" rel="noreferrer">{card.portal.label}</a>}
            </div>
          </article>
          <input key={source} ref={sourceFile} type="file" aria-label="成绩文件"
            accept={usesToken ? "application/json,text/csv,.json,.csv" : "application/json,.json"} hidden
            onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) onImportSource(source, file);
            }} />
        </section>
        <form className="workspace-export-nickname field-group" onSubmit={event => {
          event.preventDefault();
          void exportNickname.save(nickname.trim());
        }}>
          <label htmlFor="workspace-export-nickname">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="7.5" r="4" />
              <path d="M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2" />
            </svg>
            导出昵称
          </label>
          <div className="source-actions">
            <input id="workspace-export-nickname" type="text" autoComplete="off" enterKeyHint="done"
              placeholder={sourceSync.connections.lxns.identity?.label || "神秘游客"}
              value={nickname} disabled={exportNickname.busy} onChange={event => setNicknameDraft(event.currentTarget.value)} />
            <button className="primary" type="submit" disabled={exportNickname.busy || nickname.trim() === exportNickname.value}>
              保存昵称
            </button>
          </div>
        </form>
      </div>
      {feedback}
    </dialog>
    <dialog ref={help} className="modal source-help-modal" id="source-help" aria-labelledby="source-help-title"
      onClick={event => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}>
      <div className="source-help-heading">
        <h2 id="source-help-title">{helpTitle}</h2>
        <CloseButton label="关闭帮助" onClick={() => help.current?.close()} />
      </div>
      {usesToken ? <ol className="source-help-steps">
        <li>在落雪账号详情中生成个人 API 密钥。</li>
        <li>在设置的「成绩来源」中粘贴 Token，点击「保存 Token」。</li>
        <li>绑定成功后点击「同步成绩」，同步会合并更高分和达成标记。</li>
        <li>也可以在落雪「中二节奏 → 成绩管理 → 备份成绩」导出成绩，再通过「选择落雪 CSV / JSON」导入。</li>
      </ol> : <ol className="source-help-steps">
        <li>点击「绑定账号」，在打开的网页中完成登录。</li>
        {isIosApp() && <li>登录后，轻点「确认绑定」。</li>}
        {source === "otogame"
          ? <li>「同步 B50」需要帝企鹅权限，只读取旧曲 B30 和新曲 N20。没有该权限时，请选择「同步全部」读取游玩历史。</li>
          : <li>设置中显示已绑定后，点击「同步成绩」。</li>}
      </ol>}
      <dl className="source-help-details">
        <div>
          <dt>支持格式</dt>
          <dd>{card.format}</dd>
        </div>
        {usesToken && <div className="caution">
          <dt>安全提示</dt>
          <dd>Token 由本机保存。解绑可清除已保存的 Token。</dd>
        </div>}
      </dl>
      {card.portal && <div className="source-help-actions">
        <a href={usesToken ? `${LXNS_API_DOCS}#个人-api` : card.portal.url} target="_blank" rel="noreferrer">
          {usesToken ? "查看个人 API 文档" : card.portal.label}
        </a>
      </div>}
    </dialog>
  </>;
}
