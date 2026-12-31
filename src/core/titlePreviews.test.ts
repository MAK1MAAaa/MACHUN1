import { describe, expect, it } from "vitest";
import { formatVersionTitleName, getOfficialTitlePreview } from "./titlePreviews";
import { TITLE_PLATES } from "./titleProgress";

describe("bundled title previews", () => {
  it.each([
    ["CHUNITHM", "SPIRIT", "Spirit of ORIGIN", "origin-spirit"],
    ["PLUS", "LEGEND", "Legend of ORIGIN PLUS", "origin-plus-legend"],
    ["PARADISE LOST", "TRIBUTE", "Tribute of PARADISE LOST", "paradise-lost-tribute"],
    ["VERSE", "TRIBUTE", "Tribute of VERSE", "verse-tribute"],
    ["X-VERSE", "LEGEND", "Legend of X-VERSE", "x-verse-legend"],
    ["X-VERSE-X", "SPIRIT", "Spirit of X-VERSE-X", "x-verse-x-spirit"],
  ] as const)("maps %s %s to the named asset while preserving its display name", (version, plate, name, filename) => {
    expect(getOfficialTitlePreview(version, plate)).toEqual({
      name, url: `/trophies/${filename}.webp`,
    });
  });

  it("preserves the title text when no matching image is bundled", () => {
    expect(getOfficialTitlePreview("MATE PLUS", "SPIRIT")).toBeUndefined();
    expect(formatVersionTitleName("MATE PLUS", "SPIRIT")).toBe("Spirit of MATE PLUS");
  });

  it("bundles distinct images for all three tiers of each supported version", () => {
    const versions = [
      "CHUNITHM", "PLUS", "AIR", "AIR PLUS", "STAR", "STAR PLUS", "AMAZON", "AMAZON PLUS", "CRYSTAL",
      "CRYSTAL PLUS", "PARADISE", "PARADISE LOST", "NEW", "NEW PLUS", "SUN", "SUN PLUS",
      "LUMINOUS", "LUMINOUS PLUS", "VERSE", "X-VERSE", "X-VERSE-X",
    ];
    const urls = versions.flatMap(version => TITLE_PLATES.map(plate => {
      const url = getOfficialTitlePreview(version, plate)?.url;
      expect(url, `${version} ${plate}`).toMatch(/^\/trophies\/[a-z-]+-(spirit|tribute|legend)\.webp$/);
      return url;
    }));
    expect(new Set(urls).size).toBe(versions.length * TITLE_PLATES.length);
  });
});
