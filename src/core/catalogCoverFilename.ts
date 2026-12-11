export function catalogCoverFilename(url: string): string | null {
  return /^https:\/\/otoge-db\.net\/chunithm\/jacket\/([A-Za-z0-9_-]+\.jpg)$/.exec(url)?.[1]
    ?? null;
}
