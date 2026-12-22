package com.mak1ma.machun1;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.MutableContextWrapper;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.webkit.ProfileStore;
import androidx.webkit.WebStorageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/** UI-thread owner of the JP portal sessions. The workspace bridge is never installed here. */
final class MachunPortalSessions {
    private static final String PROFILE_PREFIX = "machun-portal-";
    private static final String UPDATE_REQUIRED = "当前 WebView 不支持独立登录会话。可导入成绩文件，或更新系统 WebView 后再登录。";
    private static final String AUTH_REQUIRED = "来源登录会话已失效，请重新登录。";
    private static final String LOGIN_REQUIRED = "请在来源网页完成登录后再确认。";
    private static final String UNAVAILABLE = "无法打开来源网页，请稍后重试。";
    private static final String STORAGE_ERROR = "无法保存或清除来源网页会话，请重试。";
    private static final int MATCH_PARENT = ViewGroup.LayoutParams.MATCH_PARENT;
    private static boolean prunedProfiles;

    enum Source {
        MUNET("munet", "MuNET", "portal.mumur.net", "/user", "/user"),
        RIN("rin", "Rin服", "portal.naominet.live", "/", "/"),
        OTOGAME("otogame", "大饼", "u.otogame.net", "/auth/login", "/");

        final String key, title, host, origin, loginUrl, sessionUrl;

        Source(String key, String title, String host, String loginPath, String sessionPath) {
            this.key = key;
            this.title = title;
            this.host = host;
            origin = "https://" + host;
            loginUrl = origin + loginPath;
            sessionUrl = origin + sessionPath;
        }

        static Source find(String key) {
            for (Source source : values()) if (source.key.equals(key)) return source;
            return null;
        }

        boolean contains(Uri url) {
            return isHttps(url) && host.equalsIgnoreCase(url.getHost());
        }
    }

    private static final class Binding {
        final String profile;
        final JSONObject identity;

        Binding(String profile, JSONObject identity) {
            this.profile = profile;
            this.identity = identity;
        }
    }

    private Activity activity;
    private FrameLayout parent;
    private final MutableContextWrapper dedicatedContext;
    private final LegacyPortalClient legacy;
    private final SharedPreferences preferences;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Map<Source, Session> syncing = new EnumMap<>(Source.class);
    private final Map<Source, Session> firstSync = new EnumMap<>(Source.class);
    private MachunPortalAdapter adapter;
    private Session login;

    MachunPortalSessions(Activity activity, FrameLayout parent) {
        this.activity = activity;
        this.parent = parent;
        dedicatedContext = null;
        legacy = new LegacyPortalClient(activity);
        preferences = activity.getSharedPreferences("portal-bindings", Context.MODE_PRIVATE);
        if (supportsProfile()) main.post(this::pruneProfiles);
        main.post(() -> {
            if (activity.isDestroyed() || activity.isFinishing()) return;
            for (Source source : Source.values()) {
                Binding active = bindingFor(source);
                legacy.retryCleanup(source, active == null ? null : active.profile);
            }
        });
    }

    // The workspace alone owns the binding registry. A dedicated process keeps
    // its verified browser for the first sync without retaining the login activity.
    MachunPortalSessions(Context application) throws IOException {
        dedicatedContext = new MutableContextWrapper(application);
        legacy = null;
        preferences = null;
        adapter = new MachunPortalAdapter(application);
    }

    void loginInProcess(Activity owner, FrameLayout container, Source source, ValueCallback<JSONObject> callback) {
        activity = owner;
        parent = container;
        dedicatedContext.setBaseContext(owner);
        beginLogin(source, callback);
    }

    void detachLogin(Activity owner) {
        if (owner != activity) return;
        if (login != null) finishLogin(login, null);
        dedicatedContext.setBaseContext(owner.getApplicationContext());
        parent = null;
        activity = null;
    }

    void syncInProcess(Source source, JSONObject request, ValueCallback<JSONObject> callback) {
        if (isBusy(source)) callback.onReceiveValue(busy());
        else sync(source, null, request, callback);
    }

    void onLoginResult(int code, Intent result) {
        legacy.onLoginResult(code, result);
    }

    void saveLogin(Bundle out) {
        legacy.saveLogin(out);
        String slot = out.getString("portal.slot");
        if (slot == null) return;
        Source source = LegacyPortal.Slot.valueOf(slot).source;
        out.putString("portal.previous", preferences.getString(source.key, null));
    }

    // Android may reclaim the workspace while the portal is in the foreground.
    // Reconnect only if the binding has not changed while the workspace was away.
    void restoreLogin(Bundle saved) {
        String name = saved.getString("portal.slot");
        if (name == null) return;
        LegacyPortal.Slot slot = LegacyPortal.Slot.valueOf(name);
        if (!Objects.equals(saved.getString("portal.previous"), preferences.getString(slot.source.key, null))) return;
        beginLegacyLogin(slot.source, bindingFor(slot.source), saved, ignored -> {});
    }

    void perform(String operation, JSONObject params, String activeRegion, ValueCallback<JSONObject> callback) {
        Source source = Source.find(params.optString("source"));
        boolean b50 = "portal.syncB50".equals(operation);
        JSONObject checkpoint = params.optJSONObject("checkpoint");
        boolean incremental = "portal.sync".equals(operation) && source == Source.OTOGAME && checkpoint != null;
        if (!"jp".equals(activeRegion) || source == null || (b50 && source != Source.OTOGAME)
                || params.length() != (incremental ? 2 : 1)) {
            callback.onReceiveValue(error("INVALID_REQUEST", "来源请求无效。"));
            return;
        }
        try {
            Binding binding = bindingFor(source);
            switch (operation) {
                case "portal.identity":
                    callback.onReceiveValue(ok(binding == null ? JSONObject.NULL : binding.identity));
                    break;
                case "portal.cancel":
                    if (login != null && login.source == source) finishLogin(login, null);
                    legacy.cancel(source);
                    callback.onReceiveValue(ok(true));
                    break;
                case "portal.bind":
                    if (login != null || legacy.loggingIn() || isBusy(source)) {
                        callback.onReceiveValue(busy());
                    } else if (!supportsProfile() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        beginLegacyLogin(source, binding, null, callback);
                    } else if (initAdapter(callback)) {
                        beginLogin(source, callback);
                    }
                    break;
                case "portal.sync":
                case "portal.syncB50":
                    if (binding == null) callback.onReceiveValue(error("AUTH_REQUIRED", AUTH_REQUIRED));
                    else if (isBusy(source)) callback.onReceiveValue(busy());
                    else {
                        JSONObject request = object("operation", b50 ? "b50" : "scores", "identity", binding.identity);
                        if (incremental) put(request, "checkpoint", checkpoint);
                        if (LegacyPortal.isSlot(source, binding.profile)) {
                            legacy.request(binding.profile, request, callback);
                        } else if (initAdapter(callback)) sync(source, binding.profile, request, callback);
                    }
                    break;
                case "portal.unbind":
                    if (isBusy(source)) callback.onReceiveValue(busy());
                    else if (binding == null) callback.onReceiveValue(ok(true));
                    else if (LegacyPortal.isSlot(source, binding.profile)) {
                        legacy.request(binding.profile, null, result -> {
                            if (result.optBoolean("ok")) forgetBinding(source, callback);
                            else callback.onReceiveValue(result);
                        });
                    } else if (!supportsProfile()) callback.onReceiveValue(error("SERVICE_ERROR", UPDATE_REQUIRED));
                    else unbind(source, binding, callback);
                    break;
                default:
                    callback.onReceiveValue(error("NOT_FOUND", "该来源操作不可用。"));
            }
        } catch (RuntimeException | IOException ignored) {
            callback.onReceiveValue(error("SERVICE_ERROR", UNAVAILABLE));
        }
    }

    private boolean initAdapter(ValueCallback<JSONObject> callback) throws IOException {
        if (!supportsProfile()) {
            callback.onReceiveValue(error("SERVICE_ERROR", UPDATE_REQUIRED));
            return false;
        }
        pruneProfiles();
        if (adapter == null) adapter = new MachunPortalAdapter(activity);
        return true;
    }

    private static boolean supportsProfile() {
        return WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE);
    }

    private boolean isBusy(Source source) {
        return (login != null && login.source == source) || syncing.containsKey(source)
                || (legacy != null && legacy.busy(source));
    }

    private Binding bindingFor(Source source) {
        String raw = preferences.getString(source.key, null);
        if (raw == null) return null;
        try {
            JSONObject saved = new JSONObject(raw);
            String profile = saved.getString("profile");
            if (!LegacyPortal.isSlot(source, profile)) {
                if (!profile.startsWith(PROFILE_PREFIX)) return null;
                UUID.fromString(profile.substring(PROFILE_PREFIX.length()));
            }
            JSONObject identity = readIdentity(saved.optJSONObject("identity"));
            return identity == null ? null : new Binding(profile, identity);
        } catch (JSONException | IllegalArgumentException ignored) {
            return null;
        }
    }

    private boolean saveBinding(Source source, String profile, JSONObject identity) {
        String saved = object("profile", profile, "identity", identity).toString();
        return preferences.edit().putString(source.key, saved).commit();
    }

    private void beginLegacyLogin(Source source, Binding previous, Bundle restored, ValueCallback<JSONObject> callback) {
        LegacyPortal.Slot slot = LegacyPortal.nextSlot(source, previous == null ? null : previous.profile);
        if (restored != null && !slot.name().equals(restored.getString("portal.slot"))) return;
        legacy.login(slot, restored, result -> {
            if (!result.optBoolean("ok") || result.isNull("value")) {
                callback.onReceiveValue(result);
                return;
            }
            JSONObject identity = readIdentity(result.optJSONObject("value"));
            if (identity == null || !saveBinding(source, slot.name(), identity)) {
                legacy.request(slot.name(), null, ignored -> callback.onReceiveValue(error("STORAGE_ERROR", STORAGE_ERROR)));
                return;
            }
            if (previous != null && LegacyPortal.isSlot(source, previous.profile)) {
                legacy.request(previous.profile, null, ignored -> callback.onReceiveValue(ok(identity)));
            } else {
                callback.onReceiveValue(ok(identity));
            }
        });
    }

    private void beginLogin(Source source, ValueCallback<JSONObject> callback) {
        String profile = dedicatedContext == null ? PROFILE_PREFIX + UUID.randomUUID() : null;
        Session session = new Session(source, profile, true);
        try {
            Browser browser = session.addBrowser();
            session.bindCallback = callback;
            login = session;
            session.mountLogin();
            browser.view.loadUrl(source.loginUrl);
        } catch (RuntimeException error) {
            if (login == session) login = null;
            session.close();
            if (session.profile != null) discardProfile(session.profile);
            throw error;
        }
    }

    private void confirm(Session session) {
        session.confirm.setEnabled(false);
        session.run(object("operation", "identify", "identity", JSONObject.NULL), 6_000, (result, verifiedBrowser) -> {
            if (login != session) return;
            JSONObject identity = readIdentity(result.optJSONObject("value"));
            if (!result.optBoolean("ok") || identity == null || verifiedBrowser == null) {
                session.confirm.setEnabled(true);
                showLoginError("尚未完成绑定", result.optString("error", UNAVAILABLE), null);
                return;
            }
            Binding previous = dedicatedContext == null ? bindingFor(session.source) : null;
            if (dedicatedContext == null && !saveBinding(session.source, session.profile, identity)) {
                session.confirm.setEnabled(true);
                showLoginError("尚未完成绑定", STORAGE_ERROR, null);
                return;
            }
            closeFirstSync(session.source);
            session.prepareForSync(verifiedBrowser);
            firstSync.put(session.source, session);
            if (dedicatedContext != null) {
                CookieManager.getInstance().flush();
                main.postDelayed(() -> {
                    if (firstSync.remove(session.source, session)) session.close();
                }, 120_000);
            }
            finishLogin(session, identity);
            if (previous != null) {
                if (LegacyPortal.isSlot(session.source, previous.profile)) legacy.request(previous.profile, null, ignored -> {});
                else discardProfile(previous.profile);
            }
        });
    }

    private void finishLogin(Session session, JSONObject identity) {
        if (login != session) return;
        login = null;
        if (identity == null) {
            session.close();
            if (session.profile != null) discardProfile(session.profile);
        }
        session.bindCallback.onReceiveValue(ok(identity == null ? JSONObject.NULL : identity));
        session.bindCallback = null;
    }

    private void sync(Source source, String profile, JSONObject request, ValueCallback<JSONObject> callback) {
        Session verified = firstSync.remove(source);
        Session session = verified == null ? new Session(source, profile, false) : verified;
        syncing.put(source, session);
        try {
            if (verified == null) {
                Browser browser = session.addBrowser();
                session.mountHidden(browser);
                browser.view.loadUrl(source.sessionUrl);
            }
            session.run(request, 30_000, (result, ignored) -> {
                if (syncing.remove(source) != session) return;
                session.close();
                callback.onReceiveValue(result);
            });
        } catch (RuntimeException error) {
            syncing.remove(source);
            session.close();
            throw error;
        }
    }

    private void unbind(Source source, Binding binding, ValueCallback<JSONObject> callback) {
        pruneProfiles();
        closeFirstSync(source);
        if (forgetBinding(source, callback)) discardProfile(binding.profile);
    }

    private boolean forgetBinding(Source source, ValueCallback<JSONObject> callback) {
        if (!preferences.edit().remove(source.key).commit()) {
            callback.onReceiveValue(error("STORAGE_ERROR", STORAGE_ERROR));
            return false;
        }
        callback.onReceiveValue(ok(true));
        return true;
    }

    @SuppressLint("RequiresFeature") // Both callers check MULTI_PROFILE for the lifetime of this process.
    private static boolean deleteProfile(String profile) {
        try {
            ProfileStore.getInstance().deleteProfile(profile);
            return true; // An absent profile already satisfies deletion.
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    @SuppressLint("RequiresFeature") // The portal operations require profile support before any profile is created.
    private void pruneProfiles() {
        if (prunedProfiles) return;
        prunedProfiles = true;
        Set<String> retained = new HashSet<>();
        for (Source source : Source.values()) {
            Binding binding = bindingFor(source);
            if (binding != null) retained.add(binding.profile);
        }
        try {
            for (String profile : ProfileStore.getInstance().getAllProfileNames()) {
                if (profile.startsWith(PROFILE_PREFIX) && !retained.contains(profile)) deleteProfile(profile);
            }
        } catch (RuntimeException ignored) {
            // A failed cleanup cannot make an orphaned profile reachable by any binding.
        }
    }

    @SuppressLint("RequiresFeature") // The profile came from a supported, already-open WebView.
    private void discardProfile(String profile) {
        if (deleteProfile(profile) || !WebViewFeature.isFeatureSupported(WebViewFeature.DELETE_BROWSING_DATA)) return;
        // Chromium can keep a loaded profile until process exit. Erase its site data now and
        // delete the unused profile directory at the start of the next process.
        try {
            var stored = ProfileStore.getInstance().getProfile(profile);
            if (stored != null) WebStorageCompat.deleteBrowsingData(stored.getWebStorage(), () -> {});
        } catch (RuntimeException ignored) {
            // This detached profile will be pruned before the app can open another portal session.
        }
    }

    private void closeFirstSync(Source source) {
        Session previous = firstSync.remove(source);
        if (previous != null) previous.close();
    }

    boolean navigateBack() {
        if (login == null) return false;
        if (login.closePopup()) return true;
        Browser current = login.current();
        if (current != null && current.view.canGoBack()) current.view.goBack();
        else finishLogin(login, null);
        return true;
    }

    void dispose() {
        if (legacy != null) legacy.dispose();
        if (login != null) finishLogin(login, null);
        for (Session session : new ArrayList<>(syncing.values())) session.close();
        for (Session session : firstSync.values()) session.close();
        syncing.clear();
        firstSync.clear();
    }

    private void showLoginError(String title, String message, Runnable retry) {
        if (activity.isFinishing() || activity.isDestroyed()) return;
        AlertDialog.Builder builder = new AlertDialog.Builder(activity).setTitle(title).setMessage(message)
                .setNegativeButton(retry == null ? "确定" : "关闭", null);
        if (retry != null) builder.setPositiveButton("重试", (dialog, which) -> retry.run());
        builder.show();
    }

    private int dp(int value) {
        return Math.round(value * activity.getResources().getDisplayMetrics().density);
    }

    private static boolean isHttps(Uri url) {
        if (url == null || !"https".equalsIgnoreCase(url.getScheme()) || url.getHost() == null) return false;
        String host = url.getHost().toLowerCase(Locale.ROOT);
        String authority = url.getEncodedAuthority().toLowerCase(Locale.ROOT);
        return url.getEncodedUserInfo() == null && (authority.equals(host) || authority.equals(host + ":443"));
    }

    private static JSONObject readIdentity(JSONObject result) {
        if (result == null || !(result.opt("id") instanceof String id) || id.isEmpty()
                || !(result.opt("label") instanceof String label) || label.isEmpty()) return null;
        if (id.length() > 4096 || label.length() > 4096) return null;
        JSONObject identity = object("id", id, "label", label);
        if (result.has("cardId")) {
            if (!(result.opt("cardId") instanceof String card) || card.isEmpty() || card.length() > 4096) return null;
            put(identity, "cardId", card);
        }
        return identity;
    }

    static JSONObject ok(Object value) { return object("ok", true, "value", value); }

    private static JSONObject error(String code, String message) {
        JSONObject result = object("ok", false, "code", code);
        put(result, "error", message);
        return result;
    }

    private static JSONObject busy() { return error("BUSY", "该来源正在处理，请等待完成。"); }

    private static JSONObject object(String first, Object value, String second, Object secondValue) {
        JSONObject object = new JSONObject();
        put(object, first, value);
        put(object, second, secondValue);
        return object;
    }

    private static void put(JSONObject object, String key, Object value) {
        try { object.put(key, value); }
        catch (JSONException error) { throw new IllegalStateException(error); }
    }

    private interface OperationResult { void complete(JSONObject result, Browser browser); }

    private static final class Browser {
        final WebView view;
        MachunPortalAdapter.Connection connection;
        MachunPortalAdapter.Page page;
        boolean loading = true;

        Browser(WebView view) { this.view = view; }

        Uri url() {
            String address = view.getUrl();
            return address == null ? null : Uri.parse(address);
        }
    }

    private final class Session {
        final Source source;
        final String profile;
        final ArrayList<Browser> browsers = new ArrayList<>();
        volatile boolean interactive;
        ValueCallback<JSONObject> bindCallback;
        LinearLayout overlay;
        FrameLayout browserHost;
        TextView host;
        Button close;
        Button confirm;
        final Map<View, Integer> obscuredViews = new IdentityHashMap<>();
        Call pending;
        JSONObject loadFailure;

        Session(Source source, String profile, boolean interactive) {
            this.source = source;
            this.profile = profile;
            this.interactive = interactive;
        }

        private final class Call {
            final JSONObject request;
            final OperationResult callback;
            final Set<MachunPortalAdapter.Page> rejected = new HashSet<>();
            final Runnable timeout = () -> completed(this, loadFailure == null
                    ? error("PORTAL_LOADING", "来源网页仍在加载，请稍后重试。") : loadFailure, null);
            boolean waiting;

            Call(JSONObject request, OperationResult callback) {
                this.request = request;
                this.callback = callback;
            }
        }

        void run(JSONObject request, long loadTimeout, OperationResult callback) {
            put(request, "source", source.key);
            Call call = new Call(request, callback);
            pending = call;
            main.postDelayed(call.timeout, loadTimeout);
            drive();
        }

        void drive() {
            Call call = pending;
            if (call == null || call.waiting) return;
            if (loadFailure != null && !interactive) {
                completed(call, loadFailure, null);
                return;
            }
            boolean loading = false;
            for (int index = browsers.size() - 1; index >= 0; index--) {
                Browser browser = browsers.get(index);
                MachunPortalAdapter.Page page = browser.page;
                boolean sameOrigin = source.contains(browser.url());
                loading |= browser.loading || (sameOrigin && page == null);
                if (!sameOrigin || browser.loading || page == null || call.rejected.contains(page)) continue;
                call.waiting = true;
                main.removeCallbacks(call.timeout);
                page.run(call.request, value -> {
                    if (pending != call) return;
                    call.waiting = false;
                    String code = value.optString("code");
                    if (!browsers.contains(browser) || browser.page != page || !source.contains(browser.url())
                            || "PORTAL_LOADING".equals(code)
                            || (interactive && "AUTH_REQUIRED".equals(code))) {
                        call.rejected.add(page);
                        main.postDelayed(call.timeout, 6_000);
                        drive();
                    } else {
                        completed(call, value, browser);
                    }
                });
                return;
            }
            if (!loading) {
                completed(call, error("AUTH_REQUIRED", interactive ? LOGIN_REQUIRED : AUTH_REQUIRED), null);
            }
        }

        private void completed(Call call, JSONObject result, Browser browser) {
            if (pending != call) return;
            pending = null;
            main.removeCallbacks(call.timeout);
            call.callback.complete(result, browser);
        }

        @SuppressLint({"SetJavaScriptEnabled", "RequiresFeature"}) // Only provider pages use this view, after feature checks.
        Browser addBrowser() {
            WebView view = new WebView(dedicatedContext == null ? activity : dedicatedContext);
            Browser browser = new Browser(view);
            try {
                if (profile != null && browsers.isEmpty()) WebViewCompat.setProfile(view, profile);
                // A popup automatically inherits its opener's native browser context.
                WebSettings settings = view.getSettings();
                settings.setJavaScriptEnabled(true);
                settings.setDomStorageEnabled(true);
                settings.setAllowFileAccess(false);
                settings.setAllowContentAccess(false);
                settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
                settings.setSupportMultipleWindows(interactive);
                settings.setJavaScriptCanOpenWindowsAutomatically(interactive);
                CookieManager.getInstance().setAcceptThirdPartyCookies(view, interactive);
                view.setWebViewClient(new PortalClient(browser));
                view.setWebChromeClient(new PortalChrome());
                browsers.add(browser);
                browser.connection = adapter.connect(view, source.origin, page -> {
                    if (!browsers.contains(browser)) return;
                    browser.page = page;
                    drive();
                });
                return browser;
            } catch (RuntimeException error) {
                browsers.remove(browser);
                view.destroy();
                throw error;
            }
        }

        void mountLogin() {
            overlay = new LinearLayout(activity);
            overlay.setOrientation(LinearLayout.VERTICAL);
            overlay.setBackgroundColor(activity.getColor(R.color.workspace_background));
            overlay.setClickable(true);
            LinearLayout bar = new LinearLayout(activity);
            bar.setGravity(Gravity.CENTER_VERTICAL);
            bar.setMinimumHeight(dp(60));
            close = new Button(activity);
            close.setText("×");
            close.setContentDescription("关闭登录");
            close.setOnClickListener(view -> { if (!closePopup()) finishLogin(this, null); });
            bar.addView(close);
            LinearLayout headings = new LinearLayout(activity);
            headings.setOrientation(LinearLayout.VERTICAL);
            headings.setGravity(Gravity.CENTER_HORIZONTAL);
            TextView title = new TextView(activity);
            title.setText(source.title);
            title.setTextSize(18);
            headings.addView(title);
            host = new TextView(activity);
            host.setSingleLine(true);
            host.setEllipsize(TextUtils.TruncateAt.MIDDLE);
            host.setGravity(Gravity.CENTER);
            headings.addView(host, new LinearLayout.LayoutParams(MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            bar.addView(headings, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
            confirm = new Button(activity);
            confirm.setText("确认绑定");
            confirm.setOnClickListener(view -> confirm(this));
            bar.addView(confirm);
            overlay.addView(bar, new LinearLayout.LayoutParams(MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            browserHost = new FrameLayout(activity);
            overlay.addView(browserHost, new LinearLayout.LayoutParams(MATCH_PARENT, 0, 1));
            for (int i = 0; i < parent.getChildCount(); i++) {
                View other = parent.getChildAt(i);
                obscuredViews.put(other, other.getImportantForAccessibility());
                other.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            }
            parent.addView(overlay, new FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT));
            showCurrent();
        }

        void mountHidden(Browser browser) {
            removeFromParent(browser.view);
            browser.view.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            browser.view.setFocusable(false);
            browser.view.setAlpha(0f);
            if (dedicatedContext == null) parent.addView(browser.view, 0, new FrameLayout.LayoutParams(1, 1));
        }

        void prepareForSync(Browser browser) {
            interactive = false;
            for (Browser other : new ArrayList<>(browsers)) if (other != browser) remove(other);
            browser.view.getSettings().setSupportMultipleWindows(false);
            browser.view.getSettings().setJavaScriptCanOpenWindowsAutomatically(false);
            CookieManager.getInstance().setAcceptThirdPartyCookies(browser.view, false);
            unmountLogin();
            mountHidden(browser);
        }

        Browser current() { return browsers.isEmpty() ? null : browsers.get(browsers.size() - 1); }

        void showCurrent() {
            if (!interactive || browserHost == null || current() == null) return;
            Browser active = current();
            for (Browser browser : browsers) {
                if (browser.view.getParent() != browserHost) browserHost.addView(browser.view,
                        new FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT));
                browser.view.setImportantForAccessibility(browser == active ? View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
                        : View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            }
            active.view.bringToFront();
            updateHost(active, active.view.getUrl());
            close.setContentDescription(browsers.size() > 1 ? "关闭弹窗" : "关闭登录");
        }

        void updateHost(Browser browser, String address) {
            if (!interactive || host == null || browser != current()) return;
            Uri url = Uri.parse(address == null ? "" : address);
            String display = isHttps(url) ? url.getHost() : address == null && browsers.size() == 1 ? source.host : "";
            host.setText(display);
        }

        boolean closePopup() {
            if (browsers.size() < 2) return false;
            remove(current());
            showCurrent();
            drive();
            return true;
        }

        void remove(Browser browser) {
            if (!browsers.remove(browser)) return;
            browser.page = null;
            browser.connection.close();
            browser.view.stopLoading();
            removeFromParent(browser.view);
            browser.view.destroy();
        }

        void close() {
            if (pending != null) {
                main.removeCallbacks(pending.timeout);
                pending = null;
            }
            unmountLogin();
            for (Browser browser : new ArrayList<>(browsers)) remove(browser);
        }

        void unmountLogin() {
            if (overlay == null) return;
            InputMethodManager keyboard = activity.getSystemService(InputMethodManager.class);
            if (keyboard != null) keyboard.hideSoftInputFromWindow(overlay.getWindowToken(), 0);
            parent.removeView(overlay);
            for (Map.Entry<View, Integer> entry : obscuredViews.entrySet()) {
                entry.getKey().setImportantForAccessibility(entry.getValue());
            }
            obscuredViews.clear();
            overlay = null;
            browserHost = null;
            host = null;
            close = null;
            confirm = null;
        }

        private boolean allows(Uri uri, boolean mainFrame) {
            if (interactive && ("about:blank".equals(uri.toString())
                    || (!mainFrame && "about:srcdoc".equals(uri.toString())))) return true;
            return isHttps(uri) && !"appassets.androidplatform.net".equalsIgnoreCase(uri.getHost())
                    && (interactive || !mainFrame || source.contains(uri));
        }

        private void navigationFailed(Browser browser, JSONObject failure) {
            if (!browsers.contains(browser)) return;
            browser.loading = false;
            browser.page = null;
            if (!interactive) loadFailure = failure;
            browser.connection.pageStarted();
            if (!interactive) {
                drive();
            } else if (browser == current() && pending == null && login == this) {
                showLoginError("无法打开来源网页", UNAVAILABLE, () -> {
                    if (login == this && !closePopup()) browser.view.loadUrl(source.loginUrl);
                });
            }
        }

        private final class PortalClient extends WebViewClient {
            final Browser browser;
            final boolean adaptRin;

            PortalClient(Browser browser) {
                this.browser = browser;
                adaptRin = source == Source.RIN && RinWebCompat.needed(browser.view.getSettings().getUserAgentString());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (allows(request.getUrl(), request.isForMainFrame())) return false;
                if (request.isForMainFrame() && !interactive) navigationFailed(browser, error("AUTH_REQUIRED", AUTH_REQUIRED));
                return true;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (adaptRin && !request.isForMainFrame()) return RinWebCompat.entry(request);
                if (!request.isForMainFrame() || allows(request.getUrl(), true)) return null;
                return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                if (!browsers.contains(browser)) return;
                browser.loading = true;
                browser.page = null;
                browser.connection.pageStarted();
                if (!allows(Uri.parse(url), true)) {
                    view.stopLoading();
                    navigationFailed(browser, error("AUTH_REQUIRED", AUTH_REQUIRED));
                    return;
                }
                updateHost(browser, url);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (!browsers.contains(browser) || !url.equals(view.getUrl())) return;
                browser.loading = false;
                browser.connection.pageFinished(url);
                updateHost(browser, url);
                drive();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError failure) {
                if (request.isForMainFrame()) navigationFailed(browser, error("SERVICE_ERROR", UNAVAILABLE));
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (!browsers.contains(browser)) return true;
                if (interactive) {
                    remove(browser);
                    if (browsers.isEmpty()) finishLogin(Session.this, null);
                    else { showCurrent(); drive(); }
                } else {
                    loadFailure = error("SERVICE_ERROR", UNAVAILABLE);
                    remove(browser);
                    drive();
                }
                return true;
            }
        }

        private final class PortalChrome extends WebChromeClient {
            @Override
            public boolean onCreateWindow(WebView opener, boolean dialog, boolean userGesture, Message result) {
                if (!interactive || current() == null || opener != current().view || browsers.size() >= 4) return false;
                String address = opener.getUrl();
                if (!userGesture && (address == null || !source.contains(Uri.parse(address)))) return false;
                try {
                    Browser popup = addBrowser();
                    showCurrent();
                    ((WebView.WebViewTransport) result.obj).setWebView(popup.view);
                    result.sendToTarget();
                    return true;
                } catch (RuntimeException ignored) {
                    return false;
                }
            }

            @Override
            public void onCloseWindow(WebView view) {
                for (int index = 1; index < browsers.size(); index++) {
                    Browser popup = browsers.get(index);
                    if (view != popup.view) continue;
                    remove(popup);
                    showCurrent();
                    drive();
                    return;
                }
            }
        }
    }

    private static void removeFromParent(View view) {
        if (view.getParent() instanceof ViewGroup group) group.removeView(view);
    }
}
