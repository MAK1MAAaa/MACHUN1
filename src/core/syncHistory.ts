import { SYNC_SOURCES } from "../syncTypes";
import { DIFFICULTIES } from "../types";
import { formatScore } from "./rating";
import type { ExternalScoreSource } from "./sources";

export interface OtogameCheckpoint {
  accountKey: string;
  playDate: number;
  title: string;
  musicId?: string;
  difficulty: number;
  score: number;
  track?: number;
}

export interface SyncHistory {
  lastSuccessAt: Partial<Record<ExternalScoreSource, string | null>>;
  otogame?: OtogameCheckpoint;
}

export function otogamePlaySummary(play?: OtogameCheckpoint) {
  if (!play) return;
  return {
    title: play.title.replace(/\s+/g, " ").trim(),
    difficulty: DIFFICULTIES[play.difficulty] ?? "WE",
    score: formatScore(play.score),
  };
}

export function emptySyncHistory(): SyncHistory {
  return { lastSuccessAt: Object.fromEntries(SYNC_SOURCES.map(source => [source, null])) };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function readOtogameCheckpoint(value: unknown): OtogameCheckpoint | undefined {
  if (!isObject(value)) return;
  const { accountKey, playDate, title, musicId, difficulty, score, track } = value;
  if (typeof accountKey !== "string" || !/^[a-f0-9]{64}$/.test(accountKey)
    || !isCount(playDate) || typeof title !== "string" || !title.trim() || title.length > 512
    || (musicId !== undefined && (typeof musicId !== "string" || !musicId.trim() || musicId.length > 256))
    || !isCount(difficulty) || difficulty > 5 || !isCount(score) || score > 1_010_000
    || (track !== undefined && !isCount(track))) return;
  return { accountKey, playDate, title, difficulty, score,
    ...(musicId !== undefined ? { musicId } : {}), ...(track !== undefined ? { track } : {}) };
}

// Only copy backup fields we understand. Bindings and portal credentials stay on the device.
export function readSyncHistory(value: unknown): SyncHistory | undefined {
  if (!isObject(value) || !isObject(value.lastSuccessAt)) return;
  const lastSuccessAt: SyncHistory["lastSuccessAt"] = {};
  for (const source of SYNC_SOURCES) {
    const date = value.lastSuccessAt[source];
    lastSuccessAt[source] = typeof date === "string" && /^\d{4}-\d\d-\d\dT/.test(date) && Number.isFinite(Date.parse(date))
      ? new Date(date).toISOString() : null;
  }
  const otogame = lastSuccessAt.otogame && readOtogameCheckpoint(value.otogame);
  return { lastSuccessAt, ...(otogame ? { otogame } : {}) };
}

export function mergeSyncHistory(current: SyncHistory | undefined, incoming: SyncHistory): SyncHistory {
  if (!current) return incoming;
  const lastSuccessAt = { ...current.lastSuccessAt };
  for (const source of SYNC_SOURCES) {
    const date = incoming.lastSuccessAt[source];
    if (date && date > (lastSuccessAt[source] ?? "")) lastSuccessAt[source] = date;
  }
  const previous = current.otogame;
  const next = incoming.otogame;
  const otogame = !previous || (next && (next.accountKey === previous.accountKey
    ? next.playDate > previous.playDate
    : (incoming.lastSuccessAt.otogame ?? "") > (current.lastSuccessAt.otogame ?? ""))) ? next : previous;
  return { lastSuccessAt, ...(otogame ? { otogame } : {}) };
}
