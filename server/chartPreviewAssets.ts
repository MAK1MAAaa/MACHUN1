import { open, readFile, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";

const MAX_CHART_BYTES = 1024 * 1024;

// Only serve the index and a single bounded byte range, never the full archive or audit report.
export async function serveChartPreview(request: IncomingMessage, response: ServerResponse, directory: string, path: string) {
  const reply = (status: number, data?: Buffer) => {
    if (data) response.setHeader("Content-Length", data.length);
    response.writeHead(status);
    response.end(request.method === "HEAD" ? undefined : data);
  };
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  const { host, origin } = request.headers;
  if (!host || !/^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(host) ||
      (origin && origin !== `http://${host}`) || request.headers["sec-fetch-site"] === "cross-site") return reply(403);
  if (request.method !== "GET" && request.method !== "HEAD") return reply(405);
  const pack = join(directory, "charts.bin");
  try {
    if (path === "/chart-preview/index.json") {
      response.setHeader("Content-Type", "application/json; charset=utf-8");
      if (!(await stat(pack)).isFile()) return reply(404);
      return reply(200, await readFile(join(directory, "index.json")));
    }
    if (path !== "/chart-preview/charts.bin") return reply(404);
    const file = await open(pack, "r");
    try {
      const { size } = await file.stat();
      response.setHeader("Accept-Ranges", "bytes");
      const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? "");
      const start = Number(range?.[1]);
      const end = Number(range?.[2]);
      const length = end - start + 1;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end >= size ||
          length < 1 || length > MAX_CHART_BYTES) {
        response.setHeader("Content-Range", `bytes */${size}`);
        return reply(416);
      }
      const data = Buffer.alloc(length);
      if ((await file.read(data, 0, length, start)).bytesRead !== length) return reply(500);
      response.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
      response.setHeader("Content-Type", "application/octet-stream");
      return reply(206, data);
    } finally {
      await file.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    if (path === "/chart-preview/index.json") return reply(200, Buffer.from('{"version":1,"entries":{}}'));
    return reply(404);
  }
}
