import { afterEach, describe, expect, it, vi } from "vitest";
import { request as httpRequest, type Server } from "node:http";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { gzipSync, gunzipSync } from "node:zlib";
import { createAppServer, type HttpBrowserManager, type HttpManager, type HttpOptions } from "./http";
import { SyncError } from "../src/core/sync/provider";
import { loadLocalCatalog, openLocalDatabase } from "./db/sqlite";
import { SqliteSourceStore } from "./db/sqliteSourceStore";
import { createSharedLxnsManager, SourceManager } from "./manager";
import { LxnsProvider } from "../src/core/sync/providers/lxns";
import { WorkspaceRepository } from "./workspace";
import type { SourceConnection, SyncResult } from "../src/types/sync";
import { chartKey } from "../src/core/catalog/chartKey";
import { calculateChartRating } from "../src/core/score/rating";
import { DIFFICULTIES, type CatalogChart } from "../src/types/catalog";

const servers: Server[] = [];
const directories: string[] = [];
const databases: ReturnType<typeof openLocalDatabase>[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  })));
  for (const database of databases.splice(0)) database.close();
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function setup(options: Partial<HttpOptions> = {}) {
  const connection: SourceConnection = { source: "lxns", status: "ready", bound: true, identity: { id: "1", label: "玩家" }, lastAttemptAt: null, lastSuccessAt: null, error: null };
  const manager: HttpManager = {
    connections: vi.fn(() => [connection]), bind: vi.fn(async () => connection), unbind: vi.fn(async () => connection),
    sync: vi.fn(async (): Promise<SyncResult> => ({ source: "lxns", records: [], report: { parsedScores: 0, importedScores: 0, updatedScores: 0, skippedScores: 0, unknownCharts: 0, invalidEntries: 0 }, connection })),
  };
  const directory = await mkdtemp(join(tmpdir(), "machun-http-"));
  directories.push(directory);
  const dist = join(directory, "dist");
  await mkdir(dist);
  await writeFile(join(dist, "index.html"), "<html>local app</html>");
  await mkdir(join(dist, "assets"));
  await writeFile(join(dist, "assets", "mate-logo.webp"), "webp-test-asset");
  await mkdir(join(directory, ".machun.local"));
  await writeFile(join(directory, ".machun.local", "lxns.json"), "secret-vault");
  const database = openLocalDatabase(join(directory, ".machun.local"));
  databases.push(database);
  const catalog = loadLocalCatalog();
  const workspace = new WorkspaceRepository(database.db);
  const server = createAppServer({
    manager: async () => manager, workspace, catalog,
    distDirectory: dist, additionalOrigins: ["http://127.0.0.1:4399"], ...options,
  });
  servers.push(server);
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  const port = address.port;
  const send = (path: string, options: { method?: string; headers?: Record<string, string>; body?: string } = {}) => new Promise<{ status: number; text: string; headers: Record<string, unknown> }>((resolve, reject) => {
    const request = httpRequest({ hostname: "127.0.0.1", port, path, method: options.method ?? "GET", headers: options.headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode!, text: Buffer.concat(chunks).toString(), headers: response.headers }));
    });
    request.on("error", reject);
    request.end(options.body);
  });
  return { manager, send, port, catalog, dist };
}

const writeHeaders = { "Content-Type": "application/json", "X-Machun-Request": "1" };

const importLxnsScore = (chart: CatalogChart) => ({
  type: "import", source: "lxns", filename: "scores.json",
  raw: JSON.stringify([{ id: chart.id, level_index: DIFFICULTIES.indexOf(chart.difficulty), score: 1005000 }]),
});

describe("local HTTP boundary", () => {
  it("loads and writes the local workspace without a session", async () => {
    const { send, catalog } = await setup();
    const first = await send("/api/workspace");
    expect(first.status).toBe(200);
    expect(first.headers["set-cookie"]).toBeUndefined();
    expect(JSON.parse(first.text)).toMatchObject({ revision: 0, state: { scores: {} } });
    const response = await send("/api/catalog");
    expect(JSON.parse(response.text).charts).toHaveLength(catalog.charts.length);

    const { id, difficulty } = catalog.charts[0];
    const key = `${id}:${difficulty}`;
    const stored = await send("/api/workspace/actions", {
      method: "POST", headers: writeHeaders, body: JSON.stringify(importLxnsScore(catalog.charts[0])),
    });
    expect(stored.status).toBe(200);
    const workspace = JSON.parse((await send("/api/workspace")).text);
    expect(workspace).toMatchObject({
      revision: 1, state: { scores: { [key]: { score: 1005000 } } },
    });
    for (const action of [{ type: "manual", key, score: "1006000" }, { type: "delete", key }]) {
      const rejected = await send("/api/workspace/actions", {
        method: "POST", headers: writeHeaders, body: JSON.stringify(action),
      });
      expect(rejected.status).toBe(400);
      expect(JSON.parse(rejected.text).code).toBe("INVALID_REQUEST");
    }
    expect(JSON.parse((await send("/api/workspace")).text)).toEqual(workspace);
    expect((await send("/api/auth/session")).status).toBe(404);
    expect((await send("/api/auth/login", { method: "POST", headers: writeHeaders, body: "{}" })).status).toBe(404);
  });

  it("uses independent SQLite workspaces and catalogs for the same chart key", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "machun-jp-http-"));
    directories.push(dataDirectory);
    const jpDirectory = join(dataDirectory, "jp");
    const connection = openLocalDatabase(jpDirectory);
    databases.push(connection);
    const jpCatalog = loadLocalCatalog("jp");
    const jpCharts = new Map(jpCatalog.charts.map(chart => [chartKey(chart), chart]));
    const jpWorkspace = new WorkspaceRepository(connection.db, jpCharts, "jp");
    const { send, manager, catalog } = await setup({ regions: { jp: () => ({ catalog: jpCatalog, workspace: jpWorkspace }) } });

    const cnChart = catalog.charts.find(chart => {
      const jpChart = jpCharts.get(chartKey(chart));
      return jpChart && jpChart.constant !== null && chart.constant !== null && jpChart.constant !== chart.constant;
    })!;
    const key = chartKey(cnChart);
    const jpChart = jpCharts.get(key)!;
    const action = (input: object, query = "") => send(`/api/workspace/actions${query}`, {
      method: "POST", headers: writeHeaders, body: JSON.stringify(input),
    });
    const read = async (query = "") => JSON.parse((await send(`/api/workspace${query}`)).text);

    expect(JSON.parse((await send("/api/catalog?region=jp")).text).version).toBe(jpCatalog.version);
    expect(jpCatalog.version).not.toBe(catalog.version);
    const lxnsImport = importLxnsScore(cnChart);
    expect((await action({ ...lxnsImport, region: "cn" })).status).toBe(200);
    const cnBefore = await read("?region=cn");
    expect(await read("?region=jp")).toMatchObject({ revision: 0, state: { scores: {} } });
    expect((await action({ type: "manual", key, score: "1003000" }, "?region=jp")).status).toBe(200);
    expect((await action({ type: "export-nickname", nickname: "MATE Player" }, "?region=jp")).status).toBe(200);
    const scoreImport = {
      type: "import", source: "otogame", filename: "oto.json",
      raw: JSON.stringify({ data: { base_rating_list: [{ song_id: jpChart.id, difficulty: jpChart.difficulty, score: 1006000 }] } }),
    };
    expect((await action(scoreImport, "?region=cn")).status).toBe(400);
    expect((await action({ ...lxnsImport, region: "jp" }, "?region=cn")).status).toBe(400);
    expect((await action({ ...lxnsImport, raw: JSON.stringify([{ song_id: jpChart.id, difficulty: jpChart.difficulty, score: 1010000 }]) }, "?region=cn")).status).toBe(400);
    const raw = JSON.stringify({ schemaVersion: 2, scores: Object.values(cnBefore.state.scores) });
    expect((await action({ type: "backup", mode: "replace", region: "jp", raw }, "?region=cn")).status).toBe(400);
    expect(await read("?region=cn")).toEqual(cnBefore);
    expect((await action({ ...scoreImport, region: "cn" }, "?region=jp")).status).toBe(400);
    expect((await action(scoreImport, "?region=jp")).status).toBe(200);
    expect((await action({ ...scoreImport, raw: "{}" }, "?region=jp")).status).toBe(400);

    expect(await read("?region=cn")).toMatchObject({ revision: 1, exportNickname: "", state: { scores: {
      [key]: { score: 1005000, constant: cnChart.constant, rating: calculateChartRating(1005000, cnChart.constant) },
    } } });
    const reopened = openLocalDatabase(jpDirectory);
    databases.push(reopened);
    expect(await new WorkspaceRepository(reopened.db, jpCharts, "jp").get()).toMatchObject({
      revision: 3, exportNickname: "MATE Player", state: { scores: {
        [key]: { score: 1006000, constant: jpChart.constant, rating: calculateChartRating(1006000, jpChart.constant), source: "otogame" },
      } },
    });

    expect((await action({ type: "import", source: "lxns", raw: "[]", filename: "test.json" }, "?region=jp")).status).toBe(400);
    expect((await send("/api/workspace/migrate?region=jp", { method: "POST", headers: writeHeaders, body: "{}" })).status).toBe(404);
    expect(JSON.parse((await send("/api/sources?region=jp")).text)).toEqual({ sources: [] });
    expect((await send("/api/sources/lxns/sync?region=jp", { method: "POST", headers: writeHeaders, body: "{}" })).status).toBe(404);
    expect(manager.sync).not.toHaveBeenCalled();
    for (const query of ["region=", "region=mate", "region=cn&region=jp"]) {
      expect((await send(`/api/workspace?${query}`)).status).toBe(400);
    }
  });

  it("keeps browser binding and its synced scores in the JP workspace", async () => {
    const directory = await mkdtemp(join(tmpdir(), "machun-jp-binding-http-"));
    directories.push(directory);
    const database = openLocalDatabase(directory);
    databases.push(database);
    const jpCatalog = loadLocalCatalog("jp");
    const chart = jpCatalog.charts[0];
    const key = chartKey(chart);
    const workspace = new WorkspaceRepository(database.db, new Map([[key, chart]]), "jp");
    const connection: SourceConnection = {
      source: "munet", status: "ready", bound: true, identity: { id: "test", label: "日服玩家" },
      lastAttemptAt: null, lastSuccessAt: null, error: null,
    };
    const browserManager: HttpBrowserManager = {
      connections: vi.fn(() => [connection]),
      bind: vi.fn(async () => ({ ...connection, status: "binding" as const })),
      unbind: vi.fn(async () => ({ ...connection, status: "unbound" as const, bound: false, identity: null })),
      sync: vi.fn(async (): Promise<SyncResult> => {
        const result: SyncResult = {
          connection, source: "munet", records: [{
            id: chart.id, title: chart.title, difficulty: chart.difficulty, constant: chart.constant,
            score: 1_005_000, rating: calculateChartRating(1_005_000, chart.constant),
            source: "munet", updatedAt: "2026-12-08T00:00:00.000Z",
          }],
          report: { parsedScores: 1, importedScores: 1, updatedScores: 0, skippedScores: 0, unknownCharts: 0, invalidEntries: 0 },
        };
        return { ...result, workspace: await workspace.mergeSync(result) };
      }),
    };
    const { send } = await setup({ regions: { jp: () => ({ catalog: jpCatalog, workspace, browserManager: async () => browserManager }) } });
    const post = { method: "POST", headers: writeHeaders, body: "{}" };
    expect(JSON.parse((await send("/api/sources?region=jp")).text)).toEqual({ sources: [connection] });
    expect(JSON.parse((await send("/api/sources?region=cn")).text).sources.map((item: SourceConnection) => item.source)).toEqual(["lxns"]);
    expect((await send("/api/sources/munet/bind?region=cn", post)).status).toBe(404);
    expect((await send("/api/sources/lxns/bind?region=jp", post)).status).toBe(404);
    expect((await send("/api/sources/munet/bind?region=jp", { ...post, body: '{"token":"unexpected"}' })).status).toBe(400);
    expect((await send("/api/sources/munet/bind?region=jp", post)).status).toBe(202);
    expect(browserManager.bind).toHaveBeenCalledExactlyOnceWith("munet");
    const synced = await send("/api/sources/munet/sync?region=jp", post);
    expect(synced.status).toBe(200);
    expect(JSON.parse(synced.text).workspace).toMatchObject({ revision: 1, state: { scores: { [key]: { source: "munet" } } } });
    expect(JSON.parse((await send("/api/workspace?region=cn")).text)).toMatchObject({ revision: 0, state: { scores: {} } });
    expect((await send("/api/sources/munet/binding?region=jp", {
      ...post, method: "DELETE", headers: { ...writeHeaders, "Content-Length": "2" },
    })).status).toBe(200);
    expect(browserManager.unbind).toHaveBeenCalledExactlyOnceWith("munet");
    const b50 = { ...post, body: '{"mode":"b50"}' };
    expect((await send("/api/sources/munet/sync?region=jp", b50)).status).toBe(400);
    expect((await send("/api/sources/otogame/bind?region=jp", b50)).status).toBe(400);
    expect((await send("/api/sources/otogame/sync?region=jp", { ...post, body: '{"mode":"b50","extra":true}' })).status).toBe(400);
    expect((await send("/api/sources/otogame/sync?region=jp", b50)).status).toBe(200);
    expect(browserManager.sync).toHaveBeenLastCalledWith("otogame", "b50");
  });

  it("merges one LXNS response and both file formats against each local catalog, without copying JP data", async () => {
    const root = await mkdtemp(join(tmpdir(), "machun-shared-lxns-"));
    directories.push(root);
    const open = (region: "jp" | "cn") => {
      const directory = join(root, region);
      const connection = openLocalDatabase(directory);
      databases.push(connection);
      const catalog = loadLocalCatalog(region);
      const charts = new Map(catalog.charts.map(item => [chartKey(item), item]));
      const workspace = new WorkspaceRepository(connection.db, charts, region);
      return { catalog, charts, workspace, store: new SqliteSourceStore(connection.db, directory), db: connection.db };
    };
    const cn = open("cn");
    const jp = open("jp");
    const shared = cn.catalog.charts.find(c => c.difficulty === "MAS" && c.constant && jp.charts.get(chartKey(c))?.constant
      && c.constant !== jp.charts.get(chartKey(c))?.constant)!;
    const key = chartKey(shared);
    const cnOnly = cn.catalog.charts.find(c => !jp.charts.has(chartKey(c)))!;
    const jpOnly = jp.catalog.charts.find(c => !cn.charts.has(chartKey(c)))!;
    const scores = [shared, cnOnly, jpOnly].map(c => ({ id: c.id, level_index: DIFFICULTIES.indexOf(c.difficulty), score: 1_005_000, combo: "fc" }));
    let calls = 0;
    const manager = createSharedLxnsManager(cn, jp, new LxnsProvider(async url => {
      if (String(url).endsWith("/scores")) { calls++; return Response.json({ data: scores }); }
      return Response.json({ data: { friend_code: 42, name: "玩家" } });
    }));
    await manager.initialize();
    const { send } = await setup({
      catalog: cn.catalog, workspace: cn.workspace, manager: async () => manager,
      regions: { jp: () => ({ catalog: jp.catalog, workspace: jp.workspace, manager: async () => manager }) },
    });
    const post = (path: string, input: object = {}) => send(path, { method: "POST", headers: writeHeaders, body: JSON.stringify(input) });
    const file = (input: object) => post("/api/workspace/actions?region=jp", { type: "import", source: "lxns", region: "jp", ...input });
    expect((await post("/api/sources/lxns/bind?region=jp", { token: "fixture-token" })).status).toBe(200);
    expect(JSON.parse((await send("/api/sources")).text).sources[0].identity.id).toBe("42");
    await jp.workspace.action({ type: "manual", key, score: "1006000" });
    const sync = await post("/api/sources/lxns/sync?region=jp");
    expect(sync.status).toBe(200);
    expect(calls).toBe(1);
    const result = JSON.parse(sync.text);
    expect(result.regionReports).toMatchObject({ cn: { importedScores: 2 }, jp: { importedScores: 1 } });
    expect(result.report).toEqual(result.regionReports.jp);
    expect(result.workspace.state.scores[key]).toMatchObject({ score: 1_006_000, source: "manual", combo: "fc", constant: jp.charts.get(key)!.constant });
    expect(result.workspace.state.scores[chartKey(cnOnly)]).toBeUndefined();
    expect(result.workspace.state.scores[chartKey(jpOnly)]).toBeDefined();
    const cnState = (await cn.workspace.get()).state;
    expect(cnState.scores[key]).toMatchObject({ score: 1_005_000, constant: shared.constant, rating: calculateChartRating(1_005_000, shared.constant), combo: "fc" });
    expect(cnState.scores[chartKey(cnOnly)]).toBeDefined();
    expect(cnState.scores[chartKey(jpOnly)]).toBeUndefined();
    const csv = { filename: "scores.csv", raw: `id,level_index,score\n${shared.id},3,1005500` };
    expect((await file({ ...csv, region: "cn" })).status).toBe(400);
    expect((await file({ ...csv, raw: "invalid" })).status).toBe(400);
    expect((await cn.workspace.get()).state).toEqual(cnState);
    const imported = JSON.parse((await file(csv)).text);
    expect(imported.regionReports).toMatchObject({ cn: { updatedScores: 1 }, jp: { updatedScores: 0 } });
    expect(imported.state.scores[key].score).toBe(1_006_000);
    const json = { filename: "scores.json", raw: JSON.stringify([{ id: shared.id, level_index: 3, score: 1_007_500 }]) };
    cn.db.exec("CREATE TRIGGER fail_write BEFORE UPDATE ON scores BEGIN SELECT RAISE(ABORT, 'read only'); END");
    expect((await file(json)).status).toBe(503);
    expect((await jp.workspace.get()).state.scores[key].score).toBe(1_006_000);
    cn.db.exec("DROP TRIGGER fail_write");
    // An error deferred until COMMIT occurs after the other file is already durable.
    jp.db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE deferred_error (id INTEGER REFERENCES workspace(id) DEFERRABLE INITIALLY DEFERRED);
      CREATE TRIGGER fail_commit AFTER UPDATE ON scores BEGIN INSERT INTO deferred_error VALUES (2); END;
    `);
    const partial = await file(json);
    expect(partial.status).toBe(503);
    expect(JSON.parse(partial.text).code).toBe("PARTIAL_IMPORT");
    expect((await cn.workspace.get()).state.scores[key].score).toBe(1_007_500);
    expect((await jp.workspace.get()).state.scores[key].score).toBe(1_006_000);
    jp.db.exec("DROP TRIGGER fail_commit");
    expect((await file(json)).status).toBe(200);
    for (const target of [cn, jp]) {
      expect((await target.workspace.get()).state.scores[key]).toMatchObject({
        score: 1_007_500, combo: "fc", source: "lxns", rating: calculateChartRating(1_007_500, target.charts.get(key)!.constant),
      });
    }
    const fromCn = JSON.parse((await post("/api/sources/lxns/sync")).text);
    expect(fromCn.report).toEqual(fromCn.regionReports.cn);
    expect(fromCn.workspace).toMatchObject(await cn.workspace.get());
    expect(calls).toBe(2);
    await manager.close();
  });

  it("binds and synchronizes a standalone JP manager against the JP catalog", async () => {
    const directory = await mkdtemp(join(tmpdir(), "machun-jp-lxns-http-"));
    directories.push(directory);
    const database = openLocalDatabase(directory);
    databases.push(database);
    const jpCatalog = loadLocalCatalog("jp");
    const cnKeys = new Set(loadLocalCatalog().charts.map(chartKey));
    const chart = jpCatalog.charts.find(item => !cnKeys.has(chartKey(item)) && item.constant !== null)!;
    const key = chartKey(chart);
    const charts = new Map(jpCatalog.charts.map(item => [chartKey(item), item]));
    const workspace = new WorkspaceRepository(database.db, charts, "jp");
    const token = "fixture-jp-lxns-token";
    const score = 1_006_000;
    const store = new SqliteSourceStore(database.db, directory);
    const lxns = new SourceManager({ store, charts, lxns: new LxnsProvider(async (url, init) => {
      expect(new Headers(init?.headers).get("X-User-Token")).toBe(token);
      const data = String(url).endsWith("/scores")
        ? [{ id: chart.id, level_index: DIFFICULTIES.indexOf(chart.difficulty), score }]
        : { friend_code: 20, name: "日服落雪玩家" };
      return Response.json({ success: true, data });
    }) });
    await lxns.initialize();
    const { send, manager } = await setup({ regions: { jp: () => ({ catalog: jpCatalog, workspace, manager: async () => lxns }) } });
    const request = (path: string, method: string, value: object = {}) => {
      const body = JSON.stringify(value);
      return send(`/api/sources/lxns/${path}?region=jp`, { method, headers: { ...writeHeaders, "Content-Length": String(body.length) }, body });
    };

    expect((await request("sync", "POST")).status).toBe(409);
    const bound = await request("bind", "POST", { token });
    expect(bound.status).toBe(200);
    expect(bound.text).not.toContain(token);
    expect(JSON.parse((await send("/api/sources?region=jp")).text).sources).toMatchObject([
      { source: "lxns", bound: true, identity: { id: "20", label: "日服落雪玩家" } },
    ]);
    const synced = await request("sync", "POST");
    expect(synced.status).toBe(200);
    expect(JSON.parse(synced.text).workspace.state.scores[key]).toMatchObject({
      source: "lxns", score, constant: chart.constant, rating: calculateChartRating(score, chart.constant),
    });
    expect(JSON.parse((await send("/api/workspace")).text).state.scores).toEqual({});
    expect((await request("binding", "DELETE")).status).toBe(200);
    expect((await store.load("lxns")).binding).toBeNull();
    expect((await workspace.get()).state.scores[key].score).toBe(score);
    expect(manager.bind).not.toHaveBeenCalled();
    expect(manager.sync).not.toHaveBeenCalled();
    expect(manager.unbind).not.toHaveBeenCalled();
  });

  it("limits API access to loopback hosts and preserves the dev proxy host", async () => {
    const { send, port } = await setup();
    for (const host of [`203.0.113.12:${port}`, `0.0.0.0:${port}`, "fake.localhost:4399"]) {
      expect((await send("/api/workspace", { headers: { Host: host, "X-Forwarded-Host": `127.0.0.1:${port}` } })).status).toBe(403);
    }
    expect((await send("/api/workspace", { headers: { Host: "127.0.0.1:4399" } })).status).toBe(200);
    expect((await send("/api/workspace", { headers: { "Sec-Fetch-Site": "cross-site" } })).status).toBe(403);
  });

  it("serves the app and safe status metadata", async () => {
    const { send, dist } = await setup();
    expect(await send("/")).toMatchObject({ status: 200, text: "<html>local app</html>" });
    const status = await send("/api/sources");
    expect(status.status).toBe(200);
    expect(status.headers["cache-control"]).toBe("no-store");
    expect(status.headers["access-control-allow-origin"]).toBeUndefined();
    const logo = await send("/assets/mate-logo.webp");
    expect(logo).toMatchObject({ status: 200, text: "webp-test-asset" });
    expect(logo.headers["content-type"]).toBe("image/webp");
    await writeFile(join(dist, "assets", "jacket.jpg"), "jpeg-test-asset");
    const jacket = await send("/assets/jacket.jpg");
    expect(jacket).toMatchObject({ status: 200, text: "jpeg-test-asset" });
    expect(jacket.headers["content-type"]).toBe("image/jpeg");
  });

  it("only exposes the preview index and the requested compressed chart bytes", async () => {
    const { send, port, dist } = await setup();
    const dir = join(dist, "chart-preview");
    const indexPath = "/chart-preview/index.json";
    const packPath = "/chart-preview/charts.bin";
    const missing = await send(indexPath);
    expect(missing.status).toBe(200);
    expect(JSON.parse(missing.text)).toEqual({ version: 1, entries: {} });
    expect((await send(packPath, { headers: { Range: "bytes=0-1" } })).status).toBe(404);
    await mkdir(dir);
    const first = gzipSync("first");
    const second = gzipSync("second");
    const size = first.length + second.length;
    const index = { version: 1, entries: { "1:MAS": [first.length, second.length] } };
    await writeFile(join(dir, "index.json"), JSON.stringify(index));
    await writeFile(join(dir, "charts.bin"), Buffer.concat([first, second]));
    await writeFile(join(dir, "audit.json"), "private");
    const manifest = await send(indexPath);
    expect(JSON.parse(manifest.text)).toEqual(index);
    expect(manifest.headers["cache-control"]).toBe("no-store");
    const response = await fetch(`http://127.0.0.1:${port}${packPath}`, {
      headers: { Range: `bytes=${first.length}-${size - 1}` },
    });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe(`bytes ${first.length}-${size - 1}/${size}`);
    expect(response.headers.get("content-length")).toBe(String(second.length));
    expect(response.headers.get("content-encoding")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(gunzipSync(Buffer.from(await response.arrayBuffer())).toString()).toBe("second");
    expect((await send("/chart-preview/audit.json")).status).toBe(404);
    expect((await send(indexPath, { headers: { "Sec-Fetch-Site": "cross-site" } })).status).toBe(403);
    expect((await send(packPath, { method: "POST" })).status).toBe(405);
    expect((await send(packPath)).status).toBe(416);
    for (const range of ["bytes=-1", "bytes=1-", "bytes=2-1", "bytes=0-2,4-6", `bytes=0-${size}`, "bytes=1-1.5"]) {
      expect(await send(packPath, { headers: { Range: range } })).toMatchObject({
        status: 416, text: "", headers: { "content-range": `bytes */${size}` },
      });
    }
    await writeFile(join(dir, "charts.bin"), Buffer.alloc(1024 * 1024 + 1));
    expect((await send(packPath, { headers: { Range: "bytes=0-1048576" } })).status).toBe(416);
  });

  it("serves bundled WebP jackets as read-only files without exposing the legacy cache or downloads", async () => {
    const root = await mkdtemp(join(tmpdir(), "machun-test-jackets-"));
    directories.push(root);
    const { send, dist } = await setup({ imageDirectories: { jackets: root } });
    const stem = "2652";
    const path = `/jackets/${stem}.webp`;
    await mkdir(join(dist, "image-packs"));
    await writeFile(join(dist, "image-packs", "jackets.zip"), "private archive");
    await writeFile(join(root, `${stem}.webp`), "webp-jacket");
    const legacy = join(dist, "..", "cover-cache", "jp");
    await mkdir(legacy, { recursive: true });
    await writeFile(join(legacy, "2652.jpg"), "legacy");

    expect(await send(path)).toMatchObject({
      status: 200, text: "webp-jacket",
      headers: { "content-type": "image/webp", "x-content-type-options": "nosniff" },
    });
    expect(await send(path, { method: "HEAD" })).toMatchObject({ status: 200, text: "" });
    const tag = (await send(path)).headers.etag as string;
    expect((await send(path, { headers: { "If-None-Match": tag } })).status).toBe(304);
    expect((await send(path, { method: "POST" })).status).toBe(405);
    expect((await send(path, { headers: { Origin: "https://example.org" } })).status).toBe(403);
    for (const url of ["/image-packs/jackets.zip", "/cover-cache/jp/2652.jpg", "/jackets/..%2F..%2Fcover-cache/jp/2652.jpg",
      "/api/covers/status", "/api/covers/cached", `/api/covers/${stem}.jpg`]) {
      expect((await send(url)).status).toBe(404);
    }
    expect((await send("/api/covers/download", { method: "POST", headers: writeHeaders, body: "{}" })).status).toBe(404);
  });

  it("rejects forged hosts, cross-site origins and simple form requests", async () => {
    const { send, manager } = await setup();
    expect((await send("/api/sources", { headers: { Host: "attacker.example" } })).status).toBe(403);
    expect((await send("/api/sources", { headers: { Origin: "https://attacker.example" } })).status).toBe(403);
    expect((await send("/api/sources/lxns/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status).toBe(403);
    expect((await send("/api/sources/lxns/sync", { method: "POST", headers: { ...writeHeaders, "Content-Type": "text/plain" }, body: "{}" })).status).toBe(415);
    expect(manager.sync).not.toHaveBeenCalled();
  });

  it("accepts same-origin writes, rejects arbitrary sources and invalid methods", async () => {
    const { send, manager, port } = await setup();
    expect((await send("/api/sources/lxns/sync", { method: "POST", headers: { ...writeHeaders, Origin: `http://127.0.0.1:${port}` }, body: "{}" })).status).toBe(200);
    expect(manager.sync).toHaveBeenCalledWith(expect.any(Function), "cn");
    expect(JSON.parse((await send("/api/sources")).text).sources.map((source: SourceConnection) => source.source)).toEqual(["lxns"]);
    for (const source of ["unknown", "rin", "munet", "otogame"]) {
      expect((await send(`/api/sources/${source}/sync`, { method: "POST", headers: writeHeaders, body: "{}" })).status).toBe(404);
    }
    expect((await send("/api/sources/lxns/sync")).status).toBe(405);
  });

  it("rejects removed score override options before contacting a source", async () => {
    const { send, manager } = await setup();
    for (const input of [
      { mergeOptions: { overwriteMunet: true } },
      { mergeOptions: { overwriteMunet: false } },
      { mergeOptions: {} },
      { overwriteMunet: true },
      { full: true },
    ]) {
      const response = await send("/api/sources/lxns/sync", { method: "POST", headers: writeHeaders, body: JSON.stringify(input) });
      expect(response.status).toBe(400);
      expect(JSON.parse(response.text).code).toBe("INVALID_REQUEST");
    }
    expect(manager.sync).not.toHaveBeenCalled();
  });

  it("rejects malformed and oversized JSON before running source operations", async () => {
    const { send, manager } = await setup();
    for (const content of ["not-json", "[]"]) {
      expect((await send("/api/sources/lxns/bind", { method: "POST", headers: writeHeaders, body: content })).status).toBe(400);
    }
    expect((await send("/api/sources/lxns/bind", { method: "POST", headers: writeHeaders, body: JSON.stringify({ token: "x".repeat(17_000) }) })).status).toBe(413);
    expect(manager.bind).not.toHaveBeenCalled();
  });

  it("cannot serve the credential vault, dotfiles or encoded parent traversal", async () => {
    const { send } = await setup();
    for (const path of ["/.machun.local/lxns.json", "/..%2f.machun.local/lxns.json", "/%2e%2e/.machun.local/lxns.json", "/.env"]) {
      const response = await send(path);
      expect(response.status).toBe(404);
      expect(response.text).not.toContain("secret-vault");
    }
  });

  it("returns controlled source errors but strips unexpected exception messages", async () => {
    const { send, manager } = await setup();
    vi.mocked(manager.sync).mockRejectedValueOnce(new Error("Authorization: private-token"));
    const failure = await send("/api/sources/lxns/sync", { method: "POST", headers: writeHeaders, body: "{}" });
    expect(failure.status).toBe(500);
    expect(failure.text).not.toContain("private-token");
    vi.mocked(manager.sync).mockRejectedValueOnce(new SyncError("AUTH_REQUIRED", "请重新登录", 401));
    expect((await send("/api/sources/lxns/sync", { method: "POST", headers: writeHeaders, body: "{}" })).status).toBe(401);
  });
});
