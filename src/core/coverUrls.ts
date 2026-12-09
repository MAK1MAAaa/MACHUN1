export function catalogCoverFilename(url: string): string | null {
  return /^https:\/\/otoge-db\.net\/chunithm\/jacket\/([A-Za-z0-9_-]+\.jpg)$/.exec(url)?.[1]
    ?? null;
}

export function coverImageUrl(remoteUrl: string, revision = 0): string | undefined {
  const filename = catalogCoverFilename(remoteUrl);
  if (filename) return `/api/covers/${filename}${revision ? `?v=${revision}` : ""}`;
}
