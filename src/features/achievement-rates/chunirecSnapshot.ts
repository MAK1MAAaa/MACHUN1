import snapshot from "../../data/chunirec/rates.json";

export interface RateCounts {
  players: number;
  ssPlus: number;
  sss: number;
  sssPlus: number;
  aj: number;
}

export const rateSource = snapshot.source;
const charts: Record<string, number[]> = snapshot.charts;

export function rateCounts(key: string): RateCounts | undefined {
  if (!Object.prototype.hasOwnProperty.call(charts, key)) return undefined;
  const [players, ssPlus, sss, sssPlus, aj] = charts[key];
  return { players, ssPlus, sss, sssPlus, aj };
}
