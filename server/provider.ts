import type { OtogameCheckpoint } from "../src/core/syncHistory";
import type { BrowserContext, Page } from "playwright";
import type { BrowserSource, SourceIdentity, SyncProgress } from "../src/syncTypes";

export interface BrowserSession {
  context: BrowserContext;
  page: Page;
}

export interface ProviderRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  data?: unknown;
  timeout?: number;
  maxRedirects?: number;
  failOnStatusCode?: boolean;
}

interface ProviderResponse {
  status(): number;
  ok(): boolean;
  headers(): Record<string, string>;
  json(): Promise<unknown>;
  dispose(): Promise<void>;
}

export interface ProviderSession {
  /** Present only while polling a manual login. Check before sending a credential, including after renewal. */
  checkLoginCredentials?(...parts: (string | undefined)[]): void;
  page: {
    url(): string;
    evaluate<Argument, Result>(fn: (argument: Argument) => Result | Promise<Result>, argument: Argument): Promise<Result>;
  };
  context: {
    request: {
      fetch(url: string, options: ProviderRequestOptions): Promise<ProviderResponse>;
    };
    on(event: "close", listener: () => void): void;
    off(event: "close", listener: () => void): void;
  };
}

export interface BrowserProvider {
  source: BrowserSource;
  loginUrl: string;
  identify(session: ProviderSession): Promise<SourceIdentity>;
  fetchScores(session: ProviderSession, identity: SourceIdentity, onProgress?: (progress: SyncProgress) => void, mode?: "b50", checkpoint?: OtogameCheckpoint): Promise<unknown>;
}

export function portalSyncMode(source: BrowserSource, action: string, input: unknown): "b50" | undefined {
  if (input && typeof input === "object" && !Array.isArray(input)) {
    const keys = Object.keys(input);
    if (!keys.length) return;
    if (source === "otogame" && action === "sync" && keys.length === 1 && "mode" in input && input.mode === "b50") return "b50";
  }
  throw new SyncError("INVALID_REQUEST", "网页登录操作参数无效。", 400);
}

export class SyncError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 502) {
    super(message);
    this.name = "SyncError";
  }
}

export function requireIdentity(actual: SourceIdentity, expected: SourceIdentity): void {
  if (actual.id !== expected.id || actual.cardId !== expected.cardId) {
    throw new SyncError("IDENTITY_CHANGED", "登录账号或绑定卡已变化，请重新绑定后同步。", 409);
  }
}
