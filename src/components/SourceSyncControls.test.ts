import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SourceSyncControls, type useSourceSync } from "./SourceSyncControls";
import { SYNC_SOURCES, type SourceConnection } from "../syncTypes";

function render(overrides: Partial<SourceConnection> = {}, source: SourceConnection["source"] = "lxns",
  pending: ReturnType<typeof useSourceSync>["pending"] = {}) {
  const connections = Object.fromEntries(SYNC_SOURCES.map(id => [id, {
    source: id, status: "unbound", bound: false, identity: null,
    lastAttemptAt: null, lastSuccessAt: null, error: null, ...(id === source ? overrides : {}),
  } satisfies SourceConnection])) as Record<SourceConnection["source"], SourceConnection>;
  const controller: ReturnType<typeof useSourceSync> = {
    connections, pending, errors: {}, serviceError: null, loading: false, busy: false,
    refresh: vi.fn(), run: vi.fn(), outcome: null, dismissOutcome: vi.fn(),
  };
  return renderToStaticMarkup(createElement(SourceSyncControls, { source, controller, importLabel: "选择文件", onImport: vi.fn() }));
}

function button(markup: string, label: string): string {
  return markup.match(new RegExp(`<button[^>]*>${label}</button>`))?.[0] ?? "";
}

describe("LXNS sync controls", () => {
  it("requires a token and an active binding before sync", () => {
    const html = render();
    expect(html).toContain('type="password"');
    expect(button(html, "保存 Token")).toContain("disabled");
    expect(button(html, "同步成绩")).toBe("");
    expect(button(html, "导入文件")).not.toBe("");
    expect(button(html, "解绑")).toBe("");
  });

  it("displays the binding identity and makes sync available without showing the token", () => {
    const html = render({ status: "ready", bound: true, identity: { id: "user-1", label: "测试玩家" } });
    expect(html).toContain("测试玩家");
    expect(html).not.toContain('type="password"');
    expect(button(html, "更换 Token")).toMatch(/^<button(?![^>]*disabled)/);
    expect(button(html, "同步成绩")).toMatch(/^<button(?![^>]*disabled)/);
  });

  it("asks for a new token when authentication expires and blocks sync", () => {
    const html = render({ status: "auth_required", bound: true, error: "Token 已失效" });
    expect(html).toContain('type="password"');
    expect(html).toContain("Token 已失效");
    expect(button(html, "同步成绩")).toBe("");
  });

  it("guards against overlapping operations while validating a token or syncing", () => {
    const binding = render({ status: "binding" });
    expect(button(binding, "保存 Token")).toContain("disabled");
    expect(button(binding, "同步成绩")).toBe("");
    expect(button(binding, "解绑")).toContain("disabled");
    const syncing = render({ status: "syncing", bound: true });
    expect(button(syncing, "正在同步")).toContain("disabled");
    expect(button(syncing, "解绑")).toContain("disabled");
  });
});

describe("JP browser sync controls", () => {
  it.each(["munet", "rin", "otogame"] as const)("offers browser binding for %s and allows cancelling login", source => {
    const unbound = render({}, source);
    const syncLabels = source === "otogame" ? ["同步全部", "同步 B50"] : ["同步成绩"];
    expect(unbound).not.toContain('type="password"');
    expect(button(unbound, "绑定账号")).toMatch(/^<button(?![^>]*disabled)/);
    for (const label of syncLabels) expect(button(unbound, label)).toBe("");
    const binding = render({ status: "binding" }, source);
    expect(binding).toContain("等待网页登录");
    expect(button(binding, "取消绑定")).toMatch(/^<button(?![^>]*disabled)/);
    const bound = render({ status: "ready", bound: true }, source);
    if (source !== "otogame") expect(bound).not.toContain("同步 B50");
    for (const label of ["重新登录", ...syncLabels, "解绑"]) {
      expect(button(bound, label)).toMatch(/^<button(?![^>]*disabled)/);
    }
  });

  it("blocks both Otogame modes when reauthentication is required or either sync is pending", () => {
    const expired = render({ bound: true, status: "auth_required" }, "otogame");
    expect(button(expired, "同步全部")).toBe("");
    expect(button(expired, "同步 B50")).toBe("");
    expect(button(expired, "重新登录")).toContain("primary");
    for (const otogame of ["sync", "b50"] as const) {
      const html = render({ bound: true, status: "ready" }, "otogame", { otogame });
      expect(button(html, otogame === "sync" ? "同步 B50" : "同步全部")).toContain("disabled");
      expect(button(html, otogame === "sync" ? "正在同步" : "正在同步 B50")).toContain("disabled");
      expect(button(html, "解绑")).toContain("disabled");
    }
  });
});
