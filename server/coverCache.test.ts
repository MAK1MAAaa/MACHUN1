import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CoverCache } from "./coverCache";

const directories: string[] = [];
const caches: CoverCache[] = [];
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9]);
const url = (filename: string) => `https://otoge-db.net/chunithm/jacket/${filename}`;

afterEach(async () => {
  await Promise.all(caches.splice(0).map(cache => cache.close()));
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

async function setup() {
  const directory = await mkdtemp(join(tmpdir(), "machun-covers-"));
  directories.push(directory);
  return join(directory, "cover-cache");
}

describe("cover cache", () => {
  it("skips verified jackets during bulk fill but repairs changed files", async () => {
    const directory = await setup();
    const fetcher = vi.fn<typeof fetch>(async () => new Response(jpeg));
    const cache = new CoverCache(directory, [{ id: "101", coverUrl: url("cover.jpg") }], fetcher);
    caches.push(cache);
    await cache.image("cover.jpg");
    const reads = vi.spyOn(cache, "image");
    await cache.start();
    await vi.waitFor(async () => expect(await cache.status()).toMatchObject({ state: "complete", cached: 1 }));
    expect(reads).not.toHaveBeenCalled();
    const local = join(directory, "101.jpg");
    await writeFile(local, "broken");
    await cache.start();
    await vi.waitFor(async () => expect(await cache.status()).toMatchObject({ state: "complete", cached: 1 }));
    expect(await readFile(local)).toEqual(Buffer.from(jpeg));
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("avoids repeatedly requesting a missing jacket, while still accepting a local replacement", async () => {
    const directory = await setup();
    const fetcher = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }));
    const cache = new CoverCache(directory, [{ id: "101", coverUrl: url("missing.jpg") }], fetcher);
    caches.push(cache);
    await expect(cache.image("missing.jpg")).rejects.toThrow();
    await expect(cache.image("missing.jpg")).rejects.toThrow();
    await cache.start();
    await vi.waitFor(async () => expect(await cache.status()).toMatchObject({ state: "complete", failed: 1 }));
    expect(fetcher).toHaveBeenCalledOnce();
    await writeFile(join(directory, "101.jpg"), jpeg);
    expect(await cache.image("missing.jpg")).toEqual(Buffer.from(jpeg));
    expect(await cache.status()).toMatchObject({ cached: 1, failed: 0 });
  });

  it("pauses a failing host after five consecutive errors, resetting the count on a valid image", async () => {
    const charts = Array.from({ length: 8 }, (_, i) => ({ id: String(i), coverUrl: url(`${i}-track.jpg`) }));
    let calls = 0;
    const cache = new CoverCache(await setup(), charts, async () => {
      if (++calls === 2) return new Response(jpeg);
      if (calls % 2) throw new Error("offline");
      return new Response("temporary failure", { status: 503 });
    });
    caches.push(cache);
    await cache.start();
    await vi.waitFor(async () => {
      const status = await cache.status();
      expect(status).toMatchObject({ state: "downloading", cached: 1, failed: 6 });
      expect(status.retryAt).toBeGreaterThan(Date.now() + 58_000);
    }, { timeout: 4000 });
    await new Promise(resolve => setTimeout(resolve, 400));
    expect(calls).toBe(7);
    await cache.close();
  });

  it("limits all foreground and batch misses together to two in flight and three starts per second", async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const charts = [1, 2, 3, 4].map(id => ({ id: String(id), coverUrl: url(`track${id}.jpg`) }));
    const starts: number[] = [];
    let active = 0, peak = 0;
    const cache = new CoverCache(await setup(), charts, async () => {
      starts.push(Date.now());
      peak = Math.max(peak, ++active);
      await gate;
      active--;
      return new Response(jpeg);
    });
    caches.push(cache);
    const preview = cache.image("track3.jpg");
    const exported = cache.image("track4.jpg");
    await cache.start();
    try {
      await vi.waitFor(() => expect(starts).toHaveLength(2));
      await new Promise(resolve => setTimeout(resolve, 400));
      expect(starts).toHaveLength(2);
    } finally { release(); }
    await Promise.all([preview, exported]);
    await vi.waitFor(async () => expect(await cache.status()).toMatchObject({ state: "complete", cached: 4 }));
    expect(peak).toBe(2);
    expect(starts).toHaveLength(4);
    expect(starts.slice(1).every((at, index) => at - starts[index] >= 340)).toBe(true);
  });

  it("pauses the entire host on 429, keeps local reads available and resumes the same image", async () => {
    const directory = await setup();
    await mkdir(directory);
    await writeFile(join(directory, "3.jpg"), jpeg);
    const charts = [1, 2, 3].map(id => ({ id: String(id), coverUrl: url(`track${id}.jpg`) }));
    const starts: number[] = [];
    const fetcher = vi.fn<typeof fetch>(async () => {
      starts.push(Date.now());
      return starts.length === 1 ? new Response("", { status: 429, headers: { "Retry-After": "1" } }) : new Response(jpeg);
    });
    const cache = new CoverCache(directory, charts, fetcher);
    caches.push(cache);
    const first = cache.image("track1.jpg");
    await vi.waitFor(async () => expect((await cache.status()).retryAt).toBeGreaterThanOrEqual(starts[0] + 1000));
    const deadline = (await cache.status()).retryAt!;
    await cache.start();
    await expect(cache.image("track3.jpg")).resolves.toEqual(Buffer.from(jpeg));
    expect(fetcher).toHaveBeenCalledOnce();
    await Promise.all([first, cache.image("track2.jpg")]);
    expect(starts).toHaveLength(3);
    expect(starts.slice(1).every(at => at >= deadline)).toBe(true);
    await vi.waitFor(async () => expect(await cache.status()).toEqual({ state: "complete", total: 3, cached: 3, failed: 0 }));
  });

  it.each([null, "broken", new Date(Date.now() + 120_000).toUTCString()])(
    "honors Retry-After %s, uses a safe fallback and interrupts the wait on close", async header => {
      const cache = new CoverCache(await setup(), [{ id: "1", coverUrl: url("track.jpg") }], async () =>
        new Response("", { status: 429, headers: header ? { "Retry-After": header } : undefined }));
      caches.push(cache);
      const before = Date.now();
      await cache.start();
      await vi.waitFor(async () => {
        const until = (await cache.status()).retryAt;
        if (header?.endsWith("GMT")) expect(until).toBe(Date.parse(header));
        else expect(until).toBeGreaterThanOrEqual(before + 60_000);
      });
      await cache.close();
    });

  it("joins preview, export and batch reads in flight and retries cleanly after a failure", async () => {
    const directory = await setup();
    let release!: (value: Response) => void;
    const gate = new Promise<Response>(resolve => { release = resolve; });
    const fetcher = vi.fn<typeof fetch>().mockImplementationOnce(() => gate)
      .mockImplementation(async () => new Response(jpeg));
    const charts = [{ id: "111", coverUrl: url("shared.jpg") }, { id: "112", coverUrl: url("shared.jpg") }];
    const cache = new CoverCache(directory, charts, fetcher);
    caches.push(cache);
    const preview = cache.image("shared.jpg");
    const exported = cache.image("shared.jpg");
    await cache.start();
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    release(new Response("not a JPEG"));
    await expect(preview).rejects.toThrow();
    await expect(exported).rejects.toThrow();
    await vi.waitFor(async () => expect(await cache.status()).toMatchObject({ state: "complete", failed: 2 }));
    expect(fetcher).toHaveBeenCalledOnce();
    const [a, b] = await Promise.all([cache.image("shared.jpg"), cache.image("shared.jpg")]);
    expect(a).toEqual(Buffer.from(jpeg));
    expect(b).toEqual(a);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(await cache.status()).toMatchObject({ cached: 2, failed: 0 });
    const restarted = new CoverCache(directory, charts, fetcher);
    caches.push(restarted);
    await expect(restarted.image("shared.jpg")).resolves.toEqual(a);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("stores one file per song ID and shares requests for duplicate source URLs", async () => {
    const directory = await setup();
    const charts = [
      { id: "101", coverUrl: url("cached.jpg") }, { id: "101", coverUrl: url("cached.jpg") },
      { id: "102", coverUrl: url("download.jpg") }, { id: "103", coverUrl: url("retry.jpg") },
      { id: "104", coverUrl: url("download.jpg") },
      { id: "105", coverUrl: "https://example.test/ignored.jpg" },
      { id: "../106", coverUrl: url("invalid-id.jpg") },
    ];
    await mkdir(directory);
    await writeFile(join(directory, "101.jpg"), jpeg);
    let retryAvailable = false;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const fetcher = vi.fn<typeof fetch>(async request => {
      await gate;
      if (!retryAvailable && request === url("retry.jpg")) return new Response("<html>temporary failure</html>");
      return new Response(jpeg);
    });
    const cache = new CoverCache(directory, charts, fetcher);
    caches.push(cache);
    expect(await cache.status()).toEqual({ state: "idle", total: 4, cached: 1, failed: 0 });
    expect(await cache.lookup("cached.jpg")).toEqual({ url: url("cached.jpg"), data: Buffer.from(jpeg) });
    expect(await cache.lookup("download.jpg")).toEqual({ url: url("download.jpg"), data: null });
    expect(await cache.lookup("ignored.jpg")).toBeUndefined();
    expect(await cache.lookup("invalid-id.jpg")).toBeUndefined();
    try {
      expect(await cache.start()).toMatchObject({ state: "downloading", cached: 1 });
      expect(await cache.start()).toMatchObject({ state: "downloading", cached: 1 });
    } finally {
      release();
    }
    await vi.waitFor(async () => expect(await cache.status()).toEqual({ state: "complete", total: 4, cached: 3, failed: 1 }));
    expect(fetcher.mock.calls.map(([request]) => request).sort()).toEqual([url("download.jpg"), url("retry.jpg")]);
    expect(await readFile(join(directory, "102.jpg"))).toEqual(Buffer.from(jpeg));
    expect(await readFile(join(directory, "104.jpg"))).toEqual(Buffer.from(jpeg));
    expect((await readdir(directory)).sort()).toEqual(["101.jpg", "102.jpg", "104.jpg"]);

    retryAvailable = true;
    await cache.start();
    await vi.waitFor(async () => expect(await cache.status()).toEqual({ state: "complete", total: 4, cached: 4, failed: 0 }));
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher.mock.calls.at(-1)?.[0]).toBe(url("retry.jpg"));
    const restarted = new CoverCache(directory, charts, fetcher);
    caches.push(restarted);
    expect(await restarted.status()).toEqual({ state: "idle", total: 4, cached: 4, failed: 0 });
  });

  it("migrates valid legacy covers, preserves conflicting ID files, and skips unrelated or invalid files", async () => {
    const directory = await setup();
    await mkdir(directory);
    const custom = Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xd9]);
    await Promise.all([
      writeFile(join(directory, "legacy.jpg"), jpeg),
      writeFile(join(directory, "206.jpg"), jpeg),
      writeFile(join(directory, "conflict.jpg"), jpeg),
      writeFile(join(directory, "207.jpg"), custom),
      writeFile(join(directory, "broken.jpg"), "not a JPEG"),
      writeFile(join(directory, "unrelated.jpg"), jpeg),
    ]);
    await symlink(join(directory, "unrelated.jpg"), join(directory, "linked.jpg"));
    const fetcher = vi.fn<typeof fetch>();
    const cache = new CoverCache(directory, [
      { id: "205", coverUrl: url("legacy.jpg") }, { id: "206", coverUrl: url("legacy.jpg") },
      { id: "207", coverUrl: url("conflict.jpg") }, { id: "208", coverUrl: url("broken.jpg") },
      { id: "209", coverUrl: url("linked.jpg") },
    ], fetcher);
    caches.push(cache);
    expect(await cache.status()).toEqual({ state: "idle", total: 5, cached: 3, failed: 0 });
    expect(await cache.lookup("legacy.jpg")).toEqual({ url: url("legacy.jpg"), data: Buffer.from(jpeg) });
    expect(await cache.lookup("conflict.jpg")).toEqual({ url: url("conflict.jpg"), data: Buffer.from(custom) });
    expect(await cache.lookup("broken.jpg")).toEqual({ url: url("broken.jpg"), data: null });
    expect(await cache.lookup("linked.jpg")).toEqual({ url: url("linked.jpg"), data: null });
    expect(await readFile(join(directory, "205.jpg"))).toEqual(Buffer.from(jpeg));
    expect((await readdir(directory)).sort()).toEqual(["205.jpg", "206.jpg", "207.jpg", "broken.jpg", "conflict.jpg", "linked.jpg", "unrelated.jpg"]);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("falls back from invalid files and leaves oversized downloads outside the cache", async () => {
    const directory = await setup();
    await mkdir(directory);
    await writeFile(join(directory, "301.jpg"), "not a JPEG");
    const fetcher = vi.fn<typeof fetch>(async () => new Response(jpeg, { headers: { "Content-Length": "6000000" } }));
    const cache = new CoverCache(directory, [{ id: "301", coverUrl: url("bad.jpg") }], fetcher);
    caches.push(cache);
    expect(await cache.lookup("bad.jpg")).toEqual({ url: url("bad.jpg"), data: null });
    await cache.start();
    await vi.waitFor(async () => expect(await cache.status()).toEqual({ state: "complete", total: 1, cached: 0, failed: 1 }));
    expect(await cache.lookup("bad.jpg")).toEqual({ url: url("bad.jpg"), data: null });
    expect(fetcher.mock.calls[0][1]).toMatchObject({ redirect: "error" });
    expect(await readdir(directory)).toEqual(["301.jpg"]);
  });

  it("skips LXNS jackets and rejects PNG data received for a JPEG", async () => {
    const directory = await setup();
    const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XzesAAAAASUVORK5CYII=", "base64"));
    const wrongFormatUrl = url("wrong-format.jpg");
    await mkdir(directory);
    await writeFile(join(directory, "3.png"), png);
    const fetcher = vi.fn<typeof fetch>(async () => new Response(png));
    const cache = new CoverCache(directory, [
      { id: "3", coverUrl: "https://assets2.lxns.net/chunithm/jacket/3.png" },
      { id: "5", coverUrl: wrongFormatUrl },
    ], fetcher);
    caches.push(cache);

    expect(await cache.lookup("3.png")).toBeUndefined();
    await cache.start();
    await vi.waitFor(async () => expect(await cache.status()).toEqual({ state: "complete", total: 1, cached: 0, failed: 1 }));
    expect(fetcher.mock.calls.map(([request]) => request)).toEqual([wrongFormatUrl]);
    expect(await readdir(directory)).toEqual(["3.png"]);
    expect(await cache.lookup("wrong-format.jpg")).toEqual({ url: wrongFormatUrl, data: null });
  });

  it("falls back to the original cover when the cache directory is a symlink", async () => {
    const directory = await setup();
    const redirectedDirectory = await setup();
    await mkdir(redirectedDirectory);
    await writeFile(join(redirectedDirectory, "cover.jpg"), jpeg);
    await symlink(redirectedDirectory, directory, "dir");
    const fetcher = vi.fn<typeof fetch>();
    const cache = new CoverCache(directory, [{ id: "401", coverUrl: url("cover.jpg") }], fetcher);
    caches.push(cache);
    expect(await cache.status()).toEqual({ state: "idle", total: 1, cached: 0, failed: 0 });
    expect(await cache.lookup("cover.jpg")).toEqual({ url: url("cover.jpg"), data: null });
    await cache.start();
    await vi.waitFor(async () => expect(await cache.status()).toEqual({ state: "complete", total: 1, cached: 0, failed: 1 }));
    expect(fetcher).not.toHaveBeenCalled();
    expect(await readdir(redirectedDirectory)).toEqual(["cover.jpg"]);
  });
});
