import { describe, expect, it, vi } from "vitest";
import { catalog } from "../src/core/catalog";
import { getRegionCatalog } from "../src/core/catalog/regionCatalog";
import { DIFFICULTIES } from "../src/types/catalog";
import type { WorkspaceRegion } from "../src/types/workspace";
import { SourceManager } from "./manager";
import { LxnsProvider } from "../src/core/sync/providers/lxns";
import type { SavedSource, SourceStore } from "./store";

function setup(region?: WorkspaceRegion) {
  let saved: SavedSource = { binding: null, lastAttemptAt: null, lastSuccessAt: null };
  const store: SourceStore = {
    initialize: async () => {},
    load: async () => structuredClone(saved),
    save: async (_source, next) => { saved = structuredClone(next); },
  };
  const fetcher = vi.fn<typeof fetch>();
  const charts = region && new Map(getRegionCatalog(region).charts.map(chart => [`${chart.id}:${chart.difficulty}`, chart]));
  const manager = new SourceManager({ store, lxns: new LxnsProvider(fetcher), charts, region });
  return { manager, store, fetcher };
}

function reply(data: unknown) {
  return Response.json({ success: true, data });
}

describe("local LXNS manager", () => {
  it.each([false, true])("uses the existing binding, prefers JP for the same player, and never revives CN after unbind (JP bound: %s)", async jpBound => {
    const cn = setup();
    const jp = setup();
    const binding = (token: string) => ({ binding: { identity: { id: "12", label: "玩家" }, token }, lastAttemptAt: null, lastSuccessAt: null });
    await cn.store.save("lxns", binding("cn-token"));
    if (jpBound) await jp.store.save("lxns", binding("jp-token"));
    const options = { store: jp.store, legacyCnStore: cn.store, lxns: new LxnsProvider(jp.fetcher) };
    const manager = new SourceManager(options);
    await manager.initialize();
    expect((await cn.store.load("lxns")).binding?.token).toBe("cn-token");
    expect((await jp.store.load("lxns")).binding?.token).toBe(jpBound ? "jp-token" : undefined);
    jp.fetcher.mockResolvedValueOnce(reply({ friend_code: 12 })).mockResolvedValueOnce(reply([]));
    await manager.sync();
    expect(new Headers(jp.fetcher.mock.calls[0][1]?.headers).get("X-User-Token")).toBe(jpBound ? "jp-token" : "cn-token");
    await manager.unbind();
    const reopened = new SourceManager(options);
    await reopened.initialize();
    expect(reopened.connections()[0].bound).toBe(false);
    expect((await cn.store.load("lxns")).binding).toBeNull();
  });

  it("refuses different saved accounts until the user explicitly resolves the binding", async () => {
    const cn = setup();
    const jp = setup();
    for (const [id, { store }] of [["12", cn], ["34", jp]] as const) {
      await store.save("lxns", { binding: { identity: { id, label: id }, token: id }, lastAttemptAt: null, lastSuccessAt: null });
    }
    const options = { store: jp.store, legacyCnStore: cn.store, lxns: new LxnsProvider(jp.fetcher) };
    const manager = new SourceManager(options);
    await manager.initialize();
    expect(manager.connections()[0]).toMatchObject({ status: "auth_required", identity: null, error: expect.stringContaining("不同的落雪账号") });
    await expect(manager.sync()).rejects.toMatchObject({ code: "IDENTITY_CHANGED" });
    expect(jp.fetcher).not.toHaveBeenCalled();
    jp.fetcher.mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(manager.bind("bad")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    await expect(manager.sync()).rejects.toMatchObject({ code: "IDENTITY_CHANGED" });
    expect((await cn.store.load("lxns")).binding?.identity.id).toBe("12");
    jp.fetcher.mockResolvedValueOnce(reply({ friend_code: 34 }));
    await manager.bind("new-token");
    const reopened = new SourceManager(options);
    await reopened.initialize();
    expect(reopened.connections()[0]).toMatchObject({ status: "ready", identity: { id: "34" } });
    expect((await cn.store.load("lxns")).binding).toBeNull();
  });

  it("skips JP removals and WORLD'S END in an LXNS sync without masking a new chart", async () => {
    const { manager, fetcher } = setup("jp");
    const player = { friend_code: 1234 };
    const scores = [[2542, 3], [2542, 2], [1007, 3], [2494, 2], [8249, 5], [999999, 3]]
      .map(([id, level_index]) => ({ id, level_index, score: 1_000_000 }));
    fetcher.mockResolvedValueOnce(reply(player)).mockResolvedValueOnce(reply(player)).mockResolvedValueOnce(reply(scores));
    await manager.initialize();
    await manager.bind("fake-token");
    const result = await manager.sync();
    expect(result.records).toEqual([]);
    expect(result.report).toMatchObject({ parsedScores: 6, skippedScores: 5, unknownCharts: 1, invalidEntries: 0 });
    await manager.close();
  });

  it("only marks LXNS successful after the workspace commits", async () => {
    const { manager, store, fetcher } = setup("jp");
    await manager.initialize();
    const player = { friend_code: 1234, name: "Player" };
    fetcher.mockResolvedValueOnce(reply(player));
    await manager.bind("example-token");
    fetcher.mockResolvedValueOnce(reply(player)).mockResolvedValueOnce(reply([]));
    await expect(manager.sync(async () => { throw new Error("write failed"); })).rejects.toThrow();
    expect((await store.load("lxns")).lastSuccessAt).toBeNull();
    expect(manager.connections()[0].lastSuccessAt).toBeNull();
    await manager.close();
  });

  it("keeps the token local, persists renamed player details on sync, and clears the binding on unbind", async () => {
    const { manager, store, fetcher } = setup();
    await manager.initialize();
    await expect(manager.sync()).rejects.toMatchObject({ code: "NOT_BOUND" });
    const identity = { friend_code: 1234, name: "测试玩家" };
    fetcher.mockResolvedValueOnce(reply(identity));
    const binding = await manager.bind("  fake-token  ");
    expect(binding).toMatchObject({ source: "lxns", status: "ready", identity: { id: "1234", label: "测试玩家" } });
    expect(JSON.stringify(binding)).not.toContain("fake-token");
    expect((await store.load("lxns")).binding?.token).toBe("fake-token");
    const chart = catalog[0];
    fetcher.mockResolvedValueOnce(reply({ ...identity, name: "落雪新昵称" })).mockResolvedValueOnce(reply([{
      id: chart.id, level_index: DIFFICULTIES.indexOf(chart.difficulty), score: 1_000_000,
    }]));
    const result = await manager.sync();
    expect(result.records).toMatchObject([{ id: chart.id, difficulty: chart.difficulty, score: 1_000_000, source: "lxns" }]);
    expect(result.connection).toMatchObject({ status: "ready", identity: { id: "1234", label: "落雪新昵称" },
      lastAttemptAt: expect.any(String), lastSuccessAt: expect.any(String) });
    expect(fetcher.mock.calls[2]).toEqual([
      expect.stringMatching(/\/scores$/),
      expect.objectContaining({ headers: { Accept: "application/json", "X-User-Token": "fake-token" } }),
    ]);
    expect(JSON.stringify(result)).not.toContain("fake-token");
    await manager.close();
    const restarted = new SourceManager({ store });
    await restarted.initialize();
    expect(restarted.connections()).toMatchObject([{ bound: true, identity: { id: "1234", label: "落雪新昵称" } }]);
    await expect(restarted.unbind()).resolves.toMatchObject({ status: "unbound", bound: false, identity: null, lastSuccessAt: null });
    expect((await store.load("lxns")).binding).toBeNull();
  });

  it("serializes binding against sync and unbind and waits for the operation on shutdown", async () => {
    const { manager, fetcher } = setup();
    await manager.initialize();
    let release!: (response: Response) => void;
    fetcher.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const binding = manager.bind("fake-token");
    expect(manager.connections()).toMatchObject([{ status: "binding" }]);
    await expect(manager.unbind()).rejects.toMatchObject({ code: "BUSY" });
    await expect(manager.sync()).rejects.toMatchObject({ code: "BUSY" });
    const shutdown = manager.close();
    release(reply({ friend_code: 1234 }));
    await expect(binding).resolves.toMatchObject({ status: "ready" });
    await shutdown;
    await expect(manager.unbind()).rejects.toMatchObject({ code: "SHUTTING_DOWN" });
  });

  it("keeps the existing binding when the token cannot be replaced or used to sync", async () => {
    const { manager, store, fetcher } = setup();
    await manager.initialize();
    fetcher.mockResolvedValueOnce(reply({ friend_code: 1234, name: "原昵称" }));
    await manager.bind("original-token");
    fetcher.mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(manager.bind("invalid-token")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    expect((await store.load("lxns")).binding?.token).toBe("original-token");
    fetcher.mockResolvedValueOnce(reply({ friend_code: 5678, name: "另一个账号" }));
    await expect(manager.sync()).rejects.toMatchObject({ code: "IDENTITY_CHANGED" });
    expect(manager.connections()).toMatchObject([{ status: "auth_required", bound: true, lastSuccessAt: null,
      identity: { id: "1234", label: "原昵称" } }]);
    expect((await store.load("lxns")).binding?.identity).toEqual({ id: "1234", label: "原昵称" });
  });
});
