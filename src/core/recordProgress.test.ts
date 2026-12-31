import { describe, expect, it } from "vitest";
import { recordProgress } from "./recordProgress";

describe("expanded record progress", () => {
  it("uses the 1,000,000 to 1,010,000 scale and the next grade's actual Rating increase", () => {
    const goal = recordProgress(1_007_805, 15.1);
    expect(goal.percent).toBeCloseTo(78.05);
    expect(goal.marks).toEqual([
      { grade: "SS+", percent: 50 }, { grade: "SSS", percent: 75 }, { grade: "SSS+", percent: 90 },
    ]);
    expect(goal.next).toEqual({ grade: "SSS+", points: 1_195, gain: "0.1195" });
  });

  it.each([
    [0, "C", 500_000], [599_999, "B", 1], [700_000, "BBB", 100_000],
    [900_000, "AA", 25_000], [949_999, "AAA", 1], [950_000, "S", 25_000],
    [975_000, "S+", 15_000], [999_999, "SS", 1], [1_000_000, "SS+", 5_000],
    [1_005_000, "SSS", 2_500], [1_007_500, "SSS+", 1_500],
  ] as const)("chooses the next grade at %i even when the constant is unknown", (score, grade, points) => {
    const goal = recordProgress(score, null);
    expect(goal.next).toEqual({ grade, points, gain: null });
    expect(goal.percent).toBeGreaterThanOrEqual(0);
    expect(goal.percent).toBeLessThan(100);
  });

  it("does not imply further Rating gains after SSS+", () => {
    expect(recordProgress(1_009_000, 15.1).next).toBeNull();
    expect(recordProgress(1_010_000, 15.1)).toMatchObject({ next: null, percent: 100 });
  });
});
