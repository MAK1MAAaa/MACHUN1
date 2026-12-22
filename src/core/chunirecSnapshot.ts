import snapshot from "../data/chunirec-rates.json";

export interface RateCounts {
  players: number;
  ssPlus: number;
  sss: number;
  sssPlus: number;
  aj: number;
}

export const rateSource = snapshot.source;
const charts: Record<string, number[]> = snapshot.charts;
const noteTotals: Record<string, number[]> = snapshot.noteTotalsCNJP;

export function rateCounts(key: string): RateCounts | undefined {
  if (!Object.prototype.hasOwnProperty.call(charts, key)) return undefined;
  const [players, ssPlus, sss, sssPlus, aj] = charts[key];
  return { players, ssPlus, sss, sssPlus, aj };
}

export function noteDifference(key: string): readonly [number, number] | undefined {
  if (!Object.prototype.hasOwnProperty.call(noteTotals, key)) return undefined;
  const [cn, jp] = noteTotals[key];
  return [cn, jp];
}
