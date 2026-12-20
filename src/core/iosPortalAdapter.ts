import type { BrowserProvider, ProviderSession } from "../../server/provider";
import { SyncError } from "../../server/provider";
import { munetProvider } from "../../server/providers/munet";
import { otogameProvider } from "../../server/providers/otogame";
import { rinProvider } from "../../server/providers/rin";
import type { BrowserSource, SourceIdentity } from "../syncTypes";
import { readOtogameCheckpoint } from "./syncHistory";

const providers: Record<BrowserSource, BrowserProvider> = {
  munet: munetProvider,
  rin: rinProvider,
  otogame: otogameProvider,
};

function portalSession(origin: string): ProviderSession {
  return {
    page: {
      url: () => location.href,
      evaluate: async (fn, argument) => fn(argument),
    },
    context: {
      request: {
        async fetch(url, options) {
          const endpoint = new URL(url);
          if (location.origin !== origin || endpoint.origin !== origin || endpoint.username || endpoint.password) {
            throw new SyncError("AUTH_REQUIRED", "请在来源官网重新登录。", 401);
          }
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), options.timeout ?? 15_000);
          const dispose = () => {
            clearTimeout(timeout);
            controller.abort();
          };
          try {
            const response = await fetch(endpoint, {
              method: options.method,
              headers: {
                ...options.headers,
                ...(options.data === undefined ? {} : { "Content-Type": "application/json" }),
              },
              ...(options.data === undefined ? {} : { body: JSON.stringify(options.data) }),
              credentials: "same-origin",
              redirect: "manual",
              signal: controller.signal,
            });
            return {
              status: () => response.type === "opaqueredirect" ? 302 : response.status,
              ok: () => response.ok,
              headers: () => Object.fromEntries(response.headers),
              json: () => response.json(),
              dispose: async () => { dispose(); },
            };
          } catch (error) {
            dispose();
            throw error;
          }
        },
      },
      on: (_event, listener) => addEventListener("pagehide", listener),
      off: (_event, listener) => removeEventListener("pagehide", listener),
    },
  };
}

function isIdentity(value: unknown): value is SourceIdentity {
  if (!value || typeof value !== "object") return false;
  const { id, label, cardId } = value as Partial<SourceIdentity>;
  return typeof id === "string" && Boolean(id) && typeof label === "string"
    && (cardId === undefined || typeof cardId === "string" && Boolean(cardId));
}

async function runIosPortal(source: unknown, action: unknown, identity: unknown, checkpoint: unknown) {
  try {
    if (typeof source !== "string" || !Object.hasOwn(providers, source)) {
      throw new SyncError("INVALID_SOURCE", "不支持此成绩来源。", 404);
    }
    const provider = providers[source as BrowserSource];
    const origin = new URL(provider.loginUrl).origin;
    if (location.origin !== origin) {
      throw new SyncError("AUTH_REQUIRED", "请在来源官网完成登录。", 401);
    }
    if (action === "identify") {
      return { ok: true, value: await provider.identify(portalSession(origin)) };
    }
    const b50 = source === "otogame" && action === "b50";
    if ((!b50 && action !== "scores") || !isIdentity(identity)) {
      throw new SyncError("INVALID_REQUEST", "成绩来源请求无效。", 400);
    }
    const previous = source === "otogame" && action === "scores" ? readOtogameCheckpoint(checkpoint) : undefined;
    return { ok: true, value: await provider.fetchScores(portalSession(origin), identity, undefined, b50 ? "b50" : undefined, previous) };
  } catch (error) {
    // Browser errors may contain request URLs and credentials.
    return error instanceof SyncError
      ? { ok: false, code: error.code, error: error.message }
      : { ok: false, code: "UPSTREAM_UNAVAILABLE", error: "无法读取来源数据，请稍后重试。" };
  }
}

// WKWebView injects this script into an isolated content world on the main frame.
// Leave authentication redirects and every unrelated origin without a portal entry point.
if (typeof location !== "undefined" && Object.values(providers).some(provider =>
  new URL(provider.loginUrl).origin === location.origin,
)) {
  Object.defineProperty(globalThis, "machunPortal", { value: Object.freeze({ run: runIosPortal }) });
}
