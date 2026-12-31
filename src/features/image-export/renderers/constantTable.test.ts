import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Difficulty, SingleRating } from "../../../types";
import type { ConstantTableEntry, ConstantTableGroup } from "../../../core/constantTable";
import { generateConstantTableImage } from "./constantTable";

vi.mock(import("../../../core/catalog"), async importOriginal => {
  const actual = await importOriginal();
  const template = actual.catalog.find(chart => chart.difficulty === "ULT")!;
  const highCharts = [15.5, 15.6, 15.7, 15.8, 16].map(constant => ({
    ...template, id: `test-${constant}`, constant, level: constant === 16 ? "16" : "15+",
  }));
  return { ...actual, catalog: [...actual.catalog, ...highCharts] };
});

describe("constant table image", () => {
  const texts: Array<{ text: string; x: number; y: number; align: unknown }> = [];
  const rectangles: Array<{ style: unknown; x: number; y: number; width: number; height: number }> = [];
  const sparkleBounds = vi.fn();
  const lines: number[] = [];
  const scales: number[] = [];
  const encoded: Array<{ width: number; height: number }> = [];
  const imageUrls: string[] = [];
  let fillStyle: unknown;
  let align: unknown;
  let imageMode: "loaded" | "error" | "zero" | "decode-error" | "pending" = "loaded";
  const blob = new Blob(["webp"], { type: "image/webp" });
  const measureText = (text: string) => ({ width: Array.from(text).length * 8 });
  const context = new Proxy({}, {
    get(_target, key) {
      if (key === "measureText") return measureText;
      if (key === "fillText") return (text: string, x: number, y: number) => texts.push({ text, x, y, align });
      if (key === "fillRect") return (x: number, y: number, width: number, height: number) => rectangles.push({ style: fillStyle, x, y, width, height });
      if (key === "rect") return sparkleBounds;
      if (key === "lineTo") return (_x: number, y: number) => lines.push(y);
      if (key === "scale") return (scale: number) => scales.push(scale);
      if (key === "createLinearGradient") return (x1: number, y1: number, x2: number, y2: number) => {
        const stops: [number, string][] = [];
        return { angle: Math.atan2(x2 - x1, y1 - y2) * 180 / Math.PI, stops,
          addColorStop: (stop: number, color: string) => stops.push([stop, color]) };
      };
      return () => undefined;
    },
    set(_target, key, value) {
      if (key === "fillStyle") fillStyle = value;
      if (key === "textAlign") align = value;
      return true;
    },
  });
  const canvas = { width: 0, height: 0, getContext: vi.fn(() => context), toBlob: vi.fn<(callback: BlobCallback, type: string) => void>() };
  const createElement = vi.fn(() => canvas);
  const options = (showScores = false) => ({ showScores, filters: { difficulty: "" as const, level: "", constants: ["14.0"], genre: "", version: "" } });

  function entry(id: string, difficulty: Difficulty = "MAS", combo?: SingleRating["combo"], played = true, coverUrl = ""): ConstantTableEntry {
    return {
      chart: { id, title: `Song ${id}`, difficulty, constant: 14, genre: "ORIGINAL", version: "X-VERSE", nickname: [], coverUrl, bpm: 180,
        notes: { total: 0, tap: 0, hold: 0, slide: 0, air: 0, flick: 0 } },
      record: played ? { id, title: `Song ${id}`, difficulty, constant: 14, score: 1_009_000, rating: 16.15, source: "rin", updatedAt: "2026-11-01T00:00:00.000Z", ...(combo ? { combo } : {}) } : undefined,
      releaseDate: "2026-01-01",
    };
  }
  const group = (entries: ConstantTableEntry[]): ConstantTableGroup[] => [{ constant: "14.0", entries }];
  function covers() { return rectangles.filter(rectangle => ["#18181b", "#7c3aed", "#e11d48", "#d97706", "#15803d"].includes(String(rectangle.style))); }

  beforeEach(() => {
    vi.clearAllMocks(); texts.length = rectangles.length = lines.length = scales.length = encoded.length = imageUrls.length = 0;
    imageMode = "loaded"; canvas.width = canvas.height = 0; canvas.getContext.mockReturnValue(context);
    canvas.toBlob.mockImplementation(callback => { encoded.push({ width: canvas.width, height: canvas.height }); queueMicrotask(() => callback(blob)); });
    vi.stubGlobal("window", { setTimeout, clearTimeout });
    vi.stubGlobal("document", { createElement, fonts: { ready: Promise.resolve() } });
    vi.stubGlobal("Image", class {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = imageMode === "zero" ? 0 : 100;
      naturalHeight = 100;
      decode() { return imageMode === "decode-error" ? Promise.reject(new Error("bad image")) : Promise.resolve(); }
      set src(value: string) {
        if (!value) return;
        imageUrls.push(value);
        if (imageMode !== "pending") queueMicrotask(() => imageMode === "error" ? this.onerror?.() : this.onload?.());
      }
    });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("uses at most ten square covers per row in the supplied order and preserves difficulty rings", async () => {
    const difficulties = ["ULT", "MAS", "EXP", "ADV", "BAS"] as const;
    const entries = Array.from({ length: 11 }, (_, index) => entry(String(index), difficulties.at(index) ?? "MAS"));
    const before = JSON.stringify(entries);
    const result = await generateConstantTableImage(group(entries), options());
    expect(result.blob).toBe(blob);
    expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), "image/webp", 0.92);
    expect(result.filename).toMatch(/^machun1-constant-table-\d{4}-\d{2}-\d{2}\.webp$/);
    const frames = covers();
    expect(frames).toHaveLength(11);
    expect(frames.slice(0, 5).map(frame => frame.style)).toEqual(["#18181b", "#7c3aed", "#e11d48", "#d97706", "#15803d"]);
    expect(texts.map(text => text.text)).toContain("共 11 张谱面 · ULT → MAS → EXP → ADV → BAS · 上线时间从早到晚");
    expect(new Set(frames.slice(0, 10).map(frame => frame.y)).size).toBe(1);
    expect(frames[10].x).toBe(frames[0].x);
    expect(frames[10].y).toBeGreaterThan(frames[9].y);
    expect(frames.every(frame => frame.width === frame.height)).toBe(true);
    expect(texts.map(text => text.text)).not.toContain("1,009,000");
    expect(texts.map(text => text.text)).not.toContain("SSS+");
    expect(JSON.stringify(entries)).toBe(before);
    expect(canvas.width).toBe(0); expect(canvas.height).toBe(0);
  });

  it("joins two equal squares into each score card, wraps after five and renders all four achievement appearances", async () => {
    const entries = [entry("a"), entry("b", "MAS", "fc"), entry("c", "MAS", "aj"), entry("d", "MAS", "ajc"), entry("e", "MAS", undefined, false), entry("f")];
    const result = await generateConstantTableImage(group(entries), options(true));
    const frames = covers();
    expect(result.filename).toContain("constant-table-scores-");
    expect(new Set(frames.slice(0, 5).map(frame => frame.y)).size).toBe(1);
    expect(frames[5].y).toBeGreaterThan(frames[4].y);
    for (const frame of [frames[0], frames[1], frames[4], frames[5]]) {
      const topHeight = Math.round(frame.height * 0.62);
      const bottomHeight = frame.height - topHeight;
      expect(rectangles.some(rect => rect.x === frame.x + frame.width && rect.y === frame.y && rect.width === frame.width && rect.height === topHeight)).toBe(true);
      expect(rectangles.some(rect => rect.x === frame.x + frame.width && rect.y === frame.y + topHeight && rect.width === frame.width && rect.height === bottomHeight)).toBe(true);
    }
    expect(texts.map(text => text.text)).toEqual(expect.arrayContaining(["1,009,000", "SSS+", "CLEAR", "FULL COMBO", "ALL JUSTICE", "AJC", "未游玩"]));
    expect(texts.map(text => text.text)).not.toContain("FC");
    expect(texts.map(text => text.text)).not.toContain("AJ");
    expect(rectangles.some(rect => rect.style === "#ecfdf5")).toBe(true);
    const fc = rectangles.filter(rect => rect.x === frames[1].x + frames[1].width);
    expect(fc[0].style).toMatchObject({ stops: expect.arrayContaining([[0, "#ffdf3d"]]) });
    expect(fc[1].style).toMatchObject({ stops: expect.arrayContaining([[0, "#85dfff"]]) });
    expect(fc).toContainEqual({
      x: frames[1].x + frames[1].width, y: frames[1].y + Math.round(frames[1].height * 0.62),
      width: frames[1].width, height: 1, style: "rgba(15, 23, 42, 0.1)",
    });
  });

  const rainbow = [[0, "#85dfff"], [0.24, "#baadff"], [0.43, "#ffb6df"], [0.63, "#ffed95"], [0.8, "#aff29e"], [1, "#72ecdd"]];
  const kiwami = [[0, "#ffdf3d"], [0.2, "#ff9460"], [0.4, "#ff7bb6"], [0.59, "#b68aff"], [0.78, "#68beff"], [1, "#35edd3"]];
  it.each([
    [1_007_500, "fc", rainbow], [1_009_000, "aj", kiwami], [1_010_000, "ajc", kiwami],
  ] as const)("paints %i and %s with a shared Rating gradient beneath the divider", async (score, combo, stops) => {
    const item = entry("sample", "MAS", combo);
    item.record!.score = score;
    await generateConstantTableImage(group([item]), options(true));
    const [frame] = covers();
    const panel = rectangles.filter(rect => rect.x === frame.x + frame.width);
    expect(panel).toHaveLength(2);
    expect(panel[0]).toMatchObject({
      y: frame.y, width: frame.width, height: frame.height, style: { angle: expect.closeTo(110), stops },
    });
    expect(panel[1]).toMatchObject({
      y: frame.y + Math.round(frame.height * 0.62), width: frame.width, height: 1, style: "rgba(15, 23, 42, 0.1)",
    });
    expect(sparkleBounds.mock.calls).toEqual(combo === "ajc" ? [[panel[0].x, frame.y, frame.width, frame.height]] : []);
  });

  it.each([[1_009_900, "ajc"], [1_010_000, "aj"]] as const)("keeps sparkles local for %i with %s", async (score, combo) => {
    const item = entry("sample", "MAS", combo);
    item.record!.score = score;
    await generateConstantTableImage(group([item]), options(true));
    const [frame] = covers();
    const topHeight = Math.round(frame.height * 0.62);
    const [offset, height] = combo === "ajc" ? [topHeight, frame.height - topHeight] : [0, topHeight];
    expect(sparkleBounds.mock.calls).toEqual([[frame.x + frame.width, frame.y + offset, frame.width, height]]);
  });

  it("aligns filters opposite the title and version, then places the summary below the last group", async () => {
    const opts = options(); opts.filters.constants = ["14.0", "14.1"];
    await generateConstantTableImage([{ constant: "14.1", entries: [entry("new", "ULT")] }, { constant: "14.0", entries: [entry("old", "EXP")] }], opts);
    const first = texts.find(text => text.text === "14.1")!, second = texts.find(text => text.text === "14.0")!;
    expect(first.y).toBeLessThan(second.y);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBeGreaterThan(covers()[0].y + covers()[0].height);
    expect(lines[0]).toBeLessThan(second.y);
    const title = texts.find(text => text.text === "定数表")!;
    const version = texts.find(text => text.text === "中二节奏2027")!;
    const filters = texts.find(text => text.text.includes("封面模式"))!;
    expect(title).toMatchObject({ x: first.x, align: "left" });
    expect(title.y).toBeLessThan(first.y);
    expect(version.x).toBeGreaterThan(title.x + measureText(title.text).width);
    expect(version.y).toBe(title.y);
    expect(filters).toMatchObject({ x: encoded[0].width - title.x, y: title.y, align: "right" });
    expect(texts.map(text => text.text)).not.toContain("CHUNITHM");
    const summary = texts.find(text => text.text.startsWith("共 2 张谱面"))!;
    expect(summary).toMatchObject({ x: title.x, align: "left" });
    expect(summary.y).toBeGreaterThan(covers()[1].y + covers()[1].height);
    expect(summary.y).toBeLessThan(encoded[0].height);
    expect(texts.map(text => text.text)).not.toContain("测试玩家");
    expect(texts.map(text => text.text)).not.toContain("神秘游客");
    expect(texts.some(text => text.text.includes("MACHUN1 ·"))).toBe(false);
  });

  it("exports consecutive available options across the missing 15.9 without creating a phantom group", async () => {
    const optionsWithGap = { ...options(), filters: { ...options().filters, difficulty: "ULT" as const, constants: ["15.8", "16.0"] } };
    const high = entry("high", "ULT"), low = entry("low", "ULT");
    high.chart.constant = 16; low.chart.constant = 15.8;
    await generateConstantTableImage([{ constant: "16.0", entries: [high] }, { constant: "15.8", entries: [low] }], optionsWithGap);
    expect(texts.map(text => text.text)).toContain("16.0");
    expect(texts.map(text => text.text)).toContain("15.8");
    expect(texts.map(text => text.text)).not.toContain("15.9");
    expect(texts.some(text => text.text.includes("定数 15.8、16.0"))).toBe(true);
  });

  it("exports the complete 15+ selection including 16.0 across a 0.5 span", async () => {
    const constants = ["15.5", "15.6", "15.7", "15.8", "16.0"];
    const filters = { ...options().filters, level: "15+", constants, selectionMode: "all" as const };
    const groups = [...constants].reverse().map(constant => {
      const item = entry(constant);
      item.chart.constant = Number(constant);
      return { constant, entries: [item] };
    });
    const result = await generateConstantTableImage(groups, { ...options(), filters });
    expect(result.blob).toBe(blob);
    expect(texts.map(({ text }) => text)).toEqual(expect.arrayContaining(constants));
    expect(texts.some(({ text }) => text.includes("定数 15.5、15.6、15.7、15.8、16.0"))).toBe(true);
    expect(covers()).toHaveLength(constants.length);
  });

  it("loads duplicate catalog covers through the local route and counts missing images once", async () => {
    const url = "https://otoge-db.net/chunithm/jacket/456.jpg";
    const entries = [entry("a", "MAS", undefined, true, url), entry("b", "EXP", undefined, true, url)];
    imageMode = "error";
    const result = await generateConstantTableImage(group(entries), options());
    expect(imageUrls).toEqual(["/api/covers/456.jpg"]);
    expect(result.missingCovers).toBe(1);
    expect(texts.filter(text => text.text === "NO COVER")).toHaveLength(2);
  });

  it.each(["zero", "decode-error"] as const)("uses a placeholder for %s images", async mode => {
    imageMode = mode;
    const result = await generateConstantTableImage(group([entry("a", "MAS", undefined, true, "https://otoge-db.net/chunithm/jacket/cover.jpg")]), options());
    expect(imageUrls).toEqual(["/api/covers/cover.jpg"]);
    expect(result.missingCovers).toBe(1);
    expect(texts.map(text => text.text)).toContain("NO COVER");
  });

  it("loads cached covers first without changing the chart order or dropping the cache revision", async () => {
    const fetchIndex = vi.fn(async () => Response.json(["7.jpg", "6.jpg"]));
    vi.stubGlobal("fetch", fetchIndex);
    const entries = Array.from({ length: 8 }, (_, i) => entry(String(i), "MAS", undefined, true, `https://otoge-db.net/chunithm/jacket/${i}.jpg`));
    const original = entries.slice();
    await generateConstantTableImage(group(entries), { ...options(), coverRevision: 3 });
    expect(fetchIndex).toHaveBeenCalledTimes(1);
    expect(imageUrls).toEqual([6, 7, 0, 1, 2, 3, 4, 5].map(i => `/api/covers/${i}.jpg?v=3`));
    expect(entries).toEqual(original);
  });

  it("exports a bundled jacket ahead of remote misses even when the cache index is unavailable", async () => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
    const entries = Array.from({ length: 6 }, (_, i) => entry(String(i), "MAS", undefined, true, `https://otoge-db.net/chunithm/jacket/${i}.jpg`));
    entries.push(entry("3189", "MAS", undefined, true, "https://new.chunithm-net.com/chuni-mobile/html/mobile/img/8c5b5ed7a627e35f.jpg"));
    const result = await generateConstantTableImage(group(entries), options());
    expect(imageUrls[0]).toBe("/src/assets/jackets/8c5b5ed7a627e35f.jpg");
    expect(result.missingCovers).toBe(0);
  });

  it.each(["missing", "stalled"])("keeps the queue order and deadline with a %s cache index", async mode => {
    vi.useFakeTimers(); imageMode = "pending";
    vi.stubGlobal("fetch", async () => mode === "missing" ? new Response(null, { status: 404 }) : new Promise(() => {}));
    // Stubbed window timers must use the fake clock installed above.
    vi.stubGlobal("window", { setTimeout, clearTimeout });
    const entries = Array.from({ length: 60 }, (_, index) => entry(String(index), "MAS", undefined, true, `https://otoge-db.net/chunithm/jacket/${index}.jpg`));
    const pending = generateConstantTableImage(group(entries), options());
    await vi.advanceTimersByTimeAsync(21_000);
    const result = await pending;
    expect(result.missingCovers).toBe(60);
    expect(imageUrls[0]).toBe("/api/covers/0.jpg");
    expect(imageUrls.length).toBeLessThan(60);
    expect(covers()).toHaveLength(60);
  });

  it("scales oversized tables to the mobile pixel budget and keeps every entry", async () => {
    await generateConstantTableImage(group(Array.from({ length: 1000 }, (_, index) => entry(String(index)))), options(true));
    expect(scales[0]).toBeLessThan(1);
    expect(encoded[0].width * encoded[0].height).toBeLessThanOrEqual(16_000_000);
    expect(encoded[0].height).toBeLessThanOrEqual(16_000);
    expect(covers()).toHaveLength(1000);
    expect(texts.some(text => text.text.includes("全部谱面均保留"))).toBe(true);
  });

  it("refuses empty or mismatched selections before allocating a canvas", async () => {
    await expect(generateConstantTableImage(group([]), options())).rejects.toThrow("没有可导出的谱面");
    const opts = options(); opts.filters.constants = ["14.0", "14.2"];
    await expect(generateConstantTableImage(group([entry("a")]), opts)).rejects.toThrow("连续");
    await expect(generateConstantTableImage([{ constant: "15.0", entries: [entry("a")] }], options())).rejects.toThrow("超出范围");
    expect(createElement).not.toHaveBeenCalled();
  });

  it("keeps the score layout filename when WebP falls back to PNG", async () => {
    const png = new Blob(["png"], { type: "image/png" });
    canvas.toBlob.mockImplementationOnce(callback => callback(png));
    const result = await generateConstantTableImage(group([entry("a")]), options(true));
    expect(result.blob).toBe(png);
    expect(result.filename).toMatch(/^machun1-constant-table-scores-\d{4}-\d{2}-\d{2}\.png$/);
    expect(canvas.toBlob).toHaveBeenCalledOnce();
  });

  it("keeps the cover access hint when the browser refuses to encode the table", async () => {
    canvas.toBlob.mockImplementationOnce(() => { throw new DOMException("tainted", "SecurityError"); });
    await expect(generateConstantTableImage(group([entry("a")]), options())).rejects.toThrow("请检查封面访问或缩小筛选范围");
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
  });

  it("releases the canvas after a failed encoder", async () => {
    canvas.toBlob.mockImplementation(callback => queueMicrotask(() => callback(null)));
    await expect(generateConstantTableImage(group([entry("a")]), options())).rejects.toThrow("图片生成失败");
    expect(canvas.width).toBe(0); expect(canvas.height).toBe(0);
  });
});
