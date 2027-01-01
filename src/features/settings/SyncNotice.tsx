import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import type { RegionReports } from "../../types/workspace";
import { SCORE_SOURCE_LABELS } from "../../shared/ui/scoreSourceLabels";
import type { SourceImportReport } from "../../types/sources";
import { CloseButton } from "../../shared/ui/CloseButton";
import type { SyncOutcome } from "./SourceSyncControls";
import "./SyncNotice.css";

// A modal dialog makes the rest of the page inert, including fixed-position controls.
function noticeHost() {
  return Array.from(document.querySelectorAll("dialog[open]")).pop() ?? document.body;
}

function watchDialogs(update: () => void) {
  const observer = new MutationObserver(update);
  observer.observe(document.body, { subtree: true, attributeFilter: ["open"], childList: true });
  return () => observer.disconnect();
}

export function regionReportSummary(reports?: RegionReports) {
  if (!reports?.cn || !reports.jp) return;
  const { cn, jp } = reports;
  const line = (report: SourceImportReport) => {
    if (!report.parsedScores) return "未读取到成绩";
    const changes = report.importedScores || report.updatedScores
      ? `新增 ${report.importedScores} 条 · 更新 ${report.updatedScores} 条`
      : "成绩无变化";
    return [changes, report.unknownCharts && `未匹配 ${report.unknownCharts} 条`,
      report.invalidEntries && `无效 ${report.invalidEntries} 条`].filter(Boolean).join(" · ");
  };
  const warning = [cn, jp].some(report => !report.parsedScores || report.invalidEntries || report.unknownCharts);
  return { kind: warning ? "warning" as const : "success" as const, detail: `国服 ${line(cn)}\n日服 ${line(jp)}` };
}

function syncMessage(outcome: SyncOutcome) {
  if ("error" in outcome) return { kind: "error", detail: outcome.error };
  const summary = regionReportSummary(outcome.regionReports);
  if (summary) return summary;
  const { parsedScores, importedScores, updatedScores, unknownCharts, invalidEntries } = outcome.report;
  const issues: string[] = [];
  if (unknownCharts) issues.push(`未匹配 ${unknownCharts} 条`);
  if (invalidEntries) issues.push(`无效 ${invalidEntries} 条`);
  if (issues.length === 0 && parsedScores === 0) return { kind: "warning", detail: "未读取到成绩" };
  const detail = importedScores + updatedScores > 0
    ? `新增 ${importedScores} 条 · 更新 ${updatedScores} 条`
    : "成绩无变化";
  return { kind: issues.length ? "warning" : "success", detail, issues: issues.join(" · ") };
}

export function SyncNotice({ outcome, onDismiss }: { outcome: SyncOutcome; onDismiss: () => void }) {
  const host = useSyncExternalStore(watchDialogs, noticeHost);
  const { kind, detail, issues } = syncMessage(outcome);
  const failed = kind === "error";
  const start = useRef<{ id: number; x: number; y: number; time: number } | null>(null);
  const [swipe, setSwipe] = useState<{ x: number; leaving: boolean } | null>(null);
  const leaving = swipe?.leaving ?? false;

  useEffect(() => {
    const timer = window.setTimeout(onDismiss, leaving ? 140 : kind === "success" ? 2_000 : 3_000);
    return () => window.clearTimeout(timer);
  }, [outcome, kind, leaving, onDismiss]);

  function startSwipe(event: PointerEvent<HTMLDivElement>) {
    if (leaving || !event.isPrimary || event.button !== 0 || (event.target as Element).closest("button")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    start.current = { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp };
  }

  function moveSwipe(event: PointerEvent<HTMLDivElement>) {
    const origin = start.current;
    if (origin?.id !== event.pointerId) return;
    const x = event.clientX - origin.x;
    if (Math.abs(x) > Math.abs(event.clientY - origin.y)) setSwipe({ x, leaving: false });
  }

  function endSwipe(event: PointerEvent<HTMLDivElement>) {
    const origin = start.current;
    if (origin?.id !== event.pointerId) return;
    start.current = null;
    const x = event.clientX - origin.x;
    const distance = Math.abs(x);
    const flick = distance >= 24 && event.timeStamp - origin.time <= 180;
    if (event.type === "pointerup" && distance > Math.abs(event.clientY - origin.y) && (flick || distance >= 64)) {
      setSwipe({ x: x + Math.sign(x) * 96, leaving: true });
    } else {
      setSwipe(null);
    }
  }

  return createPortal(
    <div className={`sync-notice ${kind}`} data-dragging={swipe && !leaving ? "" : undefined}
      style={swipe ? { transform: `translateX(${swipe.x}px)`, opacity: leaving ? 0 : 1 - Math.min(Math.abs(swipe.x) / 320, 0.6) } : undefined}
      onPointerDown={startSwipe} onPointerMove={moveSwipe} onPointerUp={endSwipe}
      onPointerCancel={endSwipe} onLostPointerCapture={endSwipe}>
      <svg className="sync-notice-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {kind === "success" ? <path d="m5 12 4.5 4.5L19 7" />
          : failed ? <path d="m7 7 10 10M17 7 7 17" /> : <path d="M12 5v9m0 4v.5" />}
      </svg>
      <div className="sync-notice-message" role={failed ? "alert" : "status"} aria-atomic="true">
        <strong>{outcome.source === "lxns" ? "落雪" : SCORE_SOURCE_LABELS[outcome.source]} {failed ? "同步失败" : "同步完成"}</strong>
        <span>{detail}</span>
        {issues && <span className="sync-notice-issues">{issues}</span>}
      </div>
      <CloseButton label="关闭同步提示" onClick={onDismiss} />
    </div>,
    host,
  );
}
