import jackets from "../../assets/image-packs/jackets.json";
import { describe, expect, it } from "vitest";
import { bundledCnCatalog, bundledJpCatalog } from "../../core/catalog";
import { coverImageUrl } from "./jackets";

describe("bundled jackets", () => {
  it("serves a single static WebP per song across both catalogs, including archived and official jackets", () => {
    const songs = new Map<string, string>();
    for (const chart of [...bundledJpCatalog, ...bundledCnCatalog]) {
      const existing = songs.get(chart.id);
      if (existing && existing !== chart.coverUrl) throw new Error("曲绘来源冲突 " + chart.id);
      songs.set(chart.id, chart.coverUrl);
    }
    expect([...songs.values()].map(coverImageUrl)).toEqual([...songs.keys()].map(id => "/jackets/" + id + ".webp"));
    expect(coverImageUrl(songs.get("2586")!)).toBe("/jackets/2586.webp");
    expect(coverImageUrl(songs.get("3189")!)).toBe("/jackets/3189.webp");
    expect(jackets.files.map(file => file.name).sort()).toEqual([...songs.keys()].map(id => id + ".webp").sort());
  });

  it("does not send unrecognized URLs to the network or the local image loader", () => {
    for (const url of ["", "https://assets2.lxns.net/chunithm/jacket/3.png", "https://example.com/0e32fa085f54f59c.jpg",
      "https://otoge-db.net/maimai/jacket/0e32fa085f54f59c.jpg", "https://otoge-db.net/chunithm/jacket/cover.png",
      "https://otoge-db.net/chunithm/jacket/0e32fa085f54f59c.jpg?v=2",
      "https://new.chunithm-net.com/chuni-mobile/html/mobile/img/0000000000000000.jpg",
      "https://new.chunithm-net.com/chuni-mobile/html/mobile/img/8c5b5ed7a627e35f.jpg?v=2",
      "https://image.chunisupport.net/jackets/chunithm/17909b3112f26d0a.webp"]) {
      expect(coverImageUrl(url)).toBeUndefined();
    }
  });
});
