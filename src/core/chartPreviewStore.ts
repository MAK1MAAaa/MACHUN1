import { callIos, isIosApp } from "./iosBridge";
import { decodeChart } from "./chartCodec";
import { prepareChart, type PreviewChart } from "./chartPreview";

export type PreviewRange = readonly [offset: number, length: number];
export type PreviewIndex = ReadonlyMap<string, PreviewRange>;

const maxBlock = 1024 * 1024;
const indexRequests = new Map<boolean, Promise<PreviewIndex>>();
const inFlight = new Map<string, Promise<PreviewChart>>();
const recent = new Map<string, PreviewChart>();
const maxRecent = 3;

async function fetchIndex(ios: boolean): Promise<PreviewIndex> {
  const result = new Map<string, PreviewRange>();
  let data: { version: number; entries: Record<string, unknown> };
  if (ios) {
    data = await callIos("chartPreview.index");
  } else {
    const response = await fetch("/chart-preview/index.json", { cache: "no-store" });
    if (response.status === 404) return result;
    if (!response.ok) throw new Error("无法读取谱面索引");
    data = await response.json();
  }
  if (data?.version !== 1 || !data.entries) return result;
  for (const [key, range] of Object.entries(data.entries)) {
    if (!/^\d+:(EXP|MAS|ULT)$/.test(key) || !Array.isArray(range) || range.length !== 2) continue;
    const [offset, length] = range;
    if (Number.isSafeInteger(offset) && offset >= 0 && Number.isSafeInteger(length) && length > 0
      && length <= maxBlock && Number.isSafeInteger(offset + length)) result.set(key, [offset, length]);
  }
  return result;
}

// The pack is optional. A missing index must never prevent opening a song.
export function previewIndex(): Promise<PreviewIndex> {
  if (typeof DecompressionStream === "undefined") return Promise.resolve(new Map());
  const ios = isIosApp();
  const existing = indexRequests.get(ios);
  if (existing) return existing;
  const indexRequest = fetchIndex(ios).catch(() => {
    indexRequests.delete(ios);
    return new Map<string, PreviewRange>();
  });
  indexRequests.set(ios, indexRequest);
  return indexRequest;
}

async function readBlock([offset, length]: PreviewRange): Promise<PreviewChart> {
  let compressed: Uint8Array<ArrayBuffer>;
  if (isIosApp()) {
    const base64 = await callIos<string>("chartPreview.read", { offset, length });
    compressed = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  } else {
    const end = offset + length - 1;
    const reply = await fetch("/chart-preview/charts.bin", {
      cache: "no-store", headers: { Range: `bytes=${offset}-${end}` },
    });
    if (reply.status !== 206 || !reply.headers.get("Content-Range")?.startsWith(`bytes ${offset}-${end}/`)) {
      await reply.body?.cancel();
      throw new Error("谱面数据范围无效");
    }
    compressed = new Uint8Array(await reply.arrayBuffer());
  }
  if (compressed.length !== length) throw new Error("谱面数据不完整");
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip"));
  const bytes = await new Response(stream).arrayBuffer();
  return prepareChart(decodeChart(new Uint8Array(bytes)));
}

export function loadPreview(range: PreviewRange): Promise<PreviewChart> {
  const key = `${isIosApp() ? "ios" : "web"}:${range[0]}:${range[1]}`;
  const cached = recent.get(key);
  if (cached) {
    recent.delete(key);
    recent.set(key, cached);
    return Promise.resolve(cached);
  }
  const existing = inFlight.get(key);
  if (existing) return existing;
  const pending = readBlock(range).then(chart => {
    recent.set(key, chart);
    if (recent.size > maxRecent) recent.delete(recent.keys().next().value!);
    return chart;
  }).finally(() => inFlight.delete(key));
  inFlight.set(key, pending);
  return pending;
}
