import { describe, expect, it } from "vitest";
import jpCatalog from "../data/jp/catalog.json";
import jpSources from "../data/jp/catalog-sources.json";
import { catalogCoverFilename } from "./catalogCoverFilename";
import { coverImageUrl } from "./coverUrls";

describe("local cover URLs", () => {
  it("routes catalog JPEGs through the local cache and supports a fresh request after downloading", () => {
    const remote = "https://otoge-db.net/chunithm/jacket/ed92466dd6f9fe3c.jpg";
    expect(catalogCoverFilename(remote)).toBe("ed92466dd6f9fe3c.jpg");
    expect(coverImageUrl(remote)).toBe("/api/covers/ed92466dd6f9fe3c.jpg");
    expect(coverImageUrl(remote, 2)).toBe("/api/covers/ed92466dd6f9fe3c.jpg?v=2");
  });

  it("resolves bundled MATE PLUS jackets without sending them through the download cache", () => {
    const songs = new Set(jpSources.snapshotUpdate.bundledCoverSongIds);
    const coversBySong = new Map(jpCatalog.filter(chart => songs.has(chart.id)).map(chart => [chart.id, chart.coverUrl]));
    expect(coversBySong.size).toBe(songs.size);
    expect(coversBySong.size).toBeGreaterThan(0);
    for (const remote of coversBySong.values()) {
      const filename = new URL(remote).pathname.split("/").at(-1);
      expect(coverImageUrl(remote)).toBe(`/src/assets/chunithm-trophies/chunisupport-jackets/${filename}`);
      expect(catalogCoverFilename(remote)).toBeNull();
    }
  });

  it("ignores old LXNS jackets and unsupported cover sources and formats", () => {
    for (const url of ["", "https://assets2.lxns.net/chunithm/jacket/3.png", "https://example.com/art.jpg",
      "https://otoge-db.net/maimai/jacket/cover.jpg", "https://otoge-db.net/chunithm/jacket/cover.png",
      "https://otoge-db.net/chunithm/jacket/cover.jpg?v=2",
      "https://image.chunisupport.net/jackets/chunithm/0000000000000000.webp",
      "https://image.chunisupport.net/jackets/chunithm/17909b3112f26d0a.webp?v=2"]) {
      expect(catalogCoverFilename(url)).toBeNull();
      expect(coverImageUrl(url, 2)).toBeUndefined();
    }
  });
});
