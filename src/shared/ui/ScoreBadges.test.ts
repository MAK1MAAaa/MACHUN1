import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CLEAR_LABELS } from "../../core/score/achievements";
import { scoreBadges } from "../../core/score/badges";
import type { ClearStatus } from "../../types/score";
import { ScoreBadges } from "./ScoreBadges";

describe("score badge palette", () => {
  it.each([
    [974_999, "AAA", "#f1f5f9"], [975_000, "S", "#f3e8ff"], [990_000, "S+", "#f3e8ff"],
    [1_000_000, "SS", "#e0e7ff"], [1_005_000, "SS+", "#e0f2fe"],
    [1_007_500, "SSS", "linear-gradient(110deg, #85dfff"], [1_009_000, "SSS+", "linear-gradient(110deg, #ffdf3d"],
  ] as const)("uses the constant table palette for %i (%s)", (score, grade, background) => {
    const html = renderToStaticMarkup(createElement(ScoreBadges, { record: { score } }));
    expect(html).toContain(`>${grade}</span>`);
    expect(html).toContain(`background:${background}`);
  });

  it("uses the same Rating gradients for matching grades and lamps", () => {
    const rainbow = scoreBadges({ score: 1_007_500 })[0].colors;
    const kiwami = scoreBadges({ score: 1_009_000 })[0].colors;
    expect(scoreBadges({ score: 0, combo: "fc" })[1].colors).toEqual(rainbow);
    expect(scoreBadges({ score: 0, clear: "absolute" })[1].colors).toEqual(rainbow);
    expect(scoreBadges({ score: 0, clear: "catastrophy" })[1].colors).toEqual(kiwami);
    for (const combo of ["aj", "ajc"] as const) {
      expect(scoreBadges({ score: 0, combo })[1].colors).toEqual(kiwami);
    }
    for (const clear of ["clear", "hard", "brave"] as const) {
      expect(scoreBadges({ score: 0, clear })[1].colors).toMatchObject({ background: "#ecfdf5", color: "#047857" });
    }
    expect(scoreBadges({ score: 0, clear: "failed" })[1].colors.background).toBe("#f1f5f9");
  });

  it("distinguishes a perfect SSS+ and AJC independently with sparkles", () => {
    expect(scoreBadges({ score: 1_009_999, combo: "ajc" }).map(badge => !!badge.sparkles)).toEqual([false, true]);
    expect(scoreBadges({ score: 1_010_000, combo: "aj" }).map(badge => !!badge.sparkles)).toEqual([true, false]);
    const html = renderToStaticMarkup(createElement(ScoreBadges, { record: { score: 1_010_000, combo: "ajc" } }));
    expect(html.match(/data-sparkles="true"/g)).toHaveLength(2);
  });
});

describe("score clear badges", () => {
  it.each(Object.keys(CLEAR_LABELS) as ClearStatus[])("displays explicit %s when no combo lamp exists", (clear) => {
    const html = renderToStaticMarkup(createElement(ScoreBadges, { record: { score: 1_000_000, clear } }));
    expect(html).toContain(`score-clear-${clear}`);
    expect(html).toContain(`>${CLEAR_LABELS[clear]}</span>`);
    expect(html).toContain(">SS</span>");
  });

  it("gives combo lamps precedence and omits full chain badges", () => {
    const record = { score: 1_009_000, combo: "aj", clear: "absolute", fullChain: "gold" } as const;
    const html = renderToStaticMarkup(createElement(ScoreBadges, { record }));
    expect(html).toContain("score-combo-aj");
    expect(html).not.toContain("score-clear-");
    expect(html).not.toContain("FCHAIN");
    expect(html).toContain(">SSS+</span>");
  });

  it("does not infer a clear lamp from an unmarked high score", () => {
    const html = renderToStaticMarkup(createElement(ScoreBadges, { record: { score: 1_009_000 } }));
    expect(html).not.toContain("score-clear-");
  });
});
