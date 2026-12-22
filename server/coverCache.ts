import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, open, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { CoverDownloadStatus } from "../src/coverTypes";
import { catalogCoverFilename } from "../src/core/catalogCoverFilename";
import type { CatalogChart } from "../src/types";
import { SyncError } from "./provider";

const MAX_COVER_BYTES = 5 * 1024 * 1024;
const COVER_WORKERS = 2;
const REQUEST_SPACING_MS = 350;
const FAILURE_THRESHOLD = 5;
const COOLDOWN_MS = 60_000;
const DOWNLOAD_TIMEOUT_MS = 15_000;

function retryDeadline(value: string | null): number {
  const now = Date.now();
  const header = value?.trim() ?? "";
  const at = /^\d+$/.test(header) ? now + Number(header) * 1000 : Date.parse(header);
  return Number.isFinite(at) && at > now ? at : now + COOLDOWN_MS;
}

class CoverRateLimit extends Error {
  constructor(readonly until: number) { super("Cover host rate limited"); }
}

class MissingCover extends Error {}

interface CoverSource {
  url: string;
  filenames: string[];
}

function isCover(bytes: Buffer): boolean {
  if (bytes.length > MAX_COVER_BYTES) return false;
  return bytes.length >= 5 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    && bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
}

async function downloadCover(fetcher: typeof fetch, url: string, signal: AbortSignal): Promise<Buffer> {
  const response = await fetcher(url, {
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]),
  });
  if (response.status === 429) {
    void response.body?.cancel().catch(() => undefined);
    throw new CoverRateLimit(retryDeadline(response.headers.get("Retry-After")));
  }
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > MAX_COVER_BYTES) {
    await response.body?.cancel();
    if (response.status === 404 || response.status === 410) throw new MissingCover("Cover not found");
    throw new Error("Invalid cover response");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_COVER_BYTES) throw new Error("Cover exceeds the download limit");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  const data = Buffer.concat(chunks, size);
  if (!isCover(data)) throw new Error("Invalid cover image");
  return data;
}

export class CoverCache {
  private readonly sources = new Map<string, CoverSource>();
  private readonly filenames = new Set<string>();
  // Directory scans discover files. Only verified JPEGs have a change timestamp.
  private readonly cached = new Map<string, bigint | undefined>();
  private readonly failures = new Set<string>();
  private readonly inFlight = new Map<string, Promise<Buffer>>();
  private readonly missingUntil = new Map<string, number>();
  private state: CoverDownloadStatus["state"] = "idle";
  private initialScan?: Promise<void>;
  private job?: Promise<void>;
  private readonly shutdown = new AbortController();
  // Both regions and all three entry points share the same jacket host.
  private retryAt = 0;
  private nextRequestAt = 0;
  private consecutiveFailures = 0;
  private active = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(private readonly directory: string, charts: readonly Pick<CatalogChart, "id" | "coverUrl">[], private readonly fetcher = fetch) {
    for (const { id, coverUrl } of charts) {
      const sourceName = catalogCoverFilename(coverUrl);
      if (!sourceName || !/^[0-9]+$/.test(id)) continue;
      const filename = `${id}.jpg`;
      if (this.filenames.has(filename)) continue;
      this.filenames.add(filename);
      const source = this.sources.get(sourceName);
      if (source) source.filenames.push(filename);
      else this.sources.set(sourceName, { url: coverUrl, filenames: [filename] });
    }
  }

  private async scan(): Promise<void> {
    const directory = await lstat(this.directory).catch(() => undefined);
    if (!directory?.isDirectory()) return;
    const files = await readdir(this.directory, { withFileTypes: true }).catch(() => []);
    const regularFiles = new Set(files.filter(file => file.isFile()).map(file => file.name));
    for (const filename of this.filenames) {
      if (regularFiles.has(filename)) this.cached.set(filename, undefined);
    }
    await this.forEachSource(async (sourceName, source) => {
      if (!regularFiles.has(sourceName)) return;
      const legacy = await this.readLegacy(sourceName);
      if (!legacy) return;
      const legacyPath = join(this.directory, sourceName);
      let canRemoveLegacy = true;
      for (const filename of source.filenames) {
        let data = await this.read(filename);
        if (!data) {
          // An atomic link keeps a concurrently created ID file intact.
          await link(legacyPath, join(this.directory, filename)).catch(() => undefined);
          data = await this.read(filename);
        }
        if (!data?.equals(legacy)) canRemoveLegacy = false;
      }
      if (canRemoveLegacy) await rm(legacyPath, { force: true }).catch(() => undefined);
    });
  }

  private snapshot(): CoverDownloadStatus {
    return { state: this.state, total: this.filenames.size, cached: this.cached.size, failed: this.failures.size,
      ...(this.retryAt > Date.now() ? { retryAt: this.retryAt } : {}) };
  }

  async status(): Promise<CoverDownloadStatus> {
    await (this.initialScan ??= this.scan());
    return this.snapshot();
  }

  async cachedSources(): Promise<string[]> {
    await (this.initialScan ??= this.scan());
    const names: string[] = [];
    for (const [name, source] of this.sources) {
      if (source.filenames.some(filename => this.cached.has(filename))) names.push(name);
    }
    return names;
  }

  async start(): Promise<CoverDownloadStatus> {
    await (this.initialScan ??= this.scan());
    if (this.shutdown.signal.aborted) throw new SyncError("SHUTTING_DOWN", "服务正在关闭。", 503);
    if (this.job) return this.snapshot();
    this.state = "downloading";
    this.failures.clear();
    this.job = this.downloadAll().catch(() => {
      for (const filename of this.filenames) {
        if (!this.cached.has(filename)) this.failures.add(filename);
      }
    }).finally(() => {
      this.state = "complete";
      this.job = undefined;
    });
    return this.snapshot();
  }

  async close(): Promise<void> {
    this.shutdown.abort();
    await this.initialScan;
    await this.job;
    await Promise.allSettled(this.inFlight.values());
  }

  async lookup(sourceName: string): Promise<{ url: string; data: Buffer | null } | undefined> {
    const source = this.sources.get(sourceName);
    if (!source) return;
    const { url, filenames } = source;
    await (this.initialScan ??= this.scan());
    const directory = await lstat(this.directory).catch(() => undefined);
    if (!directory?.isDirectory()) {
      for (const filename of filenames) this.cached.delete(filename);
      return { url, data: null };
    }
    for (const filename of filenames) {
      const data = await this.read(filename);
      if (data) return { url, data };
    }
    return { url, data: await this.readLegacy(sourceName) };
  }

  private async read(filename: string): Promise<Buffer | null> {
    const wasCached = this.cached.has(filename);
    const data = await this.readCover(filename);
    if (data) {
      this.failures.delete(filename);
    } else if (wasCached) this.cached.delete(filename);
    return data;
  }

  private async readLegacy(sourceName: string): Promise<Buffer | null> {
    // A numeric upstream name may already be a different song's ID filename.
    return this.filenames.has(sourceName) ? null : this.readCover(sourceName);
  }

  private async readCover(filename: string): Promise<Buffer | null> {
    try {
      const file = await open(join(this.directory, filename), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const info = await file.stat({ bigint: true });
        if (info.isFile() && info.size <= MAX_COVER_BYTES) {
          const data = await file.readFile();
          if (isCover(data)) {
            if (this.filenames.has(filename)) this.cached.set(filename, info.ctimeNs);
            return data;
          }
        }
      } finally {
        await file.close();
      }
    } catch { /* Treat unreadable entries as a cache miss. */ }
    return null;
  }

  private async forEachSource(action: (sourceName: string, source: CoverSource) => Promise<void>): Promise<void> {
    const queue = this.sources.entries();
    const worker = async () => {
      for (const [sourceName, source] of queue) {
        if (this.shutdown.signal.aborted) return;
        await action(sourceName, source);
      }
    };
    await Promise.all(Array.from({ length: COVER_WORKERS }, worker));
  }

  async image(sourceName: string): Promise<Buffer | undefined> {
    const source = this.sources.get(sourceName);
    if (!source) return;
    const pending = this.inFlight.get(sourceName);
    if (pending) return pending;
    const task = this.load(sourceName, source).finally(() => this.inFlight.delete(sourceName));
    this.inFlight.set(sourceName, task);
    return task;
  }

  private async load(sourceName: string, source: CoverSource): Promise<Buffer> {
    const cover = await this.lookup(sourceName);
    if (cover?.data && source.filenames.length === 1 && this.cached.has(source.filenames[0])) return cover.data;

    const signal = this.shutdown.signal;
    signal.throwIfAborted();
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    if (!(await lstat(this.directory)).isDirectory()) throw new Error("Cover cache must be a directory");
    const data = cover?.data ?? await this.fetchImage(source.url);
    signal.throwIfAborted();
    for (const filename of source.filenames) {
      if (await this.read(filename)) continue;
      const temporary = join(this.directory, `.${filename}.${randomUUID()}.tmp`);
      try {
        await writeFile(temporary, data, { flag: "wx", mode: 0o600 });
        if (!(await this.read(filename))) {
          const destination = join(this.directory, filename);
          await rename(temporary, destination);
          this.cached.set(filename, (await lstat(destination, { bigint: true })).ctimeNs);
        }
        this.failures.delete(filename);
      } finally {
        await rm(temporary, { force: true });
      }
    }
    return data;
  }

  private async fetchImage(url: string): Promise<Buffer> {
    if ((this.missingUntil.get(url) ?? 0) > Date.now()) throw new MissingCover("Cover not found");
    this.missingUntil.delete(url);
    const { signal } = this.shutdown;
    // Limit cache misses only. A released slot is handed directly to the next caller.
    if (this.active < COVER_WORKERS) this.active++;
    else await new Promise<void>(resolve => this.waiting.push(resolve));
    try {
      return await this.fetchWithRetry(url, signal);
    } finally {
      const resume = this.waiting.shift();
      if (resume) resume();
      else this.active--;
    }
  }

  private async fetchWithRetry(url: string, signal: AbortSignal): Promise<Buffer> {
    for (let attempt = 0; ; attempt++) {
      for (;;) {
        signal.throwIfAborted();
        const delay = Math.max(this.nextRequestAt, this.retryAt) - Date.now();
        if (delay <= 0) break;
        await sleep(Math.min(delay, 60_000), undefined, { signal });
      }
      this.nextRequestAt = Date.now() + REQUEST_SPACING_MS;
      try {
        const data = await downloadCover(this.fetcher, url, signal);
        this.consecutiveFailures = 0;
        return data;
      } catch (error) {
        if (error instanceof MissingCover) this.missingUntil.set(url, Date.now() + COOLDOWN_MS);
        if (!signal.aborted && ++this.consecutiveFailures >= FAILURE_THRESHOLD) {
          this.retryAt = Math.max(this.retryAt, Date.now() + COOLDOWN_MS);
          this.consecutiveFailures = 0;
        }
        if (!(error instanceof CoverRateLimit)) throw error;
        this.retryAt = Math.max(this.retryAt, error.until);
        if (attempt >= 1) throw new SyncError("RATE_LIMITED", "曲绘下载已限流，请稍后重试。", 429);
      }
    }
  }

  private async unchanged(filenames: string[]): Promise<boolean> {
    for (const filename of filenames) {
      const verifiedAt = this.cached.get(filename);
      if (verifiedAt === undefined) return false;
      const info = await lstat(join(this.directory, filename), { bigint: true }).catch(() => undefined);
      if (!info?.isFile() || info.ctimeNs !== verifiedAt) return false;
    }
    return true;
  }

  private async downloadAll(): Promise<void> {
    await this.forEachSource(async (sourceName, { filenames }) => {
      try {
        if (!(await this.unchanged(filenames))) await this.image(sourceName);
      } catch {
        for (const filename of filenames) {
          if (!this.shutdown.signal.aborted && !this.cached.has(filename)) this.failures.add(filename);
        }
      }
    });
  }
}
