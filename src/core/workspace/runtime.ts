import type { SourceConnection } from "../../types/sync";
import type { LocalState } from "../../types/workspace";

// Only the JSON records shared with native storage can use the old WebView fallback.
export function cloneWorkspaceData<T extends LocalState | LocalState["nicknameOverrides"] | SourceConnection>(value: T): T {
  return typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value));
}

export function throwIfAborted(signal?: AbortSignal | null): void {
  if (!signal?.aborted) return;
  if (signal.throwIfAborted) signal.throwIfAborted();
  throw new DOMException("The operation was aborted.", "AbortError");
}
