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

  it("uses a single local jacket per MATE PLUS song and keeps bundled images out of the download cache", () => {
    const ids = new Set(jpCatalog.filter(chart => chart.version === "MATE PLUS").map(chart => chart.id));
    const bundled = new Set(jpSources.bundledCoverSource.songIds);
    expect([...bundled].sort()).toEqual(["3117", "3118", "3189"]);
    for (const id of ids) {
      const urls = new Set(jpCatalog.filter(chart => chart.id === id).map(chart => chart.coverUrl));
      expect(urls.size).toBe(1);
      const [url] = urls;
      if (bundled.has(id)) {
        const file = new URL(url).pathname.split("/").at(-1);
        expect(coverImageUrl(url, 2)).toBe(`/src/assets/chunithm-jackets/${file}`);
        expect(catalogCoverFilename(url)).toBeNull();
        continue;
      }
      const filename = catalogCoverFilename(url);
      expect(filename).toMatch(/^[a-f0-9]{16}\.jpg$/);
      expect(coverImageUrl(url)).toBe(`/api/covers/${filename}`);
    }
  });

  it("ignores old LXNS jackets and unsupported cover sources and formats", () => {
    for (const url of ["", "https://assets2.lxns.net/chunithm/jacket/3.png", "https://example.com/art.jpg",
      "https://otoge-db.net/maimai/jacket/cover.jpg", "https://otoge-db.net/chunithm/jacket/cover.png",
      "https://otoge-db.net/chunithm/jacket/cover.jpg?v=2",
      "https://new.chunithm-net.com/chuni-mobile/html/mobile/img/0000000000000000.jpg",
      "https://new.chunithm-net.com/chuni-mobile/html/mobile/img/8c5b5ed7a627e35f.jpg?v=2",
      "https://image.chunisupport.net/jackets/chunithm/17909b3112f26d0a.webp",
      "https://image.chunisupport.net/jackets/chunithm/17909b3112f26d0a.webp?v=2"]) {
      expect(catalogCoverFilename(url)).toBeNull();
      expect(coverImageUrl(url, 2)).toBeUndefined();
    }
  });
});
