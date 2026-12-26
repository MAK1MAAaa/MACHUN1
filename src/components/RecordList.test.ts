import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { chartKey } from "../core/b30";
import { catalog } from "../core/catalog";
import { calculateRating } from "../core/rating";
import type { SingleRating } from "../types";
import { RecordList } from "./RecordList";

const chart = catalog.find(item => item.difficulty === "MAS" && item.constant === 15)!;

function render(score: number | undefined, jp = false) {
  const record: SingleRating | undefined = score === undefined ? undefined : {
    id: chart.id, title: chart.title, difficulty: chart.difficulty, constant: chart.constant,
    score, rating: calculateRating(score, 15), combo: "fc", source: "manual", updatedAt: "2026-12-26T00:00:00Z",
  };
  return renderToStaticMarkup(createElement(RecordList, {
    rows: [{ chart, record }], selected: chartKey(chart), showSource: jp, disabled: false,
    actions: jp ? { edit: vi.fn(), remove: vi.fn() } : undefined,
    onToggle: vi.fn(), onOpenSong: vi.fn(), onTolerance: vi.fn(),
  }));
}

describe("record list", () => {
  it("names the song and shows the points and Rating left before the next grade", () => {
    const html = render(1_008_000);
    expect(html).toContain("再加 <b>1,000</b> 分到 SSS+");
    expect(html).toContain('class="record-next-gain">+0.1000</b>');
    expect(html).toContain("SSS FC");
    expect(html).not.toContain("手动");
    expect(html).not.toContain("修改分数");
  });

  it("labels the source and offers score editing for JP", () => {
    const html = render(1_010_000, true);
    expect(html).toContain('class="score-source">手动</span>');
    expect(html).toContain(">修改分数</button>");
    expect(html).toContain(">删除</button>");
    expect(html).toContain("已达理论值");
    const unplayed = render(undefined, true);
    expect(unplayed).toContain(">录入分数</button>");
    expect(unplayed).toContain("未游玩");
    expect(unplayed).not.toContain(">删除</button>");
  });
});
