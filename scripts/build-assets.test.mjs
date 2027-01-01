import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { expect, it } from 'vitest';

it('ships the fonts, licenses and image packs without loose artwork or system files', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'machun-assets-'));
  try {
    const assets = join(root, 'src/assets');
    const fonts = join(assets, 'public/fonts');
    const packs = ['jackets.json', 'jackets.zip', 'trophies.json', 'trophies.zip'];
    await mkdir(fonts, { recursive: true });
    await mkdir(join(assets, 'public/jackets'));
    await mkdir(join(assets, 'image-packs'));
    await writeFile(join(root, 'index.html'), '<!doctype html><title>Assets</title>');
    for (const name of packs) await writeFile(join(assets, 'image-packs', name), name);
    for (const name of ['example.woff2', 'example-OFL.txt', '._example.woff2', 'Thumbs.db']) {
      await writeFile(join(fonts, name), name);
    }
    await writeFile(join(assets, 'public/.DS_Store'), 'metadata');
    await writeFile(join(assets, 'public/jackets/123.webp'), 'old artwork');

    await build({ root, configFile: resolve('vite.config.ts'), logLevel: 'silent' });
    const dist = join(root, 'dist');
    expect(await readdir(dist)).not.toContain('.DS_Store');
    expect(await readdir(dist)).not.toContain('jackets');
    expect((await readdir(join(dist, 'fonts'))).sort()).toEqual(['example-OFL.txt', 'example.woff2']);
    expect((await readdir(join(dist, 'image-packs'))).sort()).toEqual(packs);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
