import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
export const androidTarget = 'chrome80';

export async function buildAndroidPortal(directory) {
  await build({
    root,
    configFile: false,
    publicDir: false,
    build: {
      target: androidTarget,
      outDir: resolve(directory),
      emptyOutDir: false,
      lib: {
        entry: resolve(root, 'src/platform/native/jp/portalAdapter.ts'),
        name: 'MachunAndroidPortalAdapter',
        formats: ['iife'],
        fileName: () => 'portal-adapter.js',
      },
    },
  });
}
