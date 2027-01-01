import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BrowserSource, SyncResult } from "../../src/types/sync";
import { getRegionCatalog } from "../../src/core/catalog/regionCatalog";
import { JpSourceStore } from "./sourceStore";
import { openLocalDatabase } from "../db/sqlite";
import { JpSourceManager } from "./sourceManager";
import { SyncError } from "../../src/core/sync/provider";
import type { BrowserSession } from "./browser";
import { rinProvider } from "../../src/core/sync/providers/jp/rin";
import { WorkspaceRepository } from "../workspace";

const identity = { id: "42", label: "测试玩家", cardId: "9000" };
const portal = "https://portal.example.test/login";
const cleanup: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const finish of cleanup.splice(0).reverse()) await finish();
});

function createSession(origin = portal) {
  let url = origin;
  let closed = false;
  const page = { url: () => url, isClosed: () => closed };
  const close = vi.fn(async () => { closed = true; });
  return {
    session: { page, context: { pages: () => closed ? [] : [page], close } } as unknown as BrowserSession,
    close, navigate(next: string) { url = next; },
  };
}

async function setup(bindTimeoutMs = 1000) {
  const directory = await mkdtemp(join(tmpdir(), "machun1-jp-source-"));
  const connection = openLocalDatabase(directory);
  const store = new JpSourceStore(connection.db, directory);
  const chart = getRegionCatalog("jp").charts.find(chart => chart.difficulty === "MAS")!;
  const key = `${chart.id}:${chart.difficulty}`;
  const charts = new Map([[key, chart]]);
  const workspace = new WorkspaceRepository(connection.db, charts, "jp");
  const identify = vi.fn(async () => identity);
  const fetchScores = vi.fn(async (): Promise<unknown> => [{ id: chart.id, difficulty: "MAS", score: 1008500 }]);
  const provider = (source: BrowserSource) => ({ loginUrl: portal, identify, fetchScores, source });
  const launcher = { open: vi.fn(async (_profile: string, _url: string, _visible: boolean) => createSession().session) };
  const mergeSync = vi.fn((result: SyncResult) => workspace.mergeSync(result));
  const options = {
    store, providers: { munet: provider("munet"), rin: provider("rin"), otogame: provider("otogame") },
    charts, mergeSync, launcher, bindTimeoutMs, bindPollMs: 2, getCheckpoint: () => workspace.getSyncHistory()?.otogame,
  };
  const manager = new JpSourceManager(options);
  cleanup.push(async () => {
    await manager.close();
    connection.close();
    await rm(directory, { recursive: true, force: true });
  });
  await manager.initialize();
  const rin = () => manager.connections().find(connection => connection.source === "rin");
  const waitForBinding = () => vi.waitFor(() => expect(rin()?.status).toBe("ready"), { timeout: 1000, interval: 3 });
  return { manager, options, store, directory, chart, key, workspace, identify, fetchScores, launcher, mergeSync, rin, waitForBinding };
}

describe("JP portal source manager", () => {
  it("resumes Oto from committed plays only, independently of B50 and clear", async () => {
    const { manager, workspace, chart, key, fetchScores, mergeSync } = await setup();
    await manager.bind("otogame");
    await vi.waitFor(() => expect(manager.connections().find(c => c.source === "otogame")?.status).toBe("ready"));
    const checkpoint = { accountKey: "a".repeat(64), title: chart.title, playDate: 5, score: 1_004_000, difficulty: 3 };
    const scores = [{ musicId: chart.id, score: 1_003_000, difficulty: 3 }];
    fetchScores.mockResolvedValueOnce({ scores, checkpoint });
    const first = await manager.sync("otogame");
    expect(first.workspace?.state.scores[key].score).toBe(1_003_000);
    expect(first.report.parsedScores).toBe(1);
    expect(workspace.getSyncHistory()).toMatchObject({ lastSuccessAt: { otogame: first.connection.lastSuccessAt }, otogame: checkpoint });
    await manager.sync("otogame", "b50");
    expect(workspace.getSyncHistory()?.otogame).toEqual(checkpoint);
    const saved = workspace.getSyncHistory();
    fetchScores.mockResolvedValueOnce({ scores, checkpoint: { ...checkpoint, playDate: 7 } });
    mergeSync.mockRejectedValueOnce(new SyncError("DATABASE_UNAVAILABLE", "测试提交失败", 503));
    await expect(manager.sync("otogame")).rejects.toMatchObject({ code: "DATABASE_UNAVAILABLE" });
    expect(fetchScores).toHaveBeenLastCalledWith(expect.anything(), identity, expect.any(Function), undefined, checkpoint);
    expect(workspace.getSyncHistory()).toEqual(saved);
    await workspace.action({ type: "clear" });
    expect(workspace.getSyncHistory()?.otogame).toBeUndefined();
    fetchScores.mockResolvedValueOnce({ scores, checkpoint });
    await manager.sync("otogame");
    expect(fetchScores).toHaveBeenLastCalledWith(expect.anything(), identity, expect.any(Function), undefined, undefined);
  });

  it("writes Oto B50 through the same high-score merger and restricts that mode to Oto", async () => {
    const { manager, key, fetchScores } = await setup();
    await expect(manager.sync("rin", "b50")).rejects.toMatchObject({ code: "INVALID_REQUEST" });
    await manager.bind("otogame");
    await vi.waitFor(() => expect(manager.connections().find(c => c.source === "otogame")?.status).toBe("ready"));
    const result = await manager.sync("otogame", "b50");
    expect(fetchScores).toHaveBeenCalledWith(expect.anything(), identity, expect.any(Function), "b50", undefined);
    expect(result.workspace?.state.scores[key]).toMatchObject({ score: 1_008_500, source: "otogame" });
  });

  it("identifies the account only after login returns to the source portal and reopens the isolated profile after restart", async () => {
    const { manager, options, store, identify, launcher, mergeSync, workspace, waitForBinding, key } = await setup();
    const browser = createSession("https://login.example.test/authorize");
    launcher.open.mockResolvedValueOnce(browser.session);

    await expect(manager.bind("rin")).resolves.toMatchObject({ source: "rin", status: "binding", bound: false });
    await vi.waitFor(() => expect(launcher.open).toHaveBeenCalledOnce());
    expect(identify).not.toHaveBeenCalled();
    browser.navigate(portal);
    await waitForBinding();
    expect(browser.close).toHaveBeenCalledOnce();
    expect(identify).toHaveBeenCalledWith(expect.objectContaining(browser.session));

    const profile = store.load("rin").binding!.profile;
    expect((await stat(store.profilePath(profile))).mode & 0o777).toBe(0o700);
    expect(store.load("rin").binding).toEqual({ profile, identity });
    expect(manager.connections().map(connection => connection.source)).toEqual(["munet", "rin", "otogame"]);
    await manager.close();
    const reopened = new JpSourceManager(options);
    cleanup.push(() => reopened.close());
    await reopened.initialize();
    expect(reopened.connections().find(connection => connection.source === "rin")).toMatchObject({ status: "ready", identity });

    mergeSync.mockImplementationOnce(async result => {
      expect(store.load("rin").lastSuccessAt).toBeNull();
      return workspace.mergeSync(result);
    });
    const result = await reopened.sync("rin");
    expect(launcher.open.mock.calls).toEqual([[store.profilePath(profile), portal, true], [store.profilePath(profile), portal, false]]);
    expect(result.workspace?.state.scores[key]).toMatchObject({ score: 1008500, source: "rin" });
    expect(store.load("rin").lastSuccessAt).toBe(result.connection.lastSuccessAt);
    expect(result.connection.lastSuccessAt).not.toBeNull();
  });

  it("polls locally after rejected credentials, then verifies a new portal login and retries transient failures", async () => {
    const { manager, options, launcher, waitForBinding } = await setup();
    Object.assign(options.providers.rin, rinProvider);
    const browser = createSession(rinProvider.loginUrl);
    launcher.open.mockResolvedValueOnce(browser.session);
    let refreshToken = "expired";
    const readAccount = vi.fn(async () => JSON.stringify({ accessToken: "access", tokenType: "Bearer", refreshToken }));
    Object.assign(browser.session.page, { evaluate: readAccount });
    const response = (status: number, data?: unknown) => ({
      status: () => status, ok: () => status === 200, dispose: async () => {},
      json: async () => ({ status: { code: 92001 }, data }),
    });
    const fetch = vi.fn()
      .mockResolvedValueOnce(response(401))
      .mockResolvedValueOnce(response(401))
      .mockRejectedValueOnce(new Error("temporary network failure"))
      .mockResolvedValueOnce(response(200, { id: 42, username: "player", cards: [{ extId: "9000", default: true }] }));
    Object.assign(browser.session.context, { request: { fetch } });
    await manager.bind("rin");
    await vi.waitFor(() => expect(readAccount.mock.calls.length).toBeGreaterThan(5), { interval: 3 });
    expect(fetch).toHaveBeenCalledTimes(2);
    refreshToken = "renewed";
    await waitForBinding();
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it("cancels a new portal login without removing the previous binding, then unbinds and removes its profile", async () => {
    const { manager, store, launcher, waitForBinding, directory } = await setup();
    await manager.bind("rin");
    await waitForBinding();
    const previous = store.load("rin").binding!;
    const browser = createSession("https://login.example.test/authorize");
    launcher.open.mockResolvedValueOnce(browser.session);
    await manager.bind("rin");
    await vi.waitFor(() => expect(launcher.open).toHaveBeenCalledTimes(2));

    await expect(manager.unbind("rin")).resolves.toMatchObject({ status: "ready", bound: true, identity });
    expect(browser.close).toHaveBeenCalled();
    expect(await readdir(join(directory, "profiles"))).toEqual([previous.profile]);
    expect(store.load("rin").binding).toEqual(previous);

    await expect(manager.unbind("rin")).resolves.toMatchObject({ status: "unbound", bound: false, identity: null });
    expect(await readdir(join(directory, "profiles"))).toEqual([]);
    expect(store.load("rin").binding).toBeNull();
  });

  it("cleans up the temporary profile when the login window times out", async () => {
    const { manager, launcher, directory, rin, store } = await setup(25);
    const browser = createSession("https://login.example.test/authorize");
    launcher.open.mockResolvedValueOnce(browser.session);
    await manager.bind("rin");
    await vi.waitFor(async () => {
      expect(rin()).toMatchObject({ status: "error", bound: false });
      expect(await readdir(join(directory, "profiles"))).toEqual([]);
    }, { timeout: 1000, interval: 3 });
    expect(browser.close).toHaveBeenCalledOnce();
    expect(store.load("rin").binding).toBeNull();
  });

  it("leaves scores and sync success time untouched when the saved account changes or the merge fails", async () => {
    const { manager, store, waitForBinding, rin, fetchScores, mergeSync, workspace } = await setup();
    await manager.bind("rin");
    await waitForBinding();
    mergeSync.mockRejectedValueOnce(new SyncError("DATABASE_UNAVAILABLE", "测试提交失败", 503));
    await expect(manager.sync("rin")).rejects.toMatchObject({ code: "DATABASE_UNAVAILABLE" });
    expect(store.load("rin").lastSuccessAt).toBeNull();
    expect((await workspace.get()).state.scores).toEqual({});

    fetchScores.mockRejectedValueOnce(new SyncError("IDENTITY_CHANGED", "测试账号已切换", 409));
    await expect(manager.sync("rin")).rejects.toMatchObject({ code: "IDENTITY_CHANGED" });
    expect(rin()).toMatchObject({ status: "auth_required", bound: true });
    expect(mergeSync).toHaveBeenCalledTimes(1);
    expect(store.load("rin").lastSuccessAt).toBeNull();
    expect((await workspace.get()).state.scores).toEqual({});
  });
});
