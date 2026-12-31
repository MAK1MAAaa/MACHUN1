import { useCallback, useEffect, useRef, useState } from 'react';
import type { WorkspaceRegion } from '../core/regions';
import { EMPTY_STATE } from '../core/storage';
import { workspaceClient, newerWorkspace } from '../core/workspaceClient';
import type { WorkspaceAction, WorkspaceResult, WorkspaceSnapshot } from '../accountTypes';

const unloaded: WorkspaceSnapshot = { state: EMPTY_STATE, revision: -1, legacyMigrated: false, exportNickname: '' };

export function useWorkspace(initial: WorkspaceSnapshot | null, region: WorkspaceRegion) {
  const [snapshot, setSnapshot] = useState(initial ?? unloaded);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ kind: 'read' | 'write'; message: string } | null>(null);
  const current = useRef(snapshot);
  const alive = useRef(true);
  const pending = useRef(0);
  const abort = useRef(new AbortController());
  useEffect(() => {
    alive.current = true;
    if (abort.current.signal.aborted) abort.current = new AbortController();
    return () => { alive.current = false; abort.current.abort(); };
  }, []);
  const apply = useCallback((incoming: WorkspaceSnapshot) => {
    if (!alive.current) return;
    const next = newerWorkspace(current.current, incoming);
    current.current = next; setSnapshot(next); setError(null);
  }, []);
  async function action(input: WorkspaceAction): Promise<WorkspaceResult> {
    pending.current++; setBusy(true);
    try {
      const result = await workspaceClient.action(input, abort.current.signal, region);
      apply(result); return result;
    } catch (failure) {
      if (alive.current) setError({ kind: 'write', message: failure instanceof Error ? failure.message : '本次未保存。' });
      throw failure;
    } finally { pending.current--; if (alive.current) setBusy(pending.current > 0); }
  }
  const reload = useCallback(async () => {
    pending.current++; setBusy(true);
    try { apply(await workspaceClient.workspace(abort.current.signal, region)); }
    catch (failure) {
      if (alive.current) setError({ kind: 'read', message: failure instanceof Error ? failure.message : '读取失败。' });
    }
    finally { pending.current--; if (alive.current) setBusy(pending.current > 0); }
  }, [apply, region]);
  const loaded = snapshot !== unloaded && error?.kind !== 'read';
  return { snapshot, loaded, busy, error: error?.message ?? null, apply, action, reload };
}
