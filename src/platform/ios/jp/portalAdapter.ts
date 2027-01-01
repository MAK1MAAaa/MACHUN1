import { isPortalOrigin, runPortal } from "../../native/jp/portalAdapter";

// WKWebView injects this script into an isolated content world on the main frame.
// Leave authentication redirects and every unrelated origin without a portal entry point.
if (typeof location !== "undefined" && isPortalOrigin(location.origin)) {
  Object.defineProperty(globalThis, "machunPortal", { value: Object.freeze({ run: runPortal }) });
}
