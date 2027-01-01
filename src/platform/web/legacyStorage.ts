import { parseLocalState } from "../../core/workspace/state";
import type { LocalState } from "../../types/workspace";

export const STORAGE_KEY = "chunithm-mate-b30:v2";
export const LEGACY_STORAGE_KEY = "chunithm-mate-b30:v1";

export function loadLocalState(storage: Pick<Storage, "getItem">): LocalState {
  const current = storage.getItem(STORAGE_KEY);
  if (current) return parseLocalState(current);
  return parseLocalState(storage.getItem(LEGACY_STORAGE_KEY));
}

export function saveLocalState(storage: Pick<Storage, "setItem">, state: LocalState): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(state));
}

export function clearLocalState(storage: Pick<Storage, "removeItem">): void {
  storage.removeItem(STORAGE_KEY);
  storage.removeItem(LEGACY_STORAGE_KEY);
}
