import { catalogCoverFilename } from "./catalogCoverFilename";

export function coverImageUrl(remoteUrl: string, revision = 0): string | undefined {
  const filename = catalogCoverFilename(remoteUrl);
  if (filename) return `/api/covers/${filename}${revision ? `?v=${revision}` : ""}`;
}
