import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));

export async function buildIosPortal(directory) {
  await build({
    root,
    configFile: false,
    publicDir: false,
    build: {
      target: 'ios17',
      outDir: resolve(directory),
      emptyOutDir: false,
      lib: {
        entry: resolve(root, 'src/core/regions/jp/iosPortalAdapter.ts'),
        name: 'MachunIosPortalAdapter',
        formats: ['iife'],
        fileName: () => 'portal-adapter.js',
      },
    },
  });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const directory = process.argv[2];
  if (!directory) throw new Error('用法：node scripts/build-ios-portal.mjs <www 目录>');
  await buildIosPortal(directory);
}
