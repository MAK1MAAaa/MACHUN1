import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_WORKSPACE_REGION, type WorkspaceRegion } from "../src/core/regions";
import { localEnvironment, runtimeConfig } from "./config";
import { CoverCache } from "./coverCache";
import { loadLocalCatalog, openLocalDatabase } from "./db/sqlite";
import { SqliteSourceStore } from "./db/sqliteSourceStore";
import { JpSourceStore } from "./db/jpSourceStore";
import { createAppServer } from "./http";
import { JpSourceManager } from "./jpSourceManager";
import { SourceManager, safeError } from "./manager";
import { SyncError } from "./provider";
import { munetProvider } from "./providers/munet";
import { otogameProvider } from "./providers/otogame";
import { rinProvider } from "./providers/rin";
import { WorkspaceRepository } from "./workspace";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));

function openRegion(region: WorkspaceRegion, dataDirectory: string, coverDirectory: string) {
  const catalog = loadLocalCatalog(region);
  const charts = new Map(catalog.charts.map(chart => [`${chart.id}:${chart.difficulty}`, chart]));
  const covers = new CoverCache(coverDirectory, catalog.charts);
  const connection = openLocalDatabase(dataDirectory);
  const workspace = new WorkspaceRepository(connection.db, charts, region);
  return { catalog, charts, covers, connection, workspace };
}

function start() {
  const environment = localEnvironment(projectRoot);
  const { development, port, host, dataDirectory } = runtimeConfig(environment, projectRoot, process.argv);
  const coverDirectory = resolve(projectRoot, "cover-cache");
  // Keep the original database and credential location for existing CN installations.
  const cn = openRegion(DEFAULT_WORKSPACE_REGION, dataDirectory, coverDirectory);
  let jp: (ReturnType<typeof openRegion> & { sources: JpSourceManager }) | undefined;
  let jpInitialization: Promise<JpSourceManager> | undefined;
  const sources = new SourceManager({
    store: new SqliteSourceStore(cn.connection.db, dataDirectory),
  });
  let initialization: Promise<SourceManager> | undefined;
  let stopping = false;
  const server = createAppServer({
    workspace: cn.workspace,
    catalog: cn.catalog,
    covers: cn.covers,
    regions: {
      jp: () => {
        if (stopping) throw new SyncError("SHUTTING_DOWN", "服务正在关闭。", 503);
        if (!jp) {
          const directory = resolve(dataDirectory, "jp");
          const region = openRegion("jp", directory, resolve(coverDirectory, "jp"));
          jp = { ...region, sources: new JpSourceManager({
            store: new JpSourceStore(region.connection.db, directory),
            providers: { munet: munetProvider, rin: rinProvider, otogame: otogameProvider },
            charts: region.charts,
            mergeSync: result => region.workspace.mergeSync(result),
          }) };
        }
        const jpSources = jp.sources;
        return {
          ...jp,
          browserManager: () => {
            if (stopping) throw new SyncError("SHUTTING_DOWN", "服务正在关闭。", 503);
            jpInitialization ??= jpSources.initialize().then(() => jpSources).catch(error => {
              jpInitialization = undefined;
              throw error;
            });
            return jpInitialization;
          },
        };
      },
    },
    manager: () => {
      if (stopping) throw new SyncError("SHUTTING_DOWN", "服务正在关闭。", 503);
      initialization ??= sources.initialize().then(() => sources).catch(error => {
        initialization = undefined;
        throw error;
      });
      return initialization;
    },
    distDirectory: development ? undefined : resolve(projectRoot, "dist"),
    additionalOrigins: development ? ["http://127.0.0.1:4399", "http://localhost:4399"] : [],
  });

  async function stop() {
    if (stopping) return;
    stopping = true;
    const drained = new Promise<void>(resolve => server.close(() => resolve()));
    try {
      await Promise.all([cn.covers.close(), jp?.covers.close()]);
      await Promise.all([initialization?.catch(() => undefined), jpInitialization?.catch(() => undefined)]);
      await Promise.all([sources.close(), jp?.sources.close()]);
      await drained;
    } finally {
      jp?.connection.close();
      cn.connection.close();
    }
  }
  function shutdown() {
    void stop().catch(error => {
      console.error(safeError(error).message);
      process.exitCode = 1;
    });
  }
  server.on("error", (error: NodeJS.ErrnoException) => {
    console.error(error.code === "EADDRINUSE" ? `端口 ${port} 已被占用，请先关闭其他 MACHUN1 进程。` : "本地服务无法启动。");
    process.exitCode = 1;
    shutdown();
  });
  server.listen(port, host, () => {
    console.log(`MACHUN1 ${development ? "同步 API" : "工作台"} http://${host}:${port}`);
  });
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

try {
  start();
} catch (error) {
  console.error(safeError(error).message);
  process.exitCode = 1;
}
