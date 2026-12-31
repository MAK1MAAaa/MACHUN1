import { catalogCoverFilename } from "./catalogCoverFilename";

const jackets = import.meta.glob<string>("../assets/chunithm-jackets/*.jpg", {
  eager: true, query: "?url", import: "default",
});

export function bundledCoverUrl(url: string): string | undefined {
  const filename = /^https:\/\/new\.chunithm-net\.com\/chuni-mobile\/html\/mobile\/img\/([a-f0-9]{16}\.jpg)$/.exec(url)?.[1];
  return filename && jackets[`../assets/chunithm-jackets/${filename}`];
}

export function coverImageUrl(remoteUrl: string, revision = 0): string | undefined {
  const filename = catalogCoverFilename(remoteUrl);
  if (filename) return `/api/covers/${filename}${revision ? `?v=${revision}` : ""}`;
  return bundledCoverUrl(remoteUrl);
}
