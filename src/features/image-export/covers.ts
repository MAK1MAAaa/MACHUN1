import { coverImageUrl } from "../../shared/images/jackets";

const COVER_WORKERS = 6;

function loadCover(url: string, timeoutMs: number): Promise<HTMLImageElement | null> {
  const localUrl = coverImageUrl(url);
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

export async function loadExportCovers(
  coverUrls: readonly string[],
  { timeoutMs = 15_000, deadlineMs }: { timeoutMs?: number; deadlineMs?: number } = {},
): Promise<Map<string, HTMLImageElement | null>> {
  const urls = [...new Set(coverUrls.filter(Boolean))];
  const images = new Map<string, HTMLImageElement | null>();
  const deadline = deadlineMs === undefined ? Infinity : Date.now() + deadlineMs;
  let cursor = 0;
  const worker = async () => {
    while (cursor < urls.length) {
      const url = urls[cursor++];
      const remaining = deadline - Date.now();
      images.set(url, remaining > 0 ? await loadCover(url, Math.min(timeoutMs, remaining)) : null);
    }
  };
  await Promise.all(Array.from({ length: Math.min(COVER_WORKERS, urls.length) }, worker));
  return images;
}
