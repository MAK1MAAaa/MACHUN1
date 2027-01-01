import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canSharePreparedFile, createDownloadResource, downloadBlob, downloadPreparedFile, sharePreparedFile } from "./fileDelivery";
import { createFullBackup } from "../core/backup";
import { downloadFullBackup } from "./backupDownloads";
import { EMPTY_STATE } from "../core/workspace/state";

describe("generated file delivery", () => {
  const createObjectURL = vi.fn((_blob: Blob) => "blob:prepared-image");
  const revokeObjectURL = vi.fn();
  const click = vi.fn();
  const remove = vi.fn();
  const append = vi.fn();
  const createElement = vi.fn(() => ({ href: "", download: "", click, remove }));

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-13T00:00:00Z"));
    vi.clearAllMocks();
    vi.stubGlobal("window", { setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args) });
    vi.stubGlobal("document", { createElement, body: { append } });
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("isSecureContext", true);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps an image preview available until it is closed, without starting a download", () => {
    const blob = new Blob(["png"], { type: "image/png" });
    const resource = createDownloadResource(blob, "b30.png");
    vi.advanceTimersByTime(120_000);
    expect(resource).toMatchObject({ blob, url: "blob:prepared-image", filename: "b30.png", disposed: false });
    expect(createElement).not.toHaveBeenCalled();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    resource.dispose();
    resource.dispose();
    expect(resource.disposed).toBe(true);
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:prepared-image");
  });

  it("requests a download synchronously on the new click and allows a slow browser to finish after preview cleanup", async () => {
    const resource = createDownloadResource(new Blob(["png"]), "b30.png");
    const pending = downloadPreparedFile(resource);
    const anchor = createElement.mock.results[0].value;
    expect(anchor).toMatchObject({ href: resource.url, download: "b30.png" });
    expect(append).toHaveBeenCalledWith(anchor);
    expect(click).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledOnce();
    await expect(pending).resolves.toBe("started");
    resource.dispose();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(59_999);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(revokeObjectURL).toHaveBeenCalledOnce();
    await expect(downloadPreparedFile(resource)).rejects.toThrow("文件预览已关闭");
  });

  it("extends the URL lifetime from the latest download request", async () => {
    const resource = createDownloadResource(new Blob(["png"]), "b30.png");
    await downloadPreparedFile(resource);
    vi.advanceTimersByTime(50_000);
    await downloadPreparedFile(resource);
    vi.advanceTimersByTime(30_000);
    resource.dispose();
    vi.advanceTimersByTime(29_999);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(revokeObjectURL).toHaveBeenCalledOnce();
  });

  it("downloads the full backup JSON and releases the object URL after the save can start", async () => {
    const backup = createFullBackup(EMPTY_STATE, "test");
    const pending = downloadFullBackup(backup);
    expect(click).toHaveBeenCalledOnce();
    await pending;
    expect(createElement.mock.results[0].value.download).toBe("machun1-backup.json");
    const jsonBlob = createObjectURL.mock.calls[0][0] as Blob;
    expect(jsonBlob.type).toBe("application/json");
    expect(JSON.parse(await jsonBlob.text())).toEqual(backup);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(revokeObjectURL).toHaveBeenCalledOnce();
  });

  it("releases a one-shot download even when the browser throws", async () => {
    click.mockImplementationOnce(() => { throw new Error("blocked"); });
    await expect(downloadBlob(new Blob(), "backup.json")).rejects.toThrow("blocked");
    expect(remove).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(60_000);
    expect(revokeObjectURL).toHaveBeenCalledOnce();
  });

  it.each(["webp", "png"])("hands the original %s bytes to the iOS file picker and share sheet", async format => {
    const postMessage = vi.fn().mockResolvedValueOnce("completed").mockResolvedValueOnce("cancelled");
    vi.stubGlobal("window", { webkit: { messageHandlers: { machun: { postMessage } } } });
    vi.stubGlobal("FileReader", class {
      result?: string;
      onload?: () => void;
      readAsDataURL() {
        this.result = `data:image/${format};base64,${btoa(format)}`;
        this.onload?.();
      }
    });
    const resource = createDownloadResource(new Blob([format], { type: `image/${format}` }), `b30.${format}`);
    await expect(downloadPreparedFile(resource)).resolves.toBe("completed");
    await expect(sharePreparedFile(resource)).resolves.toBe("cancelled");
    expect(postMessage).toHaveBeenCalledWith({ operation: "file.export", params: {
      filename: `b30.${format}`, mime: `image/${format}`, base64: btoa(format), action: "save",
    } });
    expect(postMessage.mock.calls[1][0].params.action).toBe("share");
    expect(click).not.toHaveBeenCalled();
  });

  it.each(["webp", "png"])("saves %s with the Android file picker and keeps native sharing hidden", async format => {
    const bridge = {
      onmessage: null as ((event: MessageEvent) => void) | null,
      postMessage: vi.fn((wire: string) => {
        const { id } = JSON.parse(wire);
        bridge.onmessage?.(new MessageEvent("message", { data: JSON.stringify({ id, value: "completed" }) }));
      }),
    };
    vi.stubGlobal("window", { location: { origin: "https://appassets.androidplatform.net" }, machunAndroid: bridge });
    vi.stubGlobal("navigator", { share: vi.fn(), canShare: () => true });
    vi.stubGlobal("FileReader", class {
      result?: string;
      onload?: () => void;
      readAsDataURL() {
        this.result = `data:image/${format};base64,${btoa(format)}`;
        this.onload?.();
      }
    });
    const resource = createDownloadResource(new Blob([format], { type: `image/${format}` }), `b30.${format}`);
    expect(canSharePreparedFile(resource)).toBe(false);
    await expect(downloadPreparedFile(resource)).resolves.toBe("completed");
    expect(JSON.parse(bridge.postMessage.mock.calls[0][0])).toEqual({ id: 1, operation: "file.export", params: {
      filename: `b30.${format}`, mime: `image/${format}`, base64: btoa(format), action: "save",
    } });
    expect(click).not.toHaveBeenCalled();
  });

  it.each(["webp", "png"])("shares %s before yielding the click activation", async format => {
    const share = vi.fn().mockResolvedValue(undefined);
    const canShare = vi.fn(() => true);
    vi.stubGlobal("navigator", { share, canShare });
    const resource = createDownloadResource(new Blob([format], { type: `image/${format}` }), `b30.${format}`);
    expect(canSharePreparedFile(resource)).toBe(true);
    const result = sharePreparedFile(resource);
    expect(share).toHaveBeenCalledOnce();
    const sharedFile = share.mock.calls[0][0].files[0] as File;
    expect(sharedFile).toMatchObject({ name: `b30.${format}`, type: `image/${format}` });
    expect(await sharedFile.text()).toBe(format);
    expect(await result).toBe("shared");
    expect(click).not.toHaveBeenCalled();
    expect(resource.disposed).toBe(false);
  });

  it("treats cancelling share as cancellation and leaves the preview available", async () => {
    const share = vi.fn().mockRejectedValue(new DOMException("cancelled", "AbortError"));
    vi.stubGlobal("navigator", { share, canShare: () => true });
    const resource = createDownloadResource(new Blob(["png"]), "b30.png");
    expect(await sharePreparedFile(resource)).toBe("cancelled");
    expect(resource.disposed).toBe(false);
    expect(click).not.toHaveBeenCalled();
    expect(revokeObjectURL).not.toHaveBeenCalled();
  });

  it("preserves the preview on share failure and does not silently request a download", async () => {
    const failure = new DOMException("no activation", "NotAllowedError");
    const share = vi.fn().mockRejectedValue(failure);
    vi.stubGlobal("navigator", { share, canShare: () => true });
    const resource = createDownloadResource(new Blob(["png"]), "b30.png");
    await expect(sharePreparedFile(resource)).rejects.toBe(failure);
    expect(resource.disposed).toBe(false);
    expect(click).not.toHaveBeenCalled();
  });

  it("offers download/long-press fallback when file sharing is unavailable or HTTP is insecure", async () => {
    const resource = createDownloadResource(new Blob(["png"]), "b30.png");
    expect(canSharePreparedFile(resource)).toBe(false);
    await expect(sharePreparedFile(resource)).rejects.toThrow("点击保存图片或长按预览保存");
    vi.stubGlobal("navigator", { share: vi.fn(), canShare: () => true });
    vi.stubGlobal("isSecureContext", false);
    expect(canSharePreparedFile(resource)).toBe(false);
  });

  it("rejects oversized Android exports before sending them to the file picker", async () => {
    const postMessage = vi.fn();
    vi.stubGlobal("window", { location: { origin: "https://appassets.androidplatform.net" }, machunAndroid: { postMessage } });
    const blob = new Blob();
    Object.defineProperty(blob, "size", { value: 32 * 1024 * 1024 + 1 });
    await expect(downloadPreparedFile(createDownloadResource(blob, "b30.png"))).rejects.toThrow("32 MiB");
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("hides file sharing if capability checking throws or the resource was disposed", () => {
    const resource = createDownloadResource(new Blob(["png"]), "b30.png");
    vi.stubGlobal("navigator", { share: vi.fn(), canShare: () => { throw new Error("unavailable"); } });
    expect(canSharePreparedFile(resource)).toBe(false);
    vi.stubGlobal("navigator", { share: vi.fn(), canShare: () => true });
    resource.dispose();
    expect(canSharePreparedFile(resource)).toBe(false);
  });
});
