import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { CatalogChart, SingleRating } from "./types";
import { chartKey } from "./core/b30";
import { createFullBackup, downloadFullBackup } from "./core/backup";
import { downloadMunetSongData } from "./core/munetExport";
import { CATALOG_VERSION, catalog, catalogByKey } from "./core/catalog";
import { createB30Export, createB30CandidatesExport, createAjB30Export, createOpB30Export, createB50Export, generateB30Png } from "./core/b30Export";
import { createDownloadResource, type DownloadResource } from "./core/fileDelivery";
import { ImageExportDialog } from "./components/ImageExportDialog";
import { initialRegionView, useRegionTransition } from "./components/RegionSwitcher";
import { RegionTransition } from "./components/RegionTransition";
import { WorkspaceHeader } from "./components/WorkspaceHeader";
import type { WorkspaceSnapshot } from "./accountTypes";
import { workspaceRegion } from "./core/regions";
import { useWorkspace } from "./components/useWorkspace";
import { useCoverDownload } from "./components/useCoverDownload";
import { useSourceSync } from "./components/SourceSyncControls";
import { SyncNotice } from "./components/SyncNotice";
import { WorkspaceNavigation, workspacePanelId, useWorkspacePanels } from "./components/WorkspaceNavigation";
import { readSyncHistory, type SyncHistory } from "./core/syncHistory";
import { SYNC_SOURCES } from "./syncTypes";
import { WorkspaceSettings, backupSummaryRows } from "./components/WorkspaceSettings";
import { OverPowerSection } from "./components/OverPowerSection";
import { B30_IMAGE_LABELS, B30Section, type B30ImageMode } from "./components/B30Section";
import { DeleteScoreDialog } from "./components/DeleteScoreDialog";
import { RecordsSection } from "./components/RecordsSection";
import { ConstantTableSection } from "./components/ConstantTableSection";
import { TitleSection } from "./components/TitleSection";
import { SongDetailsDialog } from "./components/SongDetailsDialog";
import { getSongCharts } from "./core/songDetails";
import { CoverRevisionContext } from "./components/coverRevision";
import {
  SCORE_SOURCE_LABELS,
  type ExternalScoreSource,
  type SourceImportReport,
} from "./core/sources";

type NoticeKind = "success" | "warning" | "error";

const RatesSection = lazy(() => import("./components/RatesSection"));

interface Notice {
  kind: NoticeKind;
  text: string;
}

function sourceReportText(report: SourceImportReport): string {
  const changed = report.importedScores + report.updatedScores;
  return `已写入 ${changed} 条（新增 ${report.importedScores}、更新 ${report.updatedScores}），跳过 ${report.skippedScores + report.unknownCharts + report.invalidEntries} 条`;
}

interface AppProps {
  initial: WorkspaceSnapshot;
  initialNotice?: string;
}

function App({ initial, initialNotice }: AppProps) {
  const isChina = workspaceRegion === "cn";
  const { destination, switchRegion, viewRef } = useRegionTransition();
  const workspace = useWorkspace(initial);
  const localState = workspace.snapshot.state;
  const { activePanel, selectPanel, direction, visited } = useWorkspacePanels(initialRegionView?.panel);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(initialNotice ? { kind: "warning", text: initialNotice } : null);
  const covers = useCoverDownload(setNotice);
  const [backupPending, setBackupPending] = useState(false);
  const dataActionsBusy = workspace.busy || backupPending;
  const [selectedSong, setSelectedSong] = useState<CatalogChart | null>(null);
  const selectedAliases = useMemo(() => selectedSong ? [...new Set([
    ...catalog.filter(chart => chart.id === selectedSong.id).flatMap(chart => chart.nickname),
    ...(localState.nicknameOverrides[selectedSong.id] ?? []),
  ].map(alias => alias.trim()).filter(Boolean))] : [], [selectedSong, localState.nicknameOverrides]);
  const [scoreEntry, setScoreEntry] = useState<{ chart: CatalogChart; score: string; mode: "manual" | "edit" } | null>(null);
  const [scoreEntryError, setScoreEntryError] = useState<string | null>(null);
  const [scoreToDelete, setScoreToDelete] = useState<SingleRating | null>(null);
  const scoreEntryDialogRef = useRef<HTMLDialogElement>(null);
  const [exportingImage, setExportingImage] = useState<B30ImageMode | null>(null);
  const [imageExport, setImageExport] = useState<{ file: DownloadResource; mode: B30ImageMode; missingCovers: number } | null>(null);
  const imageExportRef = useRef<DownloadResource | null>(null);
  const imageGeneration = useRef({ version: 0, running: false });
  const sourceSync = useSourceSync((result) => {
    if (!result.workspace) throw new Error("同步未返回已保存的工作区，请更新本地服务后重试。");
    workspace.apply(result.workspace);
  });

  const scoreActionsBusy = dataActionsBusy || sourceSync.busy;
  const backupHistory: SyncHistory = localState.syncHistory ?? {
    lastSuccessAt: Object.fromEntries(SYNC_SOURCES.map(source => [source, sourceSync.connections[source].lastSuccessAt])),
  };
  const backupBusy = scoreActionsBusy || sourceSync.loading;
  const imageExportDisabled = exportingImage !== null || sourceSync.loading || workspace.busy;

  useEffect(() => {
    if (scoreEntry && !scoreEntryDialogRef.current?.open) scoreEntryDialogRef.current?.showModal();
    if (!scoreEntry) scoreEntryDialogRef.current?.close();
  }, [scoreEntry]);

  useEffect(() => () => {
    imageGeneration.current.version++;
    imageGeneration.current.running = false;
    imageExportRef.current?.dispose();
    imageExportRef.current = null;
  }, []);

  const closeImageExport = () => {
    imageExportRef.current?.dispose();
    imageExportRef.current = null;
    setImageExport(null);
  };

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(null), 4_000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  const savedRecords = useMemo(() => Object.values(localState.scores), [localState.scores]);
  const records = useMemo(() => savedRecords.filter(record => catalogByKey.has(chartKey(record))), [savedRecords]);
  const b30 = useMemo(() => createB30Export(records, catalogByKey, CATALOG_VERSION), [records]);
  const exportB30Image = async (mode: B30ImageMode) => {
    if (imageGeneration.current.running || (mode === "op" && !isChina)) return;
    imageGeneration.current.running = true;
    const version = ++imageGeneration.current.version;
    setExportingImage(mode);
    const imageLabel = B30_IMAGE_LABELS[mode];
    setNotice({ kind: "success", text: `正在加载曲绘并生成 ${imageLabel} 图片` });
    try {
      const data = {
        b30: () => ({ ...b30, exportedAt: new Date().toISOString() }),
        candidates: () => createB30CandidatesExport(records, catalogByKey, CATALOG_VERSION),
        aj: () => createAjB30Export(records, catalogByKey, CATALOG_VERSION),
        op: () => createOpB30Export(localState.scores, catalog, CATALOG_VERSION),
        b50: () => createB50Export(records, catalogByKey, CATALOG_VERSION),
      }[mode]();
      if (mode === "op" && data.summary.filled === 0) {
        setNotice({ kind: "warning", text: "暂无可计算 OP 的成绩。" });
        return;
      }
      if (mode === "aj" && data.summary.filled === 0) {
        setNotice({ kind: "warning", text: "暂无定数 13.0+ 的 AJ 或 AJC 成绩。" });
        return;
      }
      const result = await generateB30Png(data, {
        coverRevision: covers.revision,
        nickname: workspace.snapshot.exportNickname || sourceSync.connections.lxns.identity?.label,
      });
      if (version !== imageGeneration.current.version) return;
      const file = createDownloadResource(result.blob, result.filename);
      imageExportRef.current?.dispose();
      imageExportRef.current = file;
      setImageExport({ file, mode, missingCovers: result.missingCovers });
      setNotice({
        kind: result.missingCovers > 0 ? "warning" : "success",
        text: result.missingCovers > 0
          ? `${imageLabel} 图片已生成，${result.missingCovers} 张曲绘使用占位图`
          : `${imageLabel} 图片已生成，可在预览中保存`,
      });
    } catch (error) {
      if (version !== imageGeneration.current.version) return;
      setNotice({
        kind: "error",
        text: error instanceof Error ? error.message : `${imageLabel} 图片导出失败`,
      });
    } finally {
      if (version === imageGeneration.current.version) {
        imageGeneration.current.running = false;
        setExportingImage(null);
      }
    }
  };

  const saveExportNickname = async (nickname: string) => {
    if (dataActionsBusy || nickname === workspace.snapshot.exportNickname) return;
    if (Array.from(nickname).length > 32 || /[\u0000-\u001f\u007f]/u.test(nickname)) {
      setNotice({ kind: "error", text: "导出昵称最多 32 个字符，且不能包含换行或控制字符。" });
      return;
    }
    try {
      const result = await workspace.action({ type: "export-nickname", nickname });
      setNotice({ kind: "success", text: nickname ? result.notice ?? "导出昵称已保存。" : "已恢复默认导出昵称。" });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "导出昵称保存失败。" });
    }
  };

  const handleSourceImport = async (source: ExternalScoreSource, file: File) => {
    if (file.size > 10 * 1024 * 1024) {
      setNotice({ kind: "error", text: "导入文件不能超过 10 MB" });
      return;
    }
    try {
      const raw = await file.text();
      const result = await workspace.action({ type: "import", source, raw, filename: file.name, region: workspaceRegion });
      setNotice({ kind: result.report && result.report.invalidEntries + result.report.unknownCharts > 0 ? "warning" : "success",
        text: result.report ? `${SCORE_SOURCE_LABELS[source]}导入完成：${sourceReportText(result.report)}` : result.notice ?? "导入完成" });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "来源数据导入失败" });
    }
  };

  const importMateBackup = async (file: File) => {
    if (backupBusy) return;
    if (file.size > 10 * 1024 * 1024) {
      setNotice({ kind: "error", text: "备份不能超过 10 MB。" });
      return;
    }
    setBackupPending(true);
    try {
      const raw = await file.text();
      let history: SyncHistory | undefined;
      try {
        history = readSyncHistory(JSON.parse(raw)?.syncHistory);
      } catch {
        throw new Error("备份文件不是有效的 JSON");
      }
      const preview = history
        ? backupSummaryRows(history).map(([name, value]) => name + "  " + value).join("\n")
        : "此备份未记录同步信息";
      if (!window.confirm(preview + "\n\n用此备份替换日服成绩、个人别名和同步记录？")) return;
      const result = await workspace.action({ type: "backup", raw, mode: "replace", region: workspaceRegion });
      setNotice({ kind: "success", text: result.notice ?? "备份导入完成。" });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "备份导入失败。" });
    } finally {
      setBackupPending(false);
    }
  };

  const exportMateBackup = async (format: "machun1" | "munet") => {
    if (isChina || backupBusy) return;
    setBackupPending(true);
    try {
      const result = format === "munet"
        ? await downloadMunetSongData(savedRecords)
        : await downloadFullBackup(createFullBackup({ ...localState, syncHistory: backupHistory }, CATALOG_VERSION, workspaceRegion));
      const label = format === "munet" ? `MuNET 歌曲数据（${savedRecords.length} 条）` : "备份";
      if (result === "completed") setNotice({ kind: "success", text: label + "已导出。" });
      if (result === "started") setNotice({ kind: "success", text: label + "下载已开始。" });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "备份导出失败。" });
    } finally {
      setBackupPending(false);
    }
  };

  const clearMateData = async () => {
    if (backupBusy || !window.confirm("清空日服的全部成绩、个人别名和同步记录？此操作无法撤销。")) return;
    try {
      const result = await workspace.action({ type: "clear" });
      setNotice({ kind: "success", text: result.notice ?? "日服数据已清空。" });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "清除数据失败。" });
    }
  };

  const deleteScore = async (record: SingleRating) => {
    const result = await workspace.action({ type: "delete", key: chartKey(record) });
    setNotice({ kind: "success", text: result.notice ?? "成绩已删除" });
  };

  return (<CoverRevisionContext.Provider value={covers.revision}>
    <div className="app-shell" inert={!!destination}>
      <div className={activePanel === "b30" ? "workspace-b30-view" : undefined}>
        <WorkspaceHeader disabled={scoreActionsBusy} destination={destination} onSelect={switchRegion}>
          <WorkspaceNavigation activePanel={activePanel} onSelect={selectPanel} />
          <div className="site-header-settings">
            <WorkspaceSettings region={workspaceRegion} covers={covers} sourceSync={sourceSync}
              open={settingsOpen} onOpenChange={setSettingsOpen}
              exportNickname={{ value: workspace.snapshot.exportNickname, busy: dataActionsBusy, save: saveExportNickname }}
              onImportSource={(source, file) => { void handleSourceImport(source, file); }}
              dataActions={isChina ? undefined : {
                busy: backupBusy,
                scoreCount: savedRecords.length,
                history: backupHistory,
                pending: dataActionsBusy,
                importBackup: file => { void importMateBackup(file); },
                exportBackup: format => { void exportMateBackup(format); },
                clear: () => { void clearMateData(); },
              }}
              feedback={settingsOpen && notice && <p className={`settings-feedback ${notice.kind}`} role="status">{notice.text}</p>} />
          </div>
        </WorkspaceHeader>

        {workspace.error && (
          <div className="status-banner error" role="alert">
            <div>
              <strong>数据库请求失败</strong>
              <span>{workspace.error} 当前页面数据保留。</span>
            </div>
            <button type="button" onClick={() => { void workspace.reload(); }}>重新读取</button>
          </div>
        )}

        {!settingsOpen && notice && <div className={`toast ${notice.kind}`} role="status">{notice.text}</div>}
        {sourceSync.outcome && <SyncNotice key={sourceSync.outcome.source} outcome={sourceSync.outcome} onDismiss={sourceSync.dismissOutcome} />}

        <main className="workspace-main" data-direction={direction}>
          <B30Section id={workspacePanelId("b30")} active={activePanel === "b30"} data={b30} includeOp={isChina}
            exporting={exportingImage} exportDisabled={imageExportDisabled}
            onExport={mode => { void exportB30Image(mode); }}
            onOpenSong={slot => { setSelectedSong(catalogByKey.get(chartKey(slot)) ?? null); }} />

          <div id={workspacePanelId("records")} hidden={activePanel !== "records"}>
            <RecordsSection
              active={activePanel === "records"}
              initialView={initialRegionView?.panel === "records" ? initialRegionView : undefined}
              viewRef={activePanel === "records" ? viewRef : undefined}
              region={workspaceRegion}
              scores={localState.scores}
              nicknameOverrides={localState.nicknameOverrides}
              disabled={scoreActionsBusy}
              scoreActions={isChina ? undefined : {
                edit: (chart, record) => {
                  setScoreEntryError(null);
                  setScoreEntry({ chart, score: record ? String(record.score) : "", mode: record ? "edit" : "manual" });
                },
                remove: setScoreToDelete,
              }}
              onOpenSong={setSelectedSong}
            />
          </div>
          <div id={workspacePanelId("constants")} hidden={activePanel !== "constants"}>
            <ConstantTableSection scores={localState.scores} onOpenSong={setSelectedSong} active={activePanel === "constants"}
              initialView={initialRegionView?.panel === "constants" ? initialRegionView : undefined}
              viewRef={activePanel === "constants" ? viewRef : undefined} />
          </div>
          <div id={workspacePanelId("titles")} hidden={activePanel !== "titles"}>
            <TitleSection region={workspaceRegion} scores={localState.scores} onOpenSong={setSelectedSong}
              initialView={initialRegionView?.panel === "titles" ? initialRegionView : undefined}
              viewRef={activePanel === "titles" ? viewRef : undefined} />
          </div>
          <div id={workspacePanelId("overpower")} hidden={activePanel !== "overpower"}>
            {visited.includes("overpower") && <OverPowerSection active={activePanel === "overpower"}
              initialView={initialRegionView?.panel === "overpower" ? initialRegionView : undefined}
              viewRef={activePanel === "overpower" ? viewRef : undefined}
              scores={localState.scores} nicknameOverrides={localState.nicknameOverrides} />}
          </div>
          <div id={workspacePanelId("rates")} hidden={activePanel !== "rates"}>
            {visited.includes("rates") && <Suspense fallback={<p role="status">正在读取达成率…</p>}>
              <RatesSection active={activePanel === "rates"} scores={localState.scores} onOpenSong={setSelectedSong}
                initialView={initialRegionView?.panel === "rates" ? initialRegionView : undefined}
                viewRef={activePanel === "rates" ? viewRef : undefined} />
            </Suspense>}
          </div>
        </main>
        <footer>
          <span>UNOFFICIAL FAN TOOL</span>
          <p>{isChina ? "曲库和定数来自落雪，曲绘来自 OTOGE DB。" : "曲库数据来自 CHUNITHM 官方与 OTOGE DB。"}</p>
        </footer>
      </div>

      {selectedSong && <SongDetailsDialog
        region={workspaceRegion}
        chart={selectedSong}
        charts={getSongCharts(selectedSong.id)}
        scores={localState.scores}
        aliases={selectedAliases}
        personalAliases={localState.nicknameOverrides[selectedSong.id] ?? []}
        onSaveAliases={async (aliases) => { await workspace.action({ type: "aliases", id: selectedSong.id, aliases }); }}
        onClose={() => setSelectedSong(null)}
      />}

      {activePanel === "b30" && imageExport && <ImageExportDialog
        file={imageExport.file}
        label={B30_IMAGE_LABELS[imageExport.mode]}
        previewAlt={imageExport.mode === "op" ? "OP B30 分表，包含单曲 OP、理论值、分数、评级和达成标记" : undefined}
        missingCovers={imageExport.missingCovers}
        onClose={closeImageExport}
      />}

      <dialog ref={scoreEntryDialogRef} className="modal score-entry-dialog" aria-labelledby="score-entry-title" onCancel={() => setScoreEntry(null)}>
        {scoreEntry && <form onSubmit={async (event) => {
          event.preventDefault();
          if (scoreActionsBusy) return;
          try {
            const result = await workspace.action({ type: scoreEntry.mode, key: chartKey(scoreEntry.chart), score: scoreEntry.score });
            setScoreEntry(null);
            setNotice({ kind: "success", text: result.notice ?? "分数已保存，来源标记为神秘游客" });
          } catch (error) {
            setScoreEntryError(error instanceof Error ? error.message : "分数保存失败");
          }
        }}>
          <h2 id="score-entry-title">{scoreEntry.mode === "edit" ? "修改分数" : "录入分数"}</h2>
          <p>{scoreEntry.chart.title} · {scoreEntry.chart.difficulty}</p>
          <label className="field-group">
            <span>分数</span>
            <input autoFocus inputMode="numeric" value={scoreEntry.score}
              aria-invalid={Boolean(scoreEntryError)} aria-describedby={scoreEntryError ? "score-entry-error" : undefined}
              onChange={(event) => { setScoreEntry({ ...scoreEntry, score: event.target.value }); setScoreEntryError(null); }} />
          </label>
          {scoreEntryError && <p id="score-entry-error" role="alert">{scoreEntryError}</p>}
          <div className="modal-actions">
            <button type="button" onClick={() => setScoreEntry(null)}>取消</button>
            <button type="submit" className="confirm" disabled={scoreActionsBusy}>保存分数</button>
          </div>
        </form>}
      </dialog>

      {scoreToDelete && <DeleteScoreDialog record={scoreToDelete} disabled={scoreActionsBusy}
        onDelete={deleteScore} onClose={() => setScoreToDelete(null)} />}

    </div>
    {destination && <RegionTransition region={destination} phase="exit" />}
  </CoverRevisionContext.Provider>
  );
}

export default App;
