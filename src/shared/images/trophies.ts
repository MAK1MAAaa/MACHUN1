import trophies from "../../assets/image-packs/trophies.json";
import type { TitlePlate } from "../../types/catalog";

const previewFiles = new Set(trophies.files.map(file => file.name));

function titleVersionName(version: string): string {
  return version === "CHUNITHM" ? "ORIGIN" : version === "PLUS" ? "ORIGIN PLUS" : version;
}

export function formatVersionTitleName(version: string, plate: TitlePlate): string {
  return `${plate[0]}${plate.slice(1).toLowerCase()} of ${titleVersionName(version)}`;
}

export function getOfficialTitlePreview(version: string, plate: TitlePlate): { name: string; url: string } | undefined {
  const versionSlug = titleVersionName(version).toLowerCase().replace(/ /g, "-");
  const filename = `${versionSlug}-${plate.toLowerCase()}.webp`;
  if (!previewFiles.has(filename)) return undefined;
  return { name: formatVersionTitleName(version, plate), url: `/trophies/${filename}` };
}
