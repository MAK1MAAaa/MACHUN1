import { describe, expect, it } from "vitest";
import type { CatalogChart } from "../../types/catalog";
import type { SingleRating } from "../../types/score";
import { chartKey } from "../../core/catalog/chartKey";
import { buildTitleProgress, groupTitleChartsByLevel, groupTitleChartsByProgress } from "./titleProgress";

function chart(id: string, difficulty: CatalogChart["difficulty"], version = "X-VERSE"): CatalogChart {
  return {
    id, difficulty, version, title: `Song ${id}`, genre: "原创", level: "13", constant: 13,
    nickname: [], coverUrl: "https://example.test/cover.png", bpm: null,
    notes: { total: 0, tap: 0, hold: 0, slide: 0, air: 0, flick: 0 },
  };
}

function record(chart: CatalogChart, score: number, combo?: SingleRating["combo"]): SingleRating {
  const { id, title, difficulty, constant } = chart;
  return { id, title, difficulty, constant, score, rating: null, combo, source: "lxns", updatedAt: "2026-12-06T00:00:00Z" };
}

function scoreMap(...records: SingleRating[]) {
  return Object.fromEntries(records.map(score => [chartKey(score), score]));
}

describe("title progress", () => {
  it.each([
    ["SPIRIT", 975_000],
    ["TRIBUTE", 1_007_500],
  ] as const)("counts %s from its exact score threshold", (plate, minimum) => {
    const charts = [chart("1", "MAS"), chart("2", "MAS"), chart("3", "MAS")];
    const scores = scoreMap(record(charts[0], minimum), record(charts[1], minimum - 1));
    const progress = buildTitleProgress(charts, scores, "X-VERSE", plate);

    expect(progress.groups[0].entries.map(entry => entry.achieved)).toEqual([true, false, false]);
    expect(progress.groups[0].achieved).toBe(1);
    expect(progress.earned).toBe(false);
  });

  it("counts AJ and AJC for LEGEND and uses the combo marker even for a high score", () => {
    const charts = [chart("1", "MAS"), chart("2", "MAS"), chart("3", "MAS"), chart("4", "MAS")];
    const scores = scoreMap(
      record(charts[0], 1_006_700, "aj"), record(charts[1], 1_010_000, "ajc"),
      record(charts[2], 1_009_950, "fc"), record(charts[3], 1_009_900),
    );

    const progress = buildTitleProgress(charts, scores, "X-VERSE", "LEGEND");
    expect(progress.groups[0].entries.map(entry => entry.achieved)).toEqual([true, true, false, false]);
    expect(progress.groups[0].achieved).toBe(2);
  });

  it("requires the whole version across BAS through MAS and ignores ULT and other versions", () => {
    const basic = chart("1", "BAS");
    const master = chart("1", "MAS");
    const charts = [basic, master, chart("1", "ULT"), chart("2", "MAS", "VERSE")];
    const spirit = buildTitleProgress(charts, scoreMap(record(master, 975_000)), "X-VERSE", "SPIRIT");
    expect(spirit.groups.map(group => [group.difficulty, group.achieved, group.entries.length])).toEqual([
      ["MAS", 1, 1], ["BAS", 0, 1],
    ]);
    expect(spirit.earned).toBe(false);

    const all = scoreMap(record(master, 975_000), record(basic, 975_000));
    expect(buildTitleProgress(charts, all, "X-VERSE", "SPIRIT").earned).toBe(true);
    expect(buildTitleProgress(charts, all, "AIR", "SPIRIT")).toEqual({ groups: [], earned: false });
  });

  it("lists the closest scores first and unplayed charts by descending constant, with unknown constants last", () => {
    const charts = [14, 12, 13, 15, null, 14.2, 15.1, 14.2].map((constant, index) => ({
      ...chart(String(90001 + index), "MAS"), constant,
    }));
    const scores = scoreMap(
      record(charts[0], 1_005_000), record(charts[1], 1_007_499),
      record(charts[2], 1_007_500), record(charts[3], 0),
    );
    const { entries } = buildTitleProgress(charts, scores, "X-VERSE", "TRIBUTE").groups[0];
    const { remaining, unplayed, achieved } = groupTitleChartsByProgress(entries);
    expect(remaining.map(entry => entry.chart.id)).toEqual(["90002", "90001", "90004"]);
    expect(unplayed.map(entry => entry.chart.id)).toEqual(["90007", "90006", "90008", "90005"]);
    expect(achieved.map(entry => entry.chart.id)).toEqual(["90003"]);
    expect(entries.map(entry => entry.chart.id)).toEqual(charts.map(chart => chart.id));
  });

  it("keeps high scores without AJ in the played group for LEGEND", () => {
    const charts = [chart("1", "MAS"), chart("2", "MAS"), chart("3", "MAS")];
    const scores = scoreMap(record(charts[0], 1_009_990, "fc"), record(charts[1], 1_007_000, "aj"));
    const { entries } = buildTitleProgress(charts, scores, "X-VERSE", "LEGEND").groups[0];
    const { remaining, unplayed, achieved } = groupTitleChartsByProgress(entries);
    expect(remaining.map(entry => entry.chart.id)).toEqual(["1"]);
    expect(unplayed.map(entry => entry.chart.id)).toEqual(["3"]);
    expect(achieved.map(entry => entry.chart.id)).toEqual(["2"]);
  });

  it("groups the selected difficulty by displayed level and sorts each group by descending constant", () => {
    const charts = [
      { ...chart("90010", "MAS"), level: "15", constant: 15 },
      { ...chart("90004", "MAS"), level: "15+", constant: 15.6 },
      { ...chart("90002", "MAS"), level: "15", constant: 15 },
      { ...chart("90005", "MAS"), level: "15", constant: null },
      { ...chart("90003", "MAS"), level: "15", constant: 15.4 },
      { ...chart("90006", "MAS"), level: undefined, constant: 14.7 },
      { ...chart("90007", "MAS"), level: "9+", constant: 9.5 },
      { ...chart("90008", "MAS"), level: undefined, constant: null },
      { ...chart("90009", "EXP"), level: "14", constant: 14 },
    ];
    const scores = scoreMap(record(charts[2], 975_000));
    const group = buildTitleProgress(charts, scores, "X-VERSE", "SPIRIT").groups[0];
    expect(groupTitleChartsByLevel(group.entries).map(({ level, entries }) => [
      level, entries.map(entry => entry.chart.id), entries.filter(entry => entry.achieved).length,
    ])).toEqual([
      ["15+", ["90004"], 0], ["15", ["90003", "90002", "90010", "90005"], 1],
      ["14+", ["90006"], 0], ["9+", ["90007"], 0], [null, ["90008"], 0],
    ]);
  });
});
