import { useEffect, useMemo, useState } from "react";
import type { useWorkspace } from "../../app/useWorkspace";
import { createFullBackup } from "../../core/backup";
import { downloadFullBackup, downloadMunetSongData } from "../../platform/backupDownloads";
import { getRegionCatalog } from "../../core/catalog/regionCatalog";
import { SCORE_SOURCE_LABELS } from "../../shared/ui/scoreSourceLabels";
import { readSyncHistory } from "../../core/sync/history";
import type { ExternalScoreSource, SourceImportReport, SyncHistory } from "../../types/sources";
import { SYNC_SOURCE, SYNC_SOURCES } from "../../types/sync";
import type { WorkspaceNotice } from "../../types/workspace";
import { useSourceSync } from "./SourceSyncControls";
import { regionReportSummary } from "./SyncNotice";
import { backupSummaryRows } from "./WorkspaceSettings";

type Workspace = ReturnType<typeof useWorkspace>;

function sourceReportText(report: SourceImportReport): string {
  const changed = report.importedScores + report.updatedScores;
  return `已写入 ${changed} 条（新增 ${report.importedScores}、更新 ${report.updatedScores}），跳过 ${report.skippedScores + report.unknownCharts + report.invalidEntries} 条`;
}

export function useSettingsActions(
  jp: Workspace,
  cn: Workspace | undefined,
  setNotice: (notice: WorkspaceNotice) => void,
) {
  const [backupPending, setBackupPending] = useState(false);
  const dataActionsBusy = !jp.loaded || jp.busy || backupPending;
  const jpRecords = useMemo(() => Object.values(jp.snapshot.state.scores), [jp.snapshot.state.scores]);
  const sourceSync = useSourceSync((result) => {
    if (!result.workspace) throw new Error("同步未返回已保存的工作区，请更新本地服务后重试。");
    jp.apply(result.workspace);
  });

  // The settings API returns JP data. Always read CN from its own store, including after a partial write.
  const reloadCN = cn?.reload;
  useEffect(() => {
    if (sourceSync.outcome?.source === SYNC_SOURCE) void reloadCN?.();
  }, [sourceSync.outcome, reloadCN]);

  const scoreActionsBusy = !!cn?.busy || jp.busy || backupPending || sourceSync.busy;
  const backupHistory: SyncHistory = jp.snapshot.state.syncHistory ?? {
    lastSuccessAt: Object.fromEntries(SYNC_SOURCES.map(source => [source, sourceSync.connections[source].lastSuccessAt])),
  };
  const backupBusy = !jp.loaded || scoreActionsBusy || sourceSync.loading;

  const saveExportNickname = async (nickname: string) => {
    if (dataActionsBusy || nickname === jp.snapshot.exportNickname) return;
    if (Array.from(nickname).length > 32 || /[\u0000-\u001f\u007f]/u.test(nickname)) {
      setNotice({ kind: "error", text: "导出昵称最多 32 个字符，且不能包含换行或控制字符。" });
      return;
    }
    try {
      const result = await jp.action({ type: "export-nickname", nickname });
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
      const result = await jp.action({ type: "import", source, raw, filename: file.name, region: "jp" });
      const summary = regionReportSummary(result.regionReports);
      if (summary) {
        setNotice({ kind: summary.kind, text: summary.detail });
        return;
      }
      setNotice({ kind: result.report && result.report.invalidEntries + result.report.unknownCharts > 0 ? "warning" : "success",
        text: result.report ? `${SCORE_SOURCE_LABELS[source]}导入完成：${sourceReportText(result.report)}` : result.notice ?? "导入完成" });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "来源数据导入失败" });
    } finally {
      if (source === SYNC_SOURCE) await reloadCN?.();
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
      const result = await jp.action({ type: "backup", raw, mode: "replace", region: "jp" });
      setNotice({ kind: "success", text: result.notice ?? "备份导入完成。" });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "备份导入失败。" });
    } finally {
      setBackupPending(false);
    }
  };

  const exportMateBackup = async (format: "machun1" | "munet") => {
    if (backupBusy) return;
    setBackupPending(true);
    try {
      const result = format === "munet"
        ? await downloadMunetSongData(jpRecords)
        : await downloadFullBackup(createFullBackup({ ...jp.snapshot.state, syncHistory: backupHistory }, getRegionCatalog("jp").version, "jp"));
      const label = format === "munet" ? `MuNET 歌曲数据（${jpRecords.length} 条）` : "备份";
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
      const result = await jp.action({ type: "clear" });
      setNotice({ kind: "success", text: result.notice ?? "日服数据已清空。" });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "清除数据失败。" });
    }
  };

  return {
    sourceSync,
    scoreActionsBusy,
    exportNickname: { value: jp.snapshot.exportNickname, busy: dataActionsBusy, save: saveExportNickname },
    onImportSource: handleSourceImport,
    dataActions: {
      busy: backupBusy,
      scoreCount: jpRecords.length,
      history: backupHistory,
      pending: dataActionsBusy,
      importBackup: importMateBackup,
      exportBackup: exportMateBackup,
      clear: clearMateData,
    },
  };
}
