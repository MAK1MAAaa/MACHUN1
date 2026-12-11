import { catalogCoverFilename } from "./catalogCoverFilename";

const bundledJackets = import.meta.glob<string>("../assets/chunithm-trophies/chunisupport-jackets/*.webp", {
  eager: true, import: "default", query: "?url",
});

export function coverImageUrl(remoteUrl: string, revision = 0): string | undefined {
  const jacket = /^https:\/\/image\.chunisupport\.net\/jackets\/chunithm\/([a-f0-9]{16}\.webp)$/.exec(remoteUrl)?.[1];
  if (jacket) return bundledJackets[`../assets/chunithm-trophies/chunisupport-jackets/${jacket}`];
  const filename = catalogCoverFilename(remoteUrl);
  if (filename) return `/api/covers/${filename}${revision ? `?v=${revision}` : ""}`;
}
