import type { PreviewChart } from "./chartPreview";

export interface ChartInterval {
  start: number;
  end: number;
  step: number;
  label: string;
  color: string;
}

const colors: Record<number, string> = {
  4: "#d1f58a", 8: "#65e4ff", 12: "#ffdc79", 16: "#c9acff", 24: "#ffa4d9", 32: "#74f5c8",
};

function intervalLabel(step: number, resolution: number) {
  let a = resolution, b = step;
  while (b) [a, b] = [b, a % b];
  return `${step / a}/${resolution / a}`;
}

// Prepared notes are tick-ordered. A chord is one onset, and releasing a
// ground hold/slide doesn't introduce another attack. AIR actions still count.
export function chartIntervals({ notes, resolution }: Pick<PreviewChart, "notes" | "resolution">): ChartInterval[] {
  const runs: ChartInterval[] = [];
  let previous: number | undefined;
  for (const { tick, kind, edge } of notes) {
    if (tick === previous || kind === "MINE" || (edge === "tail" && (kind === "SLIDE" || kind === "HOLD"))) continue;
    const start = previous;
    previous = tick;
    if (start === undefined || tick - start > resolution / 2) continue;
    const step = tick - start;
    const last = runs[runs.length - 1];
    if (last && last.end === start && last.step === step) {
      last.end = tick;
    } else {
      runs.push({ start, end: tick, step, label: intervalLabel(step, resolution), color: colors[resolution / step] ?? "#ffad87" });
    }
  }
  return runs;
}
