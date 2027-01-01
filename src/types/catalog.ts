export const DIFFICULTIES = ["BAS", "ADV", "EXP", "MAS", "ULT"] as const;

export type Difficulty = (typeof DIFFICULTIES)[number];

export function isDifficulty(value: unknown): value is Difficulty {
  return DIFFICULTIES.some((difficulty) => difficulty === value);
}

export interface ChartNoteProfile {
  total: number;
  tap: number;
  hold: number;
  slide: number;
  air: number;
  flick: number;
}

export interface CatalogChart {
  id: string;
  title: string;
  difficulty: Difficulty;
  noteDesigner?: string;
  level?: string;
  constant: number | null;
  genre: string;
  version: string;
  nickname: string[];
  coverUrl: string;
  bpm: number | null;
  notes: ChartNoteProfile;
}

export type SongChartDetail = Pick<CatalogChart, "id" | "difficulty" | "level" | "constant" | "noteDesigner">
  & { notes?: CatalogChart["notes"] };

export interface CatalogSnapshot {
  date: string;
  version: string;
  charts: CatalogChart[];
  details: SongChartDetail[];
  gameVersion?: string;
  displayName?: string;
  releaseDates?: Record<string, string | null>;
}

export const TITLE_PLATES = ["SPIRIT", "TRIBUTE", "LEGEND"] as const;
export type TitlePlate = (typeof TITLE_PLATES)[number];
