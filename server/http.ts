import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { BROWSER_SOURCES, SYNC_SOURCE } from "../src/syncTypes";
import { DEFAULT_WORKSPACE_REGION, isWorkspaceRegion, type WorkspaceRegion } from "../src/core/regions";
import type { CoverCache } from "./coverCache";
import { serveChartPreview } from "./chartPreviewAssets";
import type { SourceManager } from "./manager";
import { safeError } from "./manager";
import type { JpSourceManager } from "./jpSourceManager";
import { portalSyncMode, SyncError } from "./provider";
import type { WorkspaceRepository } from "./workspace";
import type { CatalogSnapshot } from "../src/accountTypes";

export type HttpManager = Pick<SourceManager, "connections" | "bind" | "unbind" | "sync">;
export type HttpBrowserManager = Pick<JpSourceManager, "connections" | "bind" | "unbind" | "sync">;

interface RegionServices {
  manager?(): Promise<HttpManager>;
  browserManager?(): Promise<HttpBrowserManager>;
  workspace: Pick<WorkspaceRepository, "get" | "action" | "migrate" | "mergeSync">;
  catalog: CatalogSnapshot;
}

export interface HttpOptions extends RegionServices {
  covers?: Pick<CoverCache, "status" | "cachedSources" | "start" | "image">;
  regions?: Partial<Record<WorkspaceRegion, () => RegionServices>>;
  distDirectory?: string;
  additionalOrigins?: string[];
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  response.end(JSON.stringify(body));
}

async function body(request: IncomingMessage, limit = 16 * 1024): Promise<Record<string, unknown>> {
  if (request.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new SyncError("INVALID_REQUEST", "请求必须使用 JSON。", 415);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += Buffer.byteLength(chunk);
    if (size > limit) throw new SyncError("INVALID_REQUEST", "请求内容过大。", 413);
    chunks.push(Buffer.from(chunk));
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid");
    return parsed as Record<string, unknown>;
  } catch { throw new SyncError("INVALID_REQUEST", "JSON 请求无效。", 400); }
}

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2",
};

export function createAppServer(options: HttpOptions) {
  const server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      if (response.headersSent) { response.destroy(); return; }
      const safe = safeError(error);
      json(response, safe.status, { code: safe.code, error: safe.message });
    });
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const address = server.address();
    const port = address && typeof address === "object" ? address.port : 0;
    const allowedOrigins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`, ...(options.additionalOrigins ?? [])]);
    const allowedHosts = new Set([...allowedOrigins].map(origin => new URL(origin).host));
    if (!allowedHosts.has(request.headers.host ?? "")) throw new SyncError("FORBIDDEN", "不允许的访问地址。", 403);
    const origin = request.headers.origin;
    if (origin && !allowedOrigins.has(origin)) throw new SyncError("FORBIDDEN", "不允许跨站访问本地服务。", 403);
    const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
    const path = url.pathname;
    const method = request.method ?? "GET";
    if (path === '/healthz' && method === 'GET') { json(response, 200, { status: 'ok' }); return; }

    if (path.startsWith("/api/")) {
      if (request.headers["sec-fetch-site"] === "cross-site") throw new SyncError("FORBIDDEN", "不允许跨站访问本地服务。", 403);
      const [region = DEFAULT_WORKSPACE_REGION, duplicate] = url.searchParams.getAll("region");
      if (!isWorkspaceRegion(region) || duplicate !== undefined) throw new SyncError("INVALID_REQUEST", "区服参数无效。", 400);
      const write = () => {
        if (request.headers["x-machun-request"] !== "1") throw new SyncError("FORBIDDEN", "缺少本地请求标记。", 403);
      };
      if (path.startsWith("/api/covers/") && options.covers) {
        if (path === "/api/covers/status" || path === "/api/covers/cached") {
          if (method !== "GET") throw new SyncError("METHOD_NOT_ALLOWED", "不支持该请求方法。", 405);
          json(response, 200, path === "/api/covers/cached" ? await options.covers.cachedSources() : await options.covers.status());
          return;
        }
        if (path === "/api/covers/download") {
          if (method !== "POST") throw new SyncError("METHOD_NOT_ALLOWED", "不支持该请求方法。", 405);
          write();
          if (Object.keys(await body(request)).length) throw new SyncError("INVALID_REQUEST", "封面下载无需参数。", 400);
          const status = await options.covers.start();
          json(response, status.state === "downloading" ? 202 : 200, status);
          return;
        }
        const filename = /^\/api\/covers\/([A-Za-z0-9_-]+\.jpg)$/.exec(path)?.[1];
        if (!filename) throw new SyncError("NOT_FOUND", "封面不存在。", 404);
        if (method !== "GET" && method !== "HEAD") throw new SyncError("METHOD_NOT_ALLOWED", "不支持该请求方法。", 405);
        const data = await options.covers.image(filename);
        if (!data) throw new SyncError("NOT_FOUND", "封面不存在。", 404);
        response.writeHead(200, {
          "Content-Type": "image/jpeg", "Content-Length": data.length, "Cache-Control": "private, max-age=86400",
          "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
        });
        response.end(method === "HEAD" ? undefined : data);
        return;
      }
      const services = region === DEFAULT_WORKSPACE_REGION ? options : options.regions?.[region]?.();
      if (!services) throw new SyncError("NOT_FOUND", "区服不可用。", 404);
      if (path === "/api/catalog" && method === "GET") {
        json(response, 200, services.catalog);
        return;
      }
      if (path === "/api/workspace" && method === "GET") {
        json(response, 200, await services.workspace.get());
        return;
      }
      if ((path === "/api/workspace/actions" || path === "/api/workspace/migrate") && method === "POST") {
        write();
        const input = await body(request, 22 * 1024 * 1024);
        const result = path.endsWith("/migrate") ? await services.workspace.migrate(input) : await services.workspace.action(input);
        json(response, 200, result);
        return;
      }
      if (path === "/api/sources" && method === "GET") {
        const [browserManager, lxnsManager] = await Promise.all([
          region === "jp" ? services.browserManager?.() : undefined, services.manager?.(),
        ]);
        json(response, 200, { sources: [...(browserManager?.connections() ?? []), ...(lxnsManager?.connections() ?? [])] });
        return;
      }
      const match = /^\/api\/sources\/([^/]+)\/(bind|binding|sync)$/.exec(path);
      if (!match) throw new SyncError("NOT_FOUND", "接口不存在。", 404);
      const [, source, action] = match;
      const browserSource = region === "jp" ? BROWSER_SOURCES.find(item => item === source) : undefined;
      const lxnsManager = source === SYNC_SOURCE ? services.manager : undefined;
      const browserManager = browserSource ? services.browserManager : undefined;
      if (!lxnsManager && !browserManager) throw new SyncError("NOT_FOUND", "接口不存在。", 404);
      if ((action === "binding" && method !== "DELETE") || (action !== "binding" && method !== "POST")) {
        throw new SyncError("METHOD_NOT_ALLOWED", "不支持该请求方法。", 405);
      }
      write();
      const input = await body(request);
      if (browserSource && browserManager) {
        const mode = portalSyncMode(browserSource, action, input);
        const manager = await browserManager();
        if (action === "bind") {
          json(response, 202, { connection: await manager.bind(browserSource) });
        } else if (action === "binding") {
          json(response, 200, { connection: await manager.unbind(browserSource) });
        } else {
          json(response, 200, await manager.sync(browserSource, mode));
        }
        return;
      }
      if (!lxnsManager) throw new SyncError("NOT_FOUND", "接口不存在。", 404);
      const manager = await lxnsManager();
      if (action === "bind") {
        if (input.token !== undefined && typeof input.token !== "string") throw new SyncError("INVALID_REQUEST", "Token 格式无效。", 400);
        const connection = await manager.bind(input.token as string | undefined);
        json(response, 200, { connection });
      } else if (action === "binding") {
        json(response, 200, { connection: await manager.unbind() });
      } else {
        if (Object.keys(input).length > 0) {
          throw new SyncError("INVALID_REQUEST", "同步参数无效。", 400);
        }
        const result = await manager.sync();
        const workspace = await services.workspace.mergeSync(result);
        json(response, 200, { ...result, report: workspace.report ?? result.report, workspace });
      }
      return;
    }
    if (method !== "GET" && method !== "HEAD") throw new SyncError("METHOD_NOT_ALLOWED", "不支持该请求方法。", 405);
    if (!options.distDirectory) throw new SyncError("NOT_FOUND", "请在 http://127.0.0.1:4399 打开开发页面。", 404);
    let decoded: string;
    try { decoded = decodeURIComponent(path); } catch { throw new SyncError("NOT_FOUND", "文件不存在。", 404); }
    const root = resolve(options.distDirectory);
    const file = resolve(root, `.${decoded === "/" ? "/index.html" : decoded}`);
    if (!file.startsWith(`${root}${sep}`) || decoded.split("/").some((part) => part.startsWith("."))) {
      throw new SyncError("NOT_FOUND", "文件不存在。", 404);
    }
    if (/^\/+chart-preview(?:\/|$)/i.test(decoded)) {
      return serveChartPreview(request, response, resolve(root, "chart-preview"), decoded);
    }
    let data: Buffer;
    try {
      if (!(await stat(file)).isFile()) throw new Error("not file");
      data = await readFile(file);
    } catch { throw new SyncError("NOT_FOUND", "页面尚未构建或文件不存在，请运行 pnpm build。", 404); }
    response.writeHead(200, {
      "Content-Type": CONTENT_TYPES[extname(file)] ?? "application/octet-stream",
      "Content-Length": data.length,
      "Cache-Control": extname(file) === ".html" ? "no-store" : "public, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "frame-ancestors 'none'",
    });
    response.end(method === "HEAD" ? undefined : data);
  }
  return server;
}
