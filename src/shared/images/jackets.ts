import { bundledCnCatalog, bundledJpCatalog } from "../../core/catalog";

// Keep original source URLs in catalog snapshots and exported score data.
const jackets = new Map<string, string>();
for (const charts of [bundledJpCatalog, bundledCnCatalog]) {
  for (const { id, coverUrl } of charts) {
    if (coverUrl && !jackets.has(coverUrl)) jackets.set(coverUrl, `/jackets/${id}.webp`);
  }
}

export function coverImageUrl(source: string): string | undefined {
  return jackets.get(source);
}
