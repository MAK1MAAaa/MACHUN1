import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("workspace region selection", () => {
  function browser(search: string, saved: string) {
    const localStorage = { getItem: vi.fn(() => saved), setItem: vi.fn() };
    const location = { href: "https://example.test/" + search, search, replace: vi.fn() };
    vi.stubGlobal("window", { localStorage, location });
    return { localStorage, location };
  }

  it("keeps an explicit region for the document and preserves unrelated URL fields on switch", async () => {
    const { localStorage, location } = browser("?panel=titles&region=cn", "jp");
    const region = await import("./region");
    expect(region.workspaceRegion).toBe("cn");
    expect(localStorage.getItem).not.toHaveBeenCalled();
    region.selectWorkspaceRegion("jp");
    expect(localStorage.setItem).toHaveBeenCalledWith("machun1-workspace-region", "jp");
    expect(location.replace).toHaveBeenCalledWith("https://example.test/?panel=titles&region=jp");
    expect(region.workspaceApiPath("/api/workspace")).toBe("/api/workspace");
  });

  it("uses the saved web region when the query is invalid", async () => {
    const { localStorage } = browser("?region=invalid", "jp");
    const region = await import("./region");
    expect(localStorage.getItem).toHaveBeenCalledWith("machun1-workspace-region");
    expect(region.workspaceApiPath("/api/catalog?full=1")).toBe("/api/catalog?full=1&region=jp");
  });

  it("ignores browser preferences inside an iOS WebView", async () => {
    const { localStorage, location } = browser("", "jp");
    Object.assign(window, { webkit: { messageHandlers: { machun: { postMessage: vi.fn() } } } });
    const region = await import("./region");
    expect(region.workspaceRegion).toBe("cn");
    region.selectWorkspaceRegion("jp");
    expect(location.replace).toHaveBeenCalledWith("https://example.test/?region=jp");
    expect(localStorage.getItem).not.toHaveBeenCalled();
    expect(localStorage.setItem).not.toHaveBeenCalled();
  });
});
