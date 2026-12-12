interface AndroidMessageHandler {
  postMessage(message: string): void;
  onmessage: ((event: MessageEvent) => void) | null;
}

type AndroidResponse = { id: number; value: unknown } | { id: number; error: string };
type PendingRequest = { resolve(value: unknown): void; reject(error: Error): void };
type Connection = { nextId: number; pending: Map<number, PendingRequest> };

const connections = new WeakMap<AndroidMessageHandler, Connection>();
const appOrigin = "https://appassets.androidplatform.net";
type AndroidWindow = Window & { machunAndroid?: AndroidMessageHandler };

function androidMessageHandler(): AndroidMessageHandler | undefined {
  if (typeof window === "undefined" || window.location?.origin !== appOrigin) return undefined;
  const handler = (window as AndroidWindow).machunAndroid;
  return typeof handler?.postMessage === "function" ? handler : undefined;
}

// Android hands the main document its own port after loading. Wait before choosing
// the workspace transport so the first request cannot fall through to the web API.
export async function connectAndroidBridge(): Promise<void> {
  if (window.location.origin !== appOrigin || androidMessageHandler()) return;
  await new Promise<void>((resolve, reject) => {
    function receive(event: MessageEvent) {
      if (event.source !== null || event.data !== "machunAndroid" || event.ports.length !== 1) return;
      window.removeEventListener("message", receive);
      clearTimeout(timeout);
      (window as AndroidWindow).machunAndroid = event.ports[0];
      resolve();
    }
    const timeout = setTimeout(() => {
      window.removeEventListener("message", receive);
      reject(new Error("无法连接 Android 本地服务，请重新打开 machun1。"));
    }, 15000);
    window.addEventListener("message", receive);
  });
}

export function isAndroidApp(): boolean {
  return Boolean(androidMessageHandler());
}

export async function callAndroid<T>(operation: string, params: Record<string, unknown> = {}): Promise<T> {
  const handler = androidMessageHandler();
  if (!handler) throw new Error("无法连接 Android 本地服务。");
  let connection = connections.get(handler);
  if (!connection) {
    const pending = new Map<number, PendingRequest>();
    handler.onmessage = event => {
      if (typeof event.data !== "string") return;
      let reply: AndroidResponse;
      try { reply = JSON.parse(event.data) as AndroidResponse; } catch { return; }
      if (!reply || typeof reply !== "object" || typeof reply.id !== "number") return;
      const request = pending.get(reply.id);
      if (!request) return;
      pending.delete(reply.id);
      if ("error" in reply && typeof reply.error === "string") request.reject(new Error(reply.error));
      else if ("value" in reply) request.resolve(reply.value);
      else request.reject(new Error("Android 本地服务返回了无效响应。"));
    };
    connection = { nextId: 0, pending };
    connections.set(handler, connection);
  }
  const { pending } = connection;
  const id = ++connection.nextId;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: value => resolve(value as T), reject });
    try { handler.postMessage(JSON.stringify({ id, operation, params })); }
    catch (error) {
      pending.delete(id);
      reject(error);
    }
  });
}
