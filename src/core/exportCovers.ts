import { workspaceClient } from "./workspaceClient";
import { catalogCoverFilename } from "./catalogCoverFilename";
import { coverImageUrl } from "./coverUrls";

const COVER_WORKERS = 6;

function loadCover(url: string, timeoutMs: number, revision?: number): Promise<HTMLImageElement | null> {
  const localUrl = coverImageUrl(url, revision);
  if (!localUrl) return Promise.resolve(null);
  return new Promise(resolve => {
    const image = new Image();
    let settled = false;
    const finish = (loaded: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      image.onload = image.onerror = null;
      if (!loaded) image.src = "";
      resolve(loaded);
    };
    const timeout = window.setTimeout(() => finish(null), timeoutMs);
    image.crossOrigin = "anonymous";
    image.decoding = "async";
    image.onload = () => {
      if (!image.naturalWidth || !image.naturalHeight) { finish(null); return; }
      if (typeof image.decode === "function") image.decode().then(() => finish(image), () => finish(null));
      else finish(image);
    };
    image.onerror = () => finish(null);
    image.src = localUrl;
  });
}

async function prioritizeCachedCovers(urls: string[]): Promise<void> {
  if (urls.length <= COVER_WORKERS) return;
  const controller = new AbortController();
  let timeout: number | undefined;
  try {
    // Native bridge calls may outlive an aborted fetch.
    const names = await Promise.race([
      workspaceClient.cachedCovers(controller.signal),
      new Promise<null>(resolve => { timeout = window.setTimeout(() => resolve(null), 1000); }),
    ]);
    if (!names?.length) return;
    const cached = new Set(names);
    const hits = new Set(urls.filter(url => cached.has(catalogCoverFilename(url) ?? "")));
    urls.sort((a, b) => Number(hits.has(b)) - Number(hits.has(a)));
  } catch {
    // Older services may not expose a cache index. Keep the original queue order.
  } finally {
    window.clearTimeout(timeout);
    controller.abort();
  }
}

export async function loadExportCovers(
  coverUrls: readonly string[],
  { revision, timeoutMs = 15_000, deadlineMs }: { revision?: number; timeoutMs?: number; deadlineMs?: number },
): Promise<Map<string, HTMLImageElement | null>> {
  const urls = [...new Set(coverUrls.filter(Boolean))];
  const images = new Map<string, HTMLImageElement | null>();
  const deadline = deadlineMs === undefined ? Infinity : Date.now() + deadlineMs;
  // Only time-limited exports risk skipping cached covers behind slow misses.
  if (deadlineMs !== undefined) await prioritizeCachedCovers(urls);
  let cursor = 0;
  const worker = async () => {
    while (cursor < urls.length) {
      const url = urls[cursor++];
      const remaining = deadline - Date.now();
      images.set(url, remaining > 0 ? await loadCover(url, Math.min(timeoutMs, remaining), revision) : null);
    }
  };
  await Promise.all(Array.from({ length: Math.min(COVER_WORKERS, urls.length) }, worker));
  return images;
}
