import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { prepareImagePacks } from "./imagePacks";

const source = resolve("src/assets/image-packs");
let temporary: string;
beforeEach(() => { temporary = mkdtempSync(join(tmpdir(), "machun-images-")); });
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(temporary, { recursive: true, force: true });
});

describe("bundled image packs", () => {
  it("unpacks both real ZIPs, reuses complete folders and rebuilds missing artwork offline", () => {
    const first = prepareImagePacks(source, temporary);
    for (const name of ["jackets", "trophies"] as const) {
      const manifest = JSON.parse(readFileSync(join(source, name + ".json"), "utf8"));
      expect(readdirSync(first[name]!).sort()).toEqual(manifest.files.map((entry: {name: string}) => entry.name).sort());
    }
    const jacket = join(first.jackets!, "2652.webp");
    const image = readFileSync(jacket);
    expect(image.toString("ascii", 8, 12)).toBe("WEBP");
    const time = statSync(jacket).mtimeMs;
    const trophy = join(first.trophies!, "origin-spirit.webp");
    const plate = readFileSync(trophy);
    expect(prepareImagePacks(source, temporary)).toEqual(first);
    expect(statSync(jacket).mtimeMs).toBe(time);
    unlinkSync(trophy);
    expect(prepareImagePacks(source, temporary)).toEqual(first);
    expect(readFileSync(trophy)).toEqual(plate);
    writeFileSync(trophy, plate.subarray(0, 16));
    expect(prepareImagePacks(source, temporary)).toEqual(first);
    expect(readFileSync(trophy)).toEqual(plate);
    expect(statSync(jacket).mtimeMs).toBe(time);
  });

  it("rejects invalid paths, partial streams and mismatched archives without publishing a partial folder", () => {
    const archive = readFileSync(join(source, "trophies.zip"));
    const manifest = JSON.parse(readFileSync(join(source, "trophies.json"), "utf8"));
    expect(createHash("sha256").update(archive).digest("hex")).toBe(manifest.sha256);
    const entry = manifest.files[0];
    writeFileSync(join(temporary, "trophies.zip"), archive);
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    const directory = join(temporary, "cache");
    for (const invalid of [
      { ...manifest, sha256: "0".repeat(64) },
      { ...manifest, files: [entry, { ...entry, name: "../outside.webp" }] },
      { ...manifest, files: [entry, { ...entry, name: "bad.webp", length: 3 }] },
      { ...manifest, files: [{ ...entry, size: 2 ** 31 }] },
    ]) {
      writeFileSync(join(temporary, "trophies.json"), JSON.stringify(invalid));
      expect(prepareImagePacks(temporary, directory)).toEqual({});
    }
    expect(log).toHaveBeenCalled();
    expect(readdirSync(temporary, { recursive: true }).filter(name => String(name).endsWith(".webp"))).toEqual([]);
  });
});
