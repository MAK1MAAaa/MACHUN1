import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_WORKSPACE_REGION, type WorkspaceRegion } from "../src/core/regions";
import { localEnvironment, runtimeConfig } from "./config";
import { loadLocalCatalog, openLocalDatabase } from "./db/sqlite";
import { SqliteSourceStore } from "./db/sqliteSourceStore";
import { JpSourceStore } from "./db/jpSourceStore";
import { createAppServer } from "./http";
import { prepareImagePacks } from "./imagePacks";
import { JpSourceManager } from "./jpSourceManager";
import { SourceManager, safeError } from "./manager";
import { SyncError } from "./provider";
import { munetProvider } from "./providers/munet";
import { otogameProvider } from "./providers/otogame";
import { rinProvider } from "./providers/rin";
import { WorkspaceRepository } from "./workspace";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));

function openRegion(region: WorkspaceRegion, dataDirectory: string) {
  const catalog = loadLocalCatalog(region);
  const charts = new Map(catalog.charts.map(chart => [`${chart.id}:${chart.difficulty}`, chart]));
  const connection = openLocalDatabase(dataDirectory);
  const workspace = new WorkspaceRepository(connection.db, charts, region);
  const lxns = new SourceManager({ store: new SqliteSourceStore(connection.db, dataDirectory), charts, region });
  return { catalog, charts, connection, workspace, lxns };
}

function start() {
  const environment = localEnvironment(projectRoot);
  const { development, port, host, dataDirectory } = runtimeConfig(environment, projectRoot, process.argv);
  // Keep the original database and credential location for existing CN installations.
  const cn = openRegion(DEFAULT_WORKSPACE_REGION, dataDirectory);
  let jp: (ReturnType<typeof openRegion> & { sources: JpSourceManager }) | undefined;
  let jpInitialization: Promise<JpSourceManager> | undefined;
  const lxnsInitialization: Partial<Record<WorkspaceRegion, Promise<SourceManager>>> = {};
  let stopping = false;

  function loadLxnsManager(region: WorkspaceRegion, lxns: SourceManager) {
    if (stopping) throw new SyncError("SHUTTING_DOWN", "服务正在关闭。", 503);
    return lxnsInitialization[region] ??= lxns.initialize().then(() => lxns).catch(error => {
      delete lxnsInitialization[region];
      throw error;
    });
  }

  const server = createAppServer({
    imageDirectories: prepareImagePacks(
      resolve(projectRoot, development ? "src/assets" : "dist", "image-packs"),
      resolve(projectRoot, ".cache/images"),
    ),
    workspace: cn.workspace,
    catalog: cn.catalog,
    manager: () => loadLxnsManager(DEFAULT_WORKSPACE_REGION, cn.lxns),
    regions: {
      jp: () => {
        if (stopping) throw new SyncError("SHUTTING_DOWN", "服务正在关闭。", 503);
        if (!jp) {
          const directory = resolve(dataDirectory, "jp");
          const region = openRegion("jp", directory);
          jp = { ...region, sources: new JpSourceManager({
            store: new JpSourceStore(region.connection.db, directory),
            providers: { munet: munetProvider, rin: rinProvider, otogame: otogameProvider },
            charts: region.charts,
            getCheckpoint: () => region.workspace.getSyncHistory()?.otogame,
            mergeSync: result => region.workspace.mergeSync(result),
          }) };
        }
        const { catalog, workspace, lxns, sources: jpSources } = jp;
        return {
          catalog, workspace,
          manager: () => loadLxnsManager("jp", lxns),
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
    distDirectory: development ? undefined : resolve(projectRoot, "dist"),
    additionalOrigins: development ? ["http://127.0.0.1:4399", "http://localhost:4399"] : [],
  });

  async function stop() {
    if (stopping) return;
    stopping = true;
    const drained = new Promise<void>(resolve => server.close(() => resolve()));
    try {
      await Promise.all([...Object.values(lxnsInitialization), jpInitialization].map(task => task?.catch(() => undefined)));
      await Promise.all([cn.lxns.close(), jp?.lxns.close(), jp?.sources.close()]);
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
