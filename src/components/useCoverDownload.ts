import { useCallback, useEffect, useRef, useState } from 'react';
import type { CoverDownloadStatus } from '../coverTypes';
import { workspaceClient } from '../core/workspaceClient';

const POLL_INTERVAL = 1000;

export function useCoverDownload(notify: (notice: { kind: 'success' | 'warning' | 'error'; text: string }) => void, enabled = true) {
  const [status, setStatus] = useState<CoverDownloadStatus>();
  const [starting, setStarting] = useState(false);
  const [revision, setRevision] = useState(0);
  const statusRequest = useRef<AbortController | null>(null);
  const startRequest = useRef<AbortController | null>(null);
  const cachedBeforeDownload = useRef(0);
  const downloading = status?.state === 'downloading';

  const update = useCallback((next: CoverDownloadStatus) => {
    setStatus(next);
    if (next.state !== 'complete') return;
    if (next.cached > cachedBeforeDownload.current) setRevision(current => current + 1);
    const progress = `${next.cached}/${next.total}`;
    notify(next.failed
      ? { kind: 'warning', text: `已保存 ${progress} 张封面，${next.failed} 张下载失败，可重试。` }
      : { kind: 'success', text: `封面下载完成，已保存 ${progress} 张。` });
  }, [notify]);

  const refresh = useCallback(() => {
    if (!enabled || startRequest.current) return;
    statusRequest.current?.abort();
    const controller = new AbortController();
    statusRequest.current = controller;
    void workspaceClient.coverStatus(controller.signal).then(next => {
      if (controller.signal.aborted) return;
      cachedBeforeDownload.current = next.cached;
      setStatus(next);
    }).catch(() => { /* The button remains available to retry the request. */ });
  }, [enabled]);

  useEffect(() => {
    refresh();
    return () => {
      statusRequest.current?.abort();
      startRequest.current?.abort();
    };
  }, [refresh]);

  useEffect(() => {
    if (!enabled || !downloading) return;
    const controller = new AbortController();
    let timer: number;
    let reportedPollError = false;

    async function poll() {
      try {
        const next = await workspaceClient.coverStatus(controller.signal);
        if (controller.signal.aborted) return;
        reportedPollError = false;
        update(next);
        if (next.state !== 'downloading') return;
      } catch {
        if (controller.signal.aborted) return;
        if (!reportedPollError) notify({ kind: 'warning', text: '暂时无法读取封面下载进度，正在重试。' });
        reportedPollError = true;
      }
      timer = window.setTimeout(poll, POLL_INTERVAL);
    }

    timer = window.setTimeout(poll, POLL_INTERVAL);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [downloading, enabled, notify, update]);

  async function start() {
    if (!enabled || startRequest.current || downloading) return;
    statusRequest.current?.abort();
    const controller = new AbortController();
    startRequest.current = controller;
    cachedBeforeDownload.current = status?.cached ?? 0;
    setStarting(true);
    try {
      const next = await workspaceClient.downloadCovers(controller.signal);
      if (!controller.signal.aborted) update(next);
    }
    catch (error) {
      if (!controller.signal.aborted) notify({ kind: 'error', text: error instanceof Error ? error.message : '封面下载启动失败。' });
    } finally {
      startRequest.current = null;
      if (!controller.signal.aborted) setStarting(false);
    }
  }

  // A fresh process can report idle even when the complete catalog is already cached.
  const complete = !starting && !downloading && !!status && status.total > 0
    && status.cached === status.total && status.failed === 0;
  const label = starting ? '正在开始下载'
    : downloading && status.retryAt && status.retryAt > Date.now() ? `已暂停 · ${Math.ceil((status.retryAt - Date.now()) / 1000)} 秒`
    : downloading ? `下载中 ${status.cached}/${status.total}`
    : status?.failed ? '继续下载封面' : '下载封面';
  return { label, complete, disabled: starting || downloading, revision, start, refresh: downloading ? undefined : refresh };
}
