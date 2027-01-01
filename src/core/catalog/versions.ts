// Catalog version names follow Japanese release chronology, including major revisions.
export const GAME_VERSION_ORDER = [
  "CHUNITHM", "PLUS", "AIR", "AIR PLUS", "STAR", "STAR PLUS",
  "AMAZON", "AMAZON PLUS", "CRYSTAL", "CRYSTAL PLUS", "PARADISE", "PARADISE LOST",
  "NEW", "NEW PLUS", "SUN", "SUN PLUS", "LUMINOUS", "LUMINOUS PLUS",
  "VERSE", "X-VERSE", "X-VERSE-X", "MATE", "MATE PLUS",
] as const;
const gameVersionRanks = new Map<string, number>(GAME_VERSION_ORDER.map((version, index) => [version, index]));

export function compareGameVersions(left: string, right: string): number {
  const leftRank = gameVersionRanks.get(left.normalize("NFKC").trim().toUpperCase()) ?? GAME_VERSION_ORDER.length;
  const rightRank = gameVersionRanks.get(right.normalize("NFKC").trim().toUpperCase()) ?? GAME_VERSION_ORDER.length;
  return leftRank - rightRank
    || left.localeCompare(right, "en")
    || (left < right ? -1 : left > right ? 1 : 0);
}
