import { describe, expect, it } from "vitest";
import { getOfficialTitlePreview } from "./titlePreviews";
import { TITLE_PLATES } from "./titleProgress";

describe("bundled title previews", () => {
  it.each([
    ["SPIRIT", "Spirit", 8754],
    ["TRIBUTE", "Tribute", 8755],
    ["LEGEND", "Legend", 8756],
  ] as const)("maps CHUNITHM %s to its official ORIGIN image", (plate, name, id) => {
    expect(getOfficialTitlePreview("CHUNITHM", plate)).toEqual({
      name: `${name} of ORIGIN`,
      url: `/src/assets/chunithm-trophies/trophy-${id}.png`,
    });
  });

  it("uses ORIGIN PLUS in the official name for PLUS", () => {
    expect(getOfficialTitlePreview("PLUS", "LEGEND")).toEqual({
      name: "Legend of ORIGIN PLUS",
      url: "/src/assets/chunithm-trophies/trophy-8759.png",
    });
  });

  it("uses the distinct image IDs listed for VERSE", () => {
    expect(getOfficialTitlePreview("VERSE", "TRIBUTE")).toEqual({
      name: "Tribute of VERSE",
      url: "/src/assets/chunithm-trophies/trophy-9706.png",
    });
  });

  it("omits a preview for X-VERSE when the official list has no matching title", () => {
    expect(getOfficialTitlePreview("X-VERSE", "LEGEND")).toBeUndefined();
  });

  it("bundles distinct images for all three tiers of each supported version", () => {
    const versions = [
      "CHUNITHM", "PLUS", "AIR", "AIR PLUS", "STAR", "STAR PLUS", "AMAZON", "AMAZON PLUS", "CRYSTAL",
      "CRYSTAL PLUS", "PARADISE", "PARADISE LOST", "NEW", "NEW PLUS", "SUN", "SUN PLUS",
      "LUMINOUS", "LUMINOUS PLUS", "VERSE",
    ];
    const urls = versions.flatMap(version => TITLE_PLATES.map(plate => {
      const url = getOfficialTitlePreview(version, plate)?.url;
      expect(url, `${version} ${plate}`).toMatch(/^\/src\/assets\/chunithm-trophies\/trophy-\d+\.png$/);
      return url;
    }));
    expect(new Set(urls).size).toBe(57);
  });
});
