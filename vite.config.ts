import { realpathSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizePath } from "vite";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { serveChartPreview } from "./server/chartPreviewAssets";
import { localEnvironment, PUBLIC_ASSET_DIRECTORY, runtimeConfig } from "./server/config";

const root = fileURLToPath(new URL(".", import.meta.url));
const chartDirectory = join(root, ".cache", "chart-preview");
const { port: apiPort, dataDirectory } = runtimeConfig(localEnvironment(root), root, ["--dev"]);
const privateDirectories = new Set([dataDirectory]);
try {
  privateDirectories.add(realpathSync(dataDirectory));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}
const privateFiles = [...privateDirectories].map(directory =>
  `${normalizePath(directory).replace(/[[\]{}()*?!+@]/g, "\\$&")}/**`);

export default defineConfig({
  publicDir: PUBLIC_ASSET_DIRECTORY,
  build: { copyPublicDir: false },
  plugins: [
    react(),
    {
      name: "bundled-assets",
      apply: "build",
      async generateBundle() {
        const { publicDir, root } = this.environment.config;
        // Keep /fonts/ stable without copying old jackets or Finder metadata into every client.
        for (const entry of await readdir(join(publicDir, "fonts"), { withFileTypes: true })) {
          if (!entry.isFile() || entry.name.startsWith(".") || !/(\.woff2|-OFL\.txt)$/.test(entry.name)) continue;
          const fileName = `fonts/${entry.name}`;
          this.emitFile({ type: "asset", fileName, source: await readFile(join(publicDir, fileName)) });
        }
        for (const name of ["jackets", "trophies"]) {
          for (const extension of ["zip", "json"]) {
            const fileName = `image-packs/${name}.${extension}`;
            this.emitFile({ type: "asset", fileName, source: await readFile(join(root, "src/assets", fileName)) });
          }
        }
      },
    },
    {
      name: "local-chart-preview",
      configureServer(server) {
        server.middlewares.use("/chart-preview", (request, response, next) => {
          const path = "/chart-preview" + request.url?.split("?")[0];
          void serveChartPreview(request, response, chartDirectory, path).catch(next);
        });
      },
      async generateBundle() {
        if (process.env.MACHUN_CHART_PREVIEW !== "1") return;
        for (const file of ["index.json", "charts.bin"]) {
          this.emitFile({ type: "asset", fileName: `chart-preview/${file}`, source: await readFile(join(chartDirectory, file)) });
        }
      },
    },
    {
      name: "preserve-entry-render-blocking",
      apply: "build",
      // Vite regenerates the entry tag without the render-blocking attribute from index.html.
      transformIndexHtml(html) {
        return html.replace('<script type="module" crossorigin', '<script type="module" blocking="render" crossorigin');
      },
    },
  ],
  optimizeDeps: {
    entries: ["index.html"],
  },
  server: {
    host: "127.0.0.1",
    port: 4399,
    strictPort: true,
    cors: false,
    fs: {
      deny: [
        ".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.machun.local/**", "**/cover-cache/**",
        "**/.cache/**", "**/filtered_music/**", "**/*.c2s", "**/chart-preview/**", "**/image-packs/*.zip", ...privateFiles,
      ],
    },
    proxy: {
      "/api": { target: `http://127.0.0.1:${apiPort}` },
      "/jackets/": { target: `http://127.0.0.1:${apiPort}` },
      "/trophies/": { target: `http://127.0.0.1:${apiPort}` },
    },
  },
  preview: {
    host: "127.0.0.1",
    port: 4400,
    strictPort: true,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "server/**/*.test.ts", "scripts/**/*.test.mjs"],
  },
});
