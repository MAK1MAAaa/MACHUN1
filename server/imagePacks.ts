import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";

const patterns = { jackets: /^[0-9]+\.webp$/, trophies: /^[a-z0-9-]+\.webp$/ };
type Pack = keyof typeof patterns;
export type ImageDirectories = Partial<Record<Pack, string>>;

interface ImageIndex {
  sha256: string;
  files: { name: string; offset: number; length: number; size: number }[];
}

function isComplete(directory: string, files: ImageIndex["files"]): boolean {
  try {
    if (!lstatSync(directory).isDirectory()) return false;
    return files.every(({ name, size }) => {
      const stat = lstatSync(join(directory, name));
      return stat.isFile() && stat.size === size;
    });
  } catch {
    return false;
  }
}

function preparePack(pack: Pack, source: string, cache: string): string {
  const { sha256, files }: ImageIndex = JSON.parse(readFileSync(join(source, pack + ".json"), "utf8"));
  if (!/^[0-9a-f]{64}$/.test(sha256) || !Array.isArray(files) || !files.length || files.length > 10_000
    || files.some(file => !patterns[pack].test(file.name) || !Number.isSafeInteger(file.size) || file.size < 12 || file.size > 1_048_576)
    || new Set(files.map(file => file.name)).size !== files.length
    || files.reduce((total, file) => total + file.size, 0) > 128 * 1024 * 1024) {
    throw new Error("图片索引无效");
  }
  const folder = join(cache, pack);
  const directory = join(folder, sha256);
  if (isComplete(directory, files)) return directory;

  const archive = readFileSync(join(source, pack + ".zip"));
  if (createHash("sha256").update(archive).digest("hex") !== sha256) throw new Error("图片包校验失败");
  mkdirSync(folder, { recursive: true });
  const staging = mkdtempSync(join(folder, ".extract-"));
  try {
    // The index points directly to each ZIP entry's raw DEFLATE block.
    for (const { name, offset, length, size } of files) {
      if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length <= 0 || offset + length > archive.length) {
        throw new Error("图片索引越界");
      }
      const image = inflateRawSync(archive.subarray(offset, offset + length), { maxOutputLength: size });
      if (image.length !== size || image.toString("ascii", 0, 4) !== "RIFF" || image.toString("ascii", 8, 12) !== "WEBP") {
        throw new Error("图片格式无效");
      }
      writeFileSync(join(staging, name), image, { flag: "wx" });
    }
    // A development server and the workbench can start with the same cache.
    if (isComplete(directory, files)) return directory;
    rmSync(directory, { recursive: true, force: true });
    renameSync(staging, directory);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  return directory;
}

export function prepareImagePacks(source: string, cache: string): ImageDirectories {
  const directories: ImageDirectories = {};
  for (const name of ["jackets", "trophies"] as const) {
    try {
      directories[name] = preparePack(name, source, cache);
    } catch (error) {
      console.warn("无法解压图片包", name, error);
    }
  }
  return directories;
}
