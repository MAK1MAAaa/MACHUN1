import { afterEach, describe, expect, it, vi } from "vitest";
import { callAndroid, connectAndroidBridge, isAndroidApp } from "./androidBridge";

const appOrigin = "https://appassets.androidplatform.net";

function connect(origin = appOrigin) {
  const messages: { id: number; operation: string; params: object }[] = [];
  const bridge = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    postMessage: vi.fn((data: string) => { messages.push(JSON.parse(data)); }),
  };
  vi.stubGlobal("window", { location: { origin }, machunAndroid: bridge });
  return { bridge, messages, reply: (response: object) => bridge.onmessage?.(new MessageEvent("message", { data: JSON.stringify(response) })) };
}

afterEach(() => vi.unstubAllGlobals());

describe("Android native bridge", () => {
  it("waits for the native document port and routes the first workspace read through it", async () => {
    const page = Object.assign(new EventTarget(), { location: { origin: appOrigin } });
    vi.stubGlobal("window", page);
    const { port1, port2 } = new MessageChannel();
    try {
      const ready = connectAndroidBridge();
      page.dispatchEvent(new MessageEvent("message", { data: "machunAndroid" }));
      page.dispatchEvent(new MessageEvent("message", { data: "unrelated", ports: [port1] }));
      expect(isAndroidApp()).toBe(false);
      page.dispatchEvent(new MessageEvent("message", { data: "machunAndroid", ports: [port1] }));
      await ready;
      expect(isAndroidApp()).toBe(true);
      port2.onmessage = event => {
        const { id, operation } = JSON.parse(event.data);
        port2.postMessage(JSON.stringify({ id, value: operation }));
      };
      await expect(callAndroid("storage.read", { key: "workspace", region: "jp" })).resolves.toBe("storage.read");
    } finally {
      port1.close();
      port2.close();
    }
  });

  it("does not wait for a native port on the web", async () => {
    vi.stubGlobal("window", { location: { origin: "https://example.com" } });
    await connectAndroidBridge();
    expect(isAndroidApp()).toBe(false);
  });

  it("accepts the Android message handler only on the bundled application origin", async () => {
    const { bridge } = connect("https://example.com");
    expect(isAndroidApp()).toBe(false);
    await expect(callAndroid("storage.read")).rejects.toThrow("无法连接 Android 本地服务");
    expect(bridge.postMessage).not.toHaveBeenCalled();
  });

  it("routes out-of-order native replies and preserves a null storage value", async () => {
    const { messages, reply } = connect();
    expect(isAndroidApp()).toBe(true);
    const read = callAndroid<null>("storage.read", { key: "workspace", region: "jp" });
    const present = callAndroid<boolean>("token.present", { region: "jp" });
    expect(messages).toEqual([
      { id: 1, operation: "storage.read", params: { key: "workspace", region: "jp" } },
      { id: 2, operation: "token.present", params: { region: "jp" } },
    ]);
    reply({ id: 2, value: false });
    reply({ id: 1, value: null });
    await expect(present).resolves.toBe(false);
    await expect(read).resolves.toBeNull();
  });

  it("reports native and synchronous bridge failures", async () => {
    const { bridge, reply } = connect();
    const first = callAndroid("file.export");
    reply({ id: 1, error: "无法保存文件" });
    await expect(first).rejects.toThrow("无法保存文件");

    bridge.postMessage.mockImplementationOnce(() => { throw new Error("disconnected"); });
    await expect(callAndroid("storage.read")).rejects.toThrow("disconnected");
  });
});
