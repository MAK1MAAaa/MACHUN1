import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeChart } from "./chartCodec";
import { loadPreview, previewIndex, type PreviewRange } from "./chartPreviewStore";

const block = gzipSync(encodeChart({
  resolution: 384, bpmDef: [120, 120, 120, 120], metDef: [4, 4],
  total: 1, finalTick: 384, rows: [["TAP", 96, 6, 4]],
}));
const range: PreviewRange = [75, block.length];
const end = range[0] + range[1] - 1;
const headers = { "Content-Range": `bytes 75-${end}/4096` };

afterEach(() => vi.unstubAllGlobals());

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
});
