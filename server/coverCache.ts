import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, open, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CoverDownloadStatus } from "../src/coverTypes";
import { catalogCoverFilename } from "../src/core/coverUrls";
import type { CatalogChart } from "../src/types";
import { SyncError } from "./provider";

const MAX_COVER_BYTES = 5 * 1024 * 1024;
const COVER_WORKERS = 4;
const DOWNLOAD_TIMEOUT_MS = 15_000;
const PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");
const PNG_END = Buffer.from("0000000049454e44ae426082", "hex");

interface CoverSource {
  url: string;
  filenames: string[];
}

function isCover(bytes: Buffer, filename: string): boolean {
  if (bytes.length > MAX_COVER_BYTES) return false;
  if (filename.endsWith(".png")) {
    return bytes.length >= 57 && bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
      && bytes.subarray(-PNG_END.length).equals(PNG_END);
  }
  return bytes.length >= 5 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    && bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
}

async function downloadCover(fetcher: typeof fetch, url: string, filename: string, signal: AbortSignal): Promise<Buffer> {
  const response = await fetcher(url, {
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]),
  });
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > MAX_COVER_BYTES) {
    await response.body?.cancel();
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
  if (!isCover(data, filename)) throw new Error("Invalid cover image");
  return data;
}

export class CoverCache {
  private readonly sources = new Map<string, CoverSource>();
  private readonly filenames = new Set<string>();
  private readonly cached = new Set<string>();
  private readonly failures = new Set<string>();
  private state: CoverDownloadStatus["state"] = "idle";
  private initialScan?: Promise<void>;
  private job?: Promise<void>;
  private readonly shutdown = new AbortController();

  constructor(private readonly directory: string, charts: readonly Pick<CatalogChart, "id" | "coverUrl">[], private readonly fetcher = fetch) {
    for (const { id, coverUrl } of charts) {
      const sourceName = catalogCoverFilename(coverUrl);
      if (!sourceName || !/^[0-9]+$/.test(id)) continue;
      const filename = sourceName.endsWith(".png") ? `${id}.png` : `${id}.jpg`;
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
      if (regularFiles.has(filename)) this.cached.add(filename);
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
    return { state: this.state, total: this.filenames.size, cached: this.cached.size, failed: this.failures.size };
  }

  async status(): Promise<CoverDownloadStatus> {
    await (this.initialScan ??= this.scan());
    return this.snapshot();
  }

  async start(): Promise<CoverDownloadStatus> {
    await (this.initialScan ??= this.scan());
    if (this.shutdown.signal.aborted) throw new SyncError("SHUTTING_DOWN", "服务正在关闭。", 503);
    if (this.job) return this.snapshot();
    this.state = "downloading";
    this.failures.clear();
    this.job = this.downloadAll(this.shutdown.signal).catch(() => {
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
      this.cached.add(filename);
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
        const info = await file.stat();
        if (info.isFile() && info.size <= MAX_COVER_BYTES) {
          const data = await file.readFile();
          if (isCover(data, filename)) return data;
        }
      } finally {
        await file.close();
      }
    } catch { /* An unreadable cover can be served from its original URL. */ }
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

  private async downloadAll(signal: AbortSignal): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    if (!(await lstat(this.directory)).isDirectory()) throw new Error("Cover cache must be a directory");
    await this.forEachSource(async (sourceName, { url, filenames }) => {
      let download: Promise<Buffer> | undefined;
      for (const filename of filenames) {
        if (signal.aborted) return;
        try {
          if (await this.read(filename)) continue;
          download ??= this.readLegacy(sourceName).then(data => data ?? downloadCover(this.fetcher, url, sourceName, signal));
          const data = await download;
          signal.throwIfAborted();
          const temporary = join(this.directory, `.${filename}.${randomUUID()}.tmp`);
          try {
            await writeFile(temporary, data, { flag: "wx", mode: 0o600 });
            if (!(await this.read(filename))) await rename(temporary, join(this.directory, filename));
          } finally {
            await rm(temporary, { force: true });
          }
          this.cached.add(filename);
        } catch {
          if (!signal.aborted && !this.cached.has(filename)) this.failures.add(filename);
        }
      }
    });
  }
}
