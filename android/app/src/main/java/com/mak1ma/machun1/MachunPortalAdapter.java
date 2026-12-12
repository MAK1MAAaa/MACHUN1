package com.mak1ma.machun1;

import android.annotation.SuppressLint;
import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;

import androidx.webkit.JavaScriptExecutionWorld;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;

final class MachunPortalAdapter {
    private static final String BRIDGE = "machunPortalResult";
    private static final int MAX_SCRIPT_BYTES = 1024 * 1024;
    private static final int MAX_RESULT_CHARS = 16 * 1024 * 1024;
    private static final long IDENTIFY_TIMEOUT_MS = 60_000;
    private static final long RESULT_POLL_MS = 350;
    private static final String LOADING = "来源网页仍在加载，请稍后重试。";
    private static final String UNAVAILABLE = "无法读取来源数据，请稍后重试。";

    private final String bundle;

    MachunPortalAdapter(Context context) throws IOException {
        try (InputStream stream = context.getAssets().open("portal/portal-adapter.js")) {
            bundle = new String(MachunNativeServices.readBounded(stream, MAX_SCRIPT_BYTES), StandardCharsets.UTF_8);
        }
    }

    Connection connect(WebView browser, String origin, Consumer<Page> ready) {
        return new Connection(browser, origin, ready);
    }

    private static boolean matchesOrigin(String address, String origin) {
        if (address == null) return false;
        Uri url = Uri.parse(address);
        return "https".equals(url.getScheme()) && url.getUserInfo() == null
                && url.getHost() != null && (url.getPort() == -1 || url.getPort() == 443)
                && ("https://" + url.getHost()).equals(origin);
    }

    static JSONObject failure(String code, String message) {
        try {
            return new JSONObject().put("ok", false).put("code", code).put("error", message);
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private static JSONObject readEnvelope(String wire) {
        if (wire == null || wire.length() > MAX_RESULT_CHARS) return failure("INVALID_RESPONSE", UNAVAILABLE);
        try {
            return readEnvelope(new JSONObject(wire));
        } catch (JSONException ignored) {
            return failure("INVALID_RESPONSE", UNAVAILABLE);
        }
    }

    private static JSONObject readEnvelope(JSONObject response) throws JSONException {
        Object ok = response.opt("ok");
        if (Boolean.TRUE.equals(ok) && response.has("value")) {
            return new JSONObject().put("ok", true).put("value", response.get("value"));
        }
        if (Boolean.FALSE.equals(ok) && response.opt("code") instanceof String code
                && response.opt("error") instanceof String error && error.length() <= 500
                && code.matches("[A-Z0-9_]{1,40}")) {
            return failure(code, error);
        }
        return failure("INVALID_RESPONSE", UNAVAILABLE);
    }

    final class Connection {
        private final WebView browser;
        private final String origin;
        private final Consumer<Page> ready;
        private final Handler handler = new Handler(Looper.getMainLooper());
        private final boolean isolated;
        private Page page;
        private boolean closed;

        private Connection(WebView browser, String origin, Consumer<Page> ready) {
            this.browser = browser;
            this.origin = origin;
            this.ready = ready;
            isolated = WebViewFeature.isFeatureSupported(WebViewFeature.JS_INJECTION_IN_FRAME_AND_WORLD);
            if (isolated) connectIsolated();
        }

        @SuppressLint("RequiresFeature") // Constructed only when JS_INJECTION_IN_FRAME_AND_WORLD is supported.
        private void connectIsolated() {
            JavaScriptExecutionWorld world = WebViewCompat.getExecutionWorld(browser, "MachunPortalAdapter");
            Set<String> origins = Collections.singleton(origin);
            WebViewCompat.addWebMessageListener(browser, BRIDGE, origins, world, (view, message, source, main, proxy) -> {
                if (closed || !main || !matchesOrigin(source.toString(), origin)
                        || !matchesOrigin(browser.getUrl(), origin) || message.getType() != WebMessageCompat.TYPE_STRING) return;
                String wire = message.getData();
                if ("ready".equals(wire)) {
                    setPage(new Page(this, proxy));
                } else if (page != null && page.proxy == proxy) {
                    page.receiveIsolated(wire);
                }
            });
            String script = "(() => { if (window.top !== window) return;\n" + bundle + "\n" + """
                    machunPortalResult.onmessage = async ({ data }) => {
                        const { id, source, operation, identity } = JSON.parse(data);
                        const result = await MachunAndroidPortalAdapter.runPortal(source, operation, identity);
                        machunPortalResult.postMessage(JSON.stringify({ id, result }));
                    };
                    machunPortalResult.postMessage('ready');
                    })();
                    """;
            WebViewCompat.addJavaScriptOnEvent(browser, script, WebViewCompat.INJECTION_EVENT_DOCUMENT_END,
                    origins, world);
        }

        void pageStarted() {
            setPage(null);
        }

        void pageFinished(String url) {
            if (!closed && !isolated && page == null
                    && matchesOrigin(url, origin) && matchesOrigin(browser.getUrl(), origin)) {
                setPage(new Page(this, null));
            }
        }

        private void setPage(Page next) {
            Page previous = page;
            page = next;
            if (previous != null) previous.close();
            if (next != null && !closed && page == next) ready.accept(next);
        }

        void close() {
            closed = true;
            setPage(null);
        }
    }

    final class Page {
        private final Connection connection;
        private final JavaScriptReplyProxy proxy;
        private final Runnable identifyTimeout = () -> complete(failure("UPSTREAM_UNAVAILABLE", UNAVAILABLE));
        private final Runnable poll = this::pollResult;
        private Consumer<JSONObject> completion;
        private String key;
        private int requestId;
        private boolean closed;

        private Page(Connection connection, JavaScriptReplyProxy proxy) {
            this.connection = connection;
            this.proxy = proxy;
        }

        void run(String source, String operation, JSONObject identity, Consumer<JSONObject> callback) {
            if (closed || !matchesOrigin(connection.browser.getUrl(), connection.origin)) {
                callback.accept(failure("PORTAL_LOADING", LOADING));
                return;
            }
            if (completion != null) {
                callback.accept(failure("BUSY", "该来源正在处理，请等待完成。"));
                return;
            }
            completion = callback;
            if ("identify".equals(operation)) connection.handler.postDelayed(identifyTimeout, IDENTIFY_TIMEOUT_MS);
            if (proxy == null) runLegacy(source, operation, identity);
            else runIsolated(source, operation, identity);
        }

        private void runIsolated(String source, String operation, JSONObject identity) {
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                complete(failure("SERVICE_ERROR", UNAVAILABLE));
                return;
            }
            try {
                JSONObject request = new JSONObject().put("id", ++requestId)
                        .put("source", source).put("operation", operation)
                        .put("identity", identity == null ? JSONObject.NULL : identity);
                proxy.postMessage(request.toString());
            } catch (JSONException | IllegalStateException ignored) {
                complete(failure("PORTAL_LOADING", LOADING));
            }
        }

        private void receiveIsolated(String wire) {
            if (completion == null) return;
            if (wire == null || wire.length() > MAX_RESULT_CHARS) {
                complete(failure("INVALID_RESPONSE", UNAVAILABLE));
                return;
            }
            try {
                JSONObject message = new JSONObject(wire);
                if (message.getInt("id") == requestId) complete(readEnvelope(message.getJSONObject("result")));
            } catch (JSONException ignored) {
                complete(failure("INVALID_RESPONSE", UNAVAILABLE));
            }
        }

        private void runLegacy(String source, String operation, JSONObject identity) {
            // Older WebViews evaluate a closed function on the current main document.
            // They receive no native bridge and can only return this request's result.
            key = "machunPortalResult_" + UUID.randomUUID().toString().replace("-", "");
            String requestKey = key;
            String script = "(() => { " + originGuard("false") + "\n" + bundle + "\n" + String.format(Locale.ROOT, """
                    let result;
                    Object.defineProperty(globalThis, %s, { configurable: true, value: () => result });
                    MachunAndroidPortalAdapter.runPortal(%s, %s, %s)
                        .then(value => { result = JSON.stringify(value); })
                        .catch(() => { result = JSON.stringify({ ok: false, code: 'UPSTREAM_UNAVAILABLE', error: %s }); });
                    return true;
                    })();
                    """, JSONObject.quote(requestKey), JSONObject.quote(source), JSONObject.quote(operation),
                    identity == null ? "null" : identity.toString(), JSONObject.quote(UNAVAILABLE));
            connection.browser.evaluateJavascript(script, value -> {
                if (!requestKey.equals(key)) return;
                if ("true".equals(value)) connection.handler.post(poll);
                else complete(failure("PORTAL_LOADING", LOADING));
            });
        }

        private String originGuard(String result) {
            return "if (window.top !== window || location.origin !== " + JSONObject.quote(connection.origin)
                    + ") return " + result + ";";
        }

        private void pollResult() {
            if (key == null || closed || !matchesOrigin(connection.browser.getUrl(), connection.origin)) {
                complete(failure("PORTAL_LOADING", LOADING));
                return;
            }
            String requestKey = key;
            String quotedKey = JSONObject.quote(requestKey);
            connection.browser.evaluateJavascript("(() => { " + originGuard("null")
                    + "const read = globalThis[" + quotedKey + "]; return typeof read === 'function' ? read() ?? null : false; })()", value -> {
                if (!requestKey.equals(key)) return;
                if ("null".equals(value)) {
                    connection.handler.postDelayed(poll, RESULT_POLL_MS);
                    return;
                }
                if (value == null || "false".equals(value)) {
                    complete(failure("PORTAL_LOADING", LOADING));
                    return;
                }
                if (value.length() > MAX_RESULT_CHARS) {
                    complete(failure("INVALID_RESPONSE", UNAVAILABLE));
                    return;
                }
                try {
                    Object decoded = new JSONTokener(value).nextValue();
                    complete(readEnvelope(decoded instanceof String wire ? wire : null));
                } catch (JSONException ignored) {
                    complete(failure("INVALID_RESPONSE", UNAVAILABLE));
                }
            });
        }

        private void complete(JSONObject result) {
            Consumer<JSONObject> callback = completion;
            if (callback == null) return;
            completion = null;
            connection.handler.removeCallbacks(identifyTimeout);
            connection.handler.removeCallbacks(poll);
            if (key != null && !closed && matchesOrigin(connection.browser.getUrl(), connection.origin)) {
                connection.browser.evaluateJavascript("(() => { " + originGuard("null") + "delete globalThis["
                        + JSONObject.quote(key) + "]; })()", null);
            }
            key = null;
            callback.accept(result);
        }

        private void close() {
            closed = true;
            complete(failure("PORTAL_LOADING", LOADING));
        }
    }
}
