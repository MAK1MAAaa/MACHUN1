import { randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { BrowserSource, SourceIdentity } from "../../src/types/sync";
import { SyncError } from "../../src/core/sync/provider";
import { withLocalDatabase } from "../db/sqlite";

export interface JpSavedSource {
  binding: { identity: SourceIdentity; profile: string } | null;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
}

const PROFILE_PATTERN = /^(munet|rin|otogame)-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function validateSavedSource(source: BrowserSource, value: unknown): JpSavedSource {
  if (!value || typeof value !== "object") throw new Error("invalid binding");
  const { binding, lastAttemptAt, lastSuccessAt } = value as JpSavedSource;
  for (const date of [lastAttemptAt, lastSuccessAt]) {
    if (date !== null && (typeof date !== "string" || !Number.isFinite(Date.parse(date)))) throw new Error("invalid date");
  }
  if (binding === null) return { binding, lastAttemptAt, lastSuccessAt };
  if (!binding || typeof binding.profile !== "string" || !PROFILE_PATTERN.test(binding.profile)
    || !binding.profile.startsWith(`${source}-`)) throw new Error("invalid profile");
  const identity = binding.identity;
  if (!identity || typeof identity.id !== "string" || typeof identity.label !== "string"
    || (identity.cardId !== undefined && typeof identity.cardId !== "string")) throw new Error("invalid identity");
  return {
    binding: {
      profile: binding.profile,
      identity: { id: identity.id, label: identity.label, ...(identity.cardId !== undefined ? { cardId: identity.cardId } : {}) },
    },
    lastAttemptAt,
    lastSuccessAt,
  };
}

export class JpSourceStore {
  private readonly profiles: string;

  constructor(private readonly db: DatabaseSync, dataDirectory: string) {
    this.profiles = join(dataDirectory, "profiles");
  }

  async initialize(): Promise<void> {
    await mkdir(this.profiles, { mode: 0o700, recursive: true });
    if (!(await lstat(this.profiles)).isDirectory()) {
      throw new SyncError("STORAGE_ERROR", "日服浏览器会话目录无效。", 500);
    }
    await chmod(this.profiles, 0o700);
  }

  load(source: BrowserSource): JpSavedSource {
    const row = withLocalDatabase(() => this.db.prepare("SELECT state FROM source_states WHERE source = ?").get(source));
    if (!row) return { binding: null, lastAttemptAt: null, lastSuccessAt: null };
    try {
      return validateSavedSource(source, JSON.parse(row.state as string));
    } catch {
      throw new SyncError("STORAGE_ERROR", "日服绑定信息无法读取，请检查本地数据。", 500);
    }
  }

  save(source: BrowserSource, state: JpSavedSource): JpSavedSource {
    const validated = validateSavedSource(source, state);
    withLocalDatabase(() => this.db.prepare(`
      INSERT INTO source_states (source, state) VALUES (?, ?)
      ON CONFLICT(source) DO UPDATE SET state = excluded.state
    `).run(source, JSON.stringify(validated)));
    return validated;
  }

  profilePath(profile: string): string {
    if (!PROFILE_PATTERN.test(profile)) throw new SyncError("STORAGE_ERROR", "日服浏览器会话目录无效。", 500);
    return join(this.profiles, profile);
  }

  async createProfile(source: BrowserSource): Promise<string> {
    const profile = `${source}-${randomUUID()}`;
    await mkdir(this.profilePath(profile), { mode: 0o700 });
    return profile;
  }

  async hasProfile(profile: string): Promise<boolean> {
    try {
      return (await lstat(this.profilePath(profile))).isDirectory();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  }

  async removeProfile(profile: string): Promise<void> {
    await rm(this.profilePath(profile), { recursive: true, force: true });
  }
}
