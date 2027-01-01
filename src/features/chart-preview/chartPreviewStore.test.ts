import { gunzipSync, gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeChart } from "./engine/chartCodec";
import { loadPreview, previewIndex, type PreviewRange } from "./chartPreviewStore";

const block = gzipSync(encodeChart({
  resolution: 384, bpmDef: [120, 120, 120, 120], metDef: [4, 4],
  total: 1, finalTick: 384, rows: [["TAP", 96, 6, 4]],
}));
const range: PreviewRange = [75, block.length];
const end = range[0] + range[1] - 1;
const headers = { "Content-Range": `bytes 75-${end}/4096` };

afterEach(() => vi.unstubAllGlobals());

async function androidPreview(region: "cn" | "jp") {
  vi.resetModules();
  const { port1, port2 } = new MessageChannel();
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("window", {
    location: { origin: "https://appassets.androidplatform.net", search: `?region=${region}` },
    machunAndroid: port1,
  });
  const store = await import("./chartPreviewStore");
  return { store, request, service: port2, close: () => { port1.close(); port2.close(); } };
}

describe("按需读取谱面", () => {
  it("共用一个索引请求，范围无效或难度不支持时隐藏入口", async () => {
    const request = vi.fn(async () => Response.json({ version: 1, entries: {
      "1:MAS": range, "1:BAS": range, "1:EXP": [5, 0], "1:ULT": [-3, 9], "2:MAS": [1, 2 ** 28],
    } }));
    vi.stubGlobal("fetch", request);
    const [a, b] = await Promise.all([previewIndex(), previewIndex()]);
    expect(request).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    expect([...a]).toEqual([["1:MAS", range]]);
  });

  it("索引服务暂时出错时可重试，确定未安装后不再重复请求，且与 iOS 独立", async () => {
    vi.resetModules();
    const store = await import("./chartPreviewStore");
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json({}, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", request);
    for (let i = 0; i < 3; i++) expect((await store.previewIndex()).size).toBe(0);
    expect(request).toHaveBeenCalledTimes(2);
    const postMessage = vi.fn(async () => ({ version: 1, entries: { "1:MAS": range } }));
    vi.stubGlobal("window", { webkit: { messageHandlers: { machun: { postMessage } } } });
    expect((await store.previewIndex()).get("1:MAS")).toEqual(range);
    expect(postMessage).toHaveBeenCalledTimes(1);
  });

  it("复用最近三个解压结果，淘汰最久未访问的谱面", async () => {
    vi.resetModules();
    const store = await import("./chartPreviewStore");
    const postMessage = vi.fn(async () => block.toString("base64"));
    vi.stubGlobal("window", { webkit: { messageHandlers: { machun: { postMessage } } } });
    const read = (offset: number) => store.loadPreview([offset, block.length]);
    const first = await read(0);
    await read(100);
    await read(200);
    expect(await read(0)).toBe(first);
    await read(300);
    expect(await read(0)).toBe(first);
    expect(postMessage).toHaveBeenCalledTimes(4);
    await read(100);
    expect(postMessage).toHaveBeenCalledTimes(5);
  });

  it("拒绝全包、错位和截断响应，重试时只读取一个数据块并合并同一谱面的并发请求", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(new Response("not partial"))
      .mockResolvedValueOnce(new Response("wrong range", { status: 206, headers: { "Content-Range": "bytes 0-1/2" } }))
      .mockResolvedValueOnce(new Response("short", { status: 206, headers }))
      .mockResolvedValueOnce(new Response(Uint8Array.from(block), { status: 206, headers }));
    vi.stubGlobal("fetch", request);
    await expect(loadPreview(range)).rejects.toThrow("范围无效");
    await expect(loadPreview(range)).rejects.toThrow("范围无效");
    await expect(loadPreview(range)).rejects.toThrow("不完整");
    const [a, b] = await Promise.all([loadPreview(range), loadPreview(range)]);
    expect(a).toBe(b);
    expect(a.notes).toEqual([{ kind: "TAP", tick: 96, lane: 6, width: 4 }]);
    expect(request).toHaveBeenCalledTimes(4);
    expect(request).toHaveBeenLastCalledWith("/chart-preview/charts.bin", expect.objectContaining({
      headers: { Range: `bytes=75-${end}` },
    }));
  });

  it("iPhone 通过本地桥读取指定数据块，不发出网络请求", async () => {
    const postMessage = vi.fn(async () => block.toString("base64"));
    vi.stubGlobal("window", { webkit: { messageHandlers: { machun: { postMessage } } } });
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    expect((await loadPreview(range)).notes).toHaveLength(1);
    expect(postMessage).toHaveBeenCalledWith({
      operation: "chartPreview.read", params: { offset: 75, length: block.length },
    });
    expect(request).not.toHaveBeenCalled();
  });

  it("Android 未打入谱面包时隐藏入口，重复打开歌曲不再请求索引", async () => {
    const { store, request, service, close } = await androidPreview("cn");
    const onRequest = vi.fn((event: MessageEvent) => {
      const { id } = JSON.parse(event.data);
      service.postMessage(JSON.stringify({ id, value: null }));
    });
    service.onmessage = onRequest;
    try {
      expect((await store.previewIndex()).size).toBe(0);
      expect((await store.previewIndex()).size).toBe(0);
      expect(onRequest).toHaveBeenCalledTimes(1);
      expect(request).not.toHaveBeenCalled();
    } finally {
      close();
    }
  });

  it("Android 没有 Range 或流式解压支持时仍能在本地读取谱面，失败后可以重试", async () => {
    vi.stubGlobal("DecompressionStream", undefined);
    const { store, request, service, close } = await androidPreview("jp");
    const calls: { operation: string; params: unknown }[] = [];
    service.onmessage = event => {
      const { id, operation, params } = JSON.parse(event.data);
      calls.push({ operation, params });
      const value = operation === "chartPreview.index"
        ? { version: 1, entries: { "1:MAS": range } }
        : gunzipSync(block).toString("base64");
      service.postMessage(JSON.stringify(calls.length === 2 ? { id, error: "读取失败" } : { id, value }));
    };
    try {
      const index = await store.previewIndex();
      expect(index.get("1:MAS")).toEqual(range);
      await expect(store.loadPreview(range)).rejects.toThrow("读取失败");
      const [first, second] = await Promise.all([store.loadPreview(range), store.loadPreview(range)]);
      expect(first).toBe(second);
      expect(first.notes).toEqual([{ kind: "TAP", tick: 96, lane: 6, width: 4 }]);
      const read = { operation: "chartPreview.inflate", params: { region: "jp", offset: 75, length: block.length } };
      expect(calls).toEqual([{ operation: "chartPreview.index", params: { region: "jp" } }, read, read]);
      expect(request).not.toHaveBeenCalled();
    } finally {
      close();
    }
  });
});
