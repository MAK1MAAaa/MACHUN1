package com.mak1ma.machun1;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ProviderInfo;
import android.graphics.Bitmap;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Process;
import android.util.Base64;
import android.view.Gravity;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.window.OnBackInvokedDispatcher;

import androidx.webkit.WebViewAssetLoader;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

public final class MainActivity extends Activity {
    private static final String HOST = WebViewAssetLoader.DEFAULT_DOMAIN;
    private static final String ORIGIN = "https://" + HOST;
    private static final String PAGE = "/index.html";
    private static final String CHART_PACK = "chart-preview/charts.bin";
    private static final Pattern CHART_RANGE = Pattern.compile("bytes=([0-9]{1,10})-([0-9]{1,10})");
    private static final String REGION_PREFERENCE = "workspaceRegion";
    private static final String[] EXTERNAL_HOSTS = {
            "maimai.lxns.net", "portal.mumur.net", "portal.naominet.live", "u.otogame.net"
    };
    private static final String CONTENT_POLICY = "default-src 'none'; script-src 'self'; "
            + "style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; "
            + "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
    private static final int OPEN_DOCUMENT = 1;
    private static final int SAVE_DOCUMENT = 2;
    private static final int MAX_EXPORT_BYTES = 32 * 1024 * 1024;
    private static final int MAX_BASE64_LENGTH = ((MAX_EXPORT_BYTES + 2) / 3) * 4;
    private static final int MAX_MESSAGE_LENGTH = MAX_BASE64_LENGTH + 2048;

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private FrameLayout content;
    private WebView webView;
    private WebMessagePort workspacePort;
    private MachunPortalSessions portalSessions;
    private String currentRegion;
    private ValueCallback<Uri[]> openDocument;
    private PendingExport pendingExport;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        content = createContent(this);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::navigateBack);
        }
        openWorkspace();
        if (portalSessions != null && savedInstanceState != null) portalSessions.restoreLogin(savedInstanceState);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (portalSessions != null) portalSessions.saveLogin(out);
    }

    static FrameLayout createContent(Activity activity) {
        FrameLayout content = new FrameLayout(activity);
        content.setBackgroundColor(activity.getColor(R.color.workspace_background));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            activity.getWindow().setDecorFitsSystemWindows(false);
            content.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets safe = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        activity.setContentView(content);
        content.requestApplyInsets();
        return content;
    }

    private void openWorkspace() {
        try {
            webView = new WebView(this);
        } catch (RuntimeException unavailable) {
            TextView error = new TextView(this);
            error.setText(R.string.webview_unavailable);
            error.setGravity(Gravity.CENTER);
            error.setPadding(24, 24, 24, 24);
            content.addView(error, matchParent());
            return;
        }
        MachunNativeServices services = new MachunNativeServices(getApplicationContext());
        portalSessions = new MachunPortalSessions(this, content);
        WebViewAssetLoader assets = new WebViewAssetLoader.Builder()
                .addPathHandler("/", new WebViewAssetLoader.AssetsPathHandler(this)).build();
        webView.setBackgroundColor(getColor(R.color.workspace_background));
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        webView.setWebViewClient(new WorkspaceClient(assets, services));
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                chooseFile(view, callback, params);
                return true;
            }
        });
        content.addView(webView, matchParent());
        String savedRegion = getPreferences(MODE_PRIVATE).getString(REGION_PREFERENCE, "cn");
        currentRegion = "jp".equals(savedRegion) ? "jp" : "cn";
        webView.loadUrl(ORIGIN + PAGE + "?region=" + currentRegion);
    }

    private void closeWorkspacePort() {
        if (workspacePort == null) return;
        workspacePort.close();
        workspacePort = null;
    }

    private static FrameLayout.LayoutParams matchParent() {
        return new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT);
    }

    private static boolean isAppOrigin(Uri url) {
        return "https".equals(url.getScheme()) && HOST.equals(url.getAuthority());
    }

    private static String regionOf(String address) {
        if (address == null) return null;
        Uri url = Uri.parse(address);
        if (!isAppOrigin(url) || !("/".equals(url.getPath()) || PAGE.equals(url.getPath()))) return null;
        List<String> regions = url.getQueryParameters("region");
        if (regions.isEmpty()) return "cn";
        if (regions.size() != 1) return null;
        String region = regions.get(0);
        return ("cn".equals(region) || "jp".equals(region)) ? region : null;
    }

    private final class WorkspaceClient extends WebViewClient {
        private final WebViewAssetLoader assets;
        private final MachunNativeServices services;

        WorkspaceClient(WebViewAssetLoader assets, MachunNativeServices services) {
            this.assets = assets;
            this.services = services;
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (!request.isForMainFrame()) return true;
            Uri url = request.getUrl();
            if (regionOf(url.toString()) != null) return false;
            if (request.hasGesture() && "https".equals(url.getScheme())
                    && Arrays.asList(EXTERNAL_HOSTS).contains(url.getAuthority())) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE));
                } catch (ActivityNotFoundException ignored) {
                    // The current workspace stays open when no browser is available.
                }
            }
            return true;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (!isAppOrigin(url) || !"GET".equals(request.getMethod())) return unavailable(403);
            String path = url.getPath();
            if (path == null || path.contains("\\") || path.indexOf(0) >= 0
                    || url.getPathSegments().stream().anyMatch(part -> ".".equals(part) || "..".equals(part))) {
                return unavailable(403);
            }
            if (path.startsWith("/api/covers/") && !request.isForMainFrame()) {
                WebResourceResponse cover = services.coverResponse(url);
                return cover == null ? unavailable(404) : cover;
            }
            if (("/" + CHART_PACK).equals(path)) return chartBlock(request);
            boolean page = "/".equals(path) || PAGE.equals(path);
            if (!page && !path.startsWith("/assets/") && !path.startsWith("/fonts/")
                    && !"/chart-preview/index.json".equals(path)) return unavailable(404);
            if (page && regionOf(url.toString()) == null) return unavailable(403);
            Uri asset = "/".equals(path) ? url.buildUpon().path(PAGE).build() : url;
            WebResourceResponse result = assets.shouldInterceptRequest(asset);
            if (result == null || result.getData() == null) return unavailable(404);
            if (page) {
                Map<String, String> headers = new HashMap<>();
                if (result.getResponseHeaders() != null) headers.putAll(result.getResponseHeaders());
                headers.put("Content-Security-Policy", CONTENT_POLICY);
                headers.put("X-Content-Type-Options", "nosniff");
                result.setResponseHeaders(headers);
            }
            return result;
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            closeWorkspacePort();
            currentRegion = regionOf(url);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            String region = regionOf(url);
            if (view != webView || region == null || !region.equals(currentRegion)
                    || !url.equals(view.getUrl()) || workspacePort != null) return;
            getPreferences(MODE_PRIVATE).edit().putString(REGION_PREFERENCE, region).apply();

            // The platform channel is available since API 23. Only the bundled main document
            // receives a port, and a navigation invalidates even replies still in flight.
            WebMessagePort[] ports = view.createWebMessageChannel();
            WebMessagePort channel = ports[0];
            workspacePort = channel;
            channel.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                @Override
                public void onMessage(WebMessagePort port, WebMessage message) {
                    if (channel == workspacePort && region.equals(currentRegion)) {
                        receive(message.getData(), channel, region, services);
                    }
                }
            });
            view.postWebMessage(new WebMessage("machunAndroid", new WebMessagePort[]{ports[1]}), Uri.parse(ORIGIN));
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            closeWorkspacePort();
            content.removeView(view);
            view.destroy();
            webView = null;
            recreate();
            return true;
        }
    }

    // WebViewAssetLoader serves whole files. The preview reader requests one gzip block at a time.
    private WebResourceResponse chartBlock(WebResourceRequest request) {
        String range = "";
        for (var header : request.getRequestHeaders().entrySet()) {
            if ("Range".equalsIgnoreCase(header.getKey())) range = header.getValue();
        }
        var match = CHART_RANGE.matcher(range);
        if (!match.matches()) return unavailable(416);
        long offset = Long.parseLong(match.group(1));
        long end = Long.parseLong(match.group(2));
        long length = end - offset + 1;
        if (length <= 0 || length > 1024 * 1024) return unavailable(416);
        try (var asset = getAssets().openFd(CHART_PACK);
             var stream = new DataInputStream(asset.createInputStream())) {
            if (end >= asset.getLength() || stream.skip(offset) != offset) return unavailable(416);
            byte[] block = new byte[(int) length];
            stream.readFully(block);
            var headers = new HashMap<String, String>();
            headers.put("Content-Range", "bytes " + offset + "-" + end + "/" + asset.getLength());
            headers.put("Cache-Control", "no-store");
            return new WebResourceResponse("application/octet-stream", null, 206, "Partial Content",
                    headers, new ByteArrayInputStream(block));
        } catch (IOException unavailable) {
            return unavailable(404);
        }
    }

    private static WebResourceResponse unavailable(int status) {
        return new WebResourceResponse("text/plain", "UTF-8", status,
                status == 403 ? "Forbidden" : status == 416 ? "Range Not Satisfiable" : "Not Found", Collections.emptyMap(),
                new ByteArrayInputStream(new byte[0]));
    }

    private void receive(String payload, WebMessagePort proxy, String region, MachunNativeServices services) {
        if (payload == null || payload.length() > MAX_MESSAGE_LENGTH) return;
        long id = 0;
        try {
            JSONObject message = new JSONObject(payload);
            Object requestId = message.opt("id");
            if (!(requestId instanceof Integer || requestId instanceof Long)) return;
            id = ((Number) requestId).longValue();
            if (id <= 0) return;
            String operation = message.getString("operation");
            JSONObject params = message.getJSONObject("params");
            if (params.has("region") && !region.equals(params.opt("region"))) {
                reply(proxy, id, null, "工作区区服无效。");
                return;
            }
            if ("file.export".equals(operation)) {
                beginExport(proxy, id, params);
                return;
            }
            long request = id;
            if (operation.startsWith("portal.")) {
                if (!"jp".equals(region) || !region.equals(params.remove("region"))) {
                    reply(proxy, id, null, "日服来源请求的区服无效。");
                    return;
                }
                portalSessions.perform(operation, params, region, result -> reply(proxy, request, result, null));
                return;
            }
            worker.execute(() -> {
                try {
                    Object value = services.perform(operation, params, region);
                    runOnUiThread(() -> reply(proxy, request, value, null));
                } catch (Exception ignored) {
                    runOnUiThread(() -> reply(proxy, request, null, "本机操作失败，请稍后重试。"));
                }
            });
        } catch (JSONException ignored) {
            if (id > 0) reply(proxy, id, null, "无效的应用请求。");
        }
    }

    private void reply(WebMessagePort proxy, long id, Object value, String error) {
        if (isDestroyed() || proxy != workspacePort) return;
        try {
            JSONObject message = new JSONObject().put("id", id);
            if (error == null) message.put("value", value == null ? JSONObject.NULL : value);
            else message.put("error", error);
            proxy.postMessage(new WebMessage(message.toString()));
        } catch (JSONException | IllegalStateException ignored) {
            // The originating document may already have been replaced by a region switch.
        }
    }

    private void chooseFile(WebView view, ValueCallback<Uri[]> callback, WebChromeClient.FileChooserParams params) {
        if (view != webView || currentRegion == null || openDocument != null || pendingExport != null
                || params.getMode() != WebChromeClient.FileChooserParams.MODE_OPEN) {
            callback.onReceiveValue(null);
            return;
        }
        boolean acceptsCsv = Arrays.stream(params.getAcceptTypes()).anyMatch(type -> type.endsWith("csv"));
        String[] types = acceptsCsv
                ? new String[]{"application/json", "text/csv", "text/plain", "application/vnd.ms-excel"}
                : new String[]{"application/json", "text/plain"};
        Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*")
                .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_MIME_TYPES, types)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            openDocument = callback;
            startActivityForResult(picker, OPEN_DOCUMENT);
        } catch (ActivityNotFoundException | SecurityException ignored) {
            openDocument = null;
            callback.onReceiveValue(null);
        }
    }

    private boolean hasDocumentGrant(Uri uri, int mode) {
        if (uri == null || !"content".equals(uri.getScheme()) || uri.getAuthority() == null
                || checkUriPermission(uri, Process.myPid(), Process.myUid(), mode) != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        ProviderInfo provider = getPackageManager().resolveContentProvider(uri.getAuthority(), 0);
        return provider == null || !getPackageName().equals(provider.packageName);
    }

    private static final class PendingExport {
        final WebMessagePort proxy;
        final long id;
        byte[] data;

        PendingExport(WebMessagePort proxy, long id) {
            this.proxy = proxy;
            this.id = id;
        }
    }

    private void beginExport(WebMessagePort proxy, long id, JSONObject params) {
        if (openDocument != null || pendingExport != null) {
            reply(proxy, id, null, "请先关闭正在显示的文件选择器。");
            return;
        }
        String filename = params.optString("filename", "");
        String mime = params.optString("mime", "");
        String encoded = params.optString("base64", "");
        String lowerName = filename.toLowerCase(Locale.ROOT);
        boolean validFormat = (lowerName.endsWith(".png") && "image/png".equals(mime))
                || (lowerName.endsWith(".json") && "application/json".equals(mime));
        if (!"save".equals(params.opt("action")) || !validFormat || filename.startsWith(".")
                || filename.getBytes(StandardCharsets.UTF_8).length > 200 || filename.contains("/")
                || filename.contains("\\") || filename.chars().anyMatch(Character::isISOControl)
                || encoded.isEmpty() || encoded.length() > MAX_BASE64_LENGTH) {
            reply(proxy, id, null, "导出的文件格式无效或过大。");
            return;
        }
        PendingExport request = new PendingExport(proxy, id);
        pendingExport = request;
        worker.execute(() -> {
            try {
                byte[] data = Base64.decode(encoded, Base64.DEFAULT);
                if (data.length == 0 || data.length > MAX_EXPORT_BYTES) throw new IllegalArgumentException();
                runOnUiThread(() -> chooseExportDestination(request, filename, mime, data));
            } catch (IllegalArgumentException ignored) {
                runOnUiThread(() -> finishExport(request, null, "导出的文件格式无效或过大。"));
            }
        });
    }

    private void chooseExportDestination(PendingExport request, String filename, String mime, byte[] data) {
        if (pendingExport != request || isDestroyed()) return;
        request.data = data;
        Intent picker = new Intent(Intent.ACTION_CREATE_DOCUMENT).setType(mime)
                .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE, filename)
                .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        try {
            startActivityForResult(picker, SAVE_DOCUMENT);
        } catch (ActivityNotFoundException | SecurityException ignored) {
            finishExport(request, null, "无法打开系统文件选择器。");
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent result) {
        super.onActivityResult(requestCode, resultCode, result);
        if (requestCode == LegacyPortalClient.LOGIN && portalSessions != null) {
            portalSessions.onLoginResult(resultCode, result);
            return;
        }
        Uri uri = resultCode == RESULT_OK && result != null ? result.getData() : null;
        if (requestCode == OPEN_DOCUMENT && openDocument != null) {
            ValueCallback<Uri[]> callback = openDocument;
            openDocument = null;
            callback.onReceiveValue(hasDocumentGrant(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    ? new Uri[]{uri} : null);
        } else if (requestCode == SAVE_DOCUMENT && pendingExport != null) {
            PendingExport request = pendingExport;
            if (resultCode != RESULT_OK) finishExport(request, "cancelled", null);
            else if (!hasDocumentGrant(uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION)) {
                finishExport(request, null, "无法写入所选文件。");
            } else worker.execute(() -> writeExport(request, uri));
        }
    }

    private void writeExport(PendingExport request, Uri uri) {
        try (OutputStream output = getContentResolver().openOutputStream(uri)) {
            if (output == null) throw new IllegalStateException();
            output.write(request.data);
        } catch (Exception ignored) {
            runOnUiThread(() -> finishExport(request, null, "无法写入所选文件。"));
            return;
        }
        runOnUiThread(() -> finishExport(request, "completed", null));
    }

    private void finishExport(PendingExport request, String value, String error) {
        if (pendingExport != request) return;
        pendingExport = null;
        reply(request.proxy, request.id, value, error);
    }

    private void navigateBack() {
        if (portalSessions != null && portalSessions.navigateBack()) return;
        if (webView == null) {
            finish();
            return;
        }
        webView.evaluateJavascript("""
                (() => {
                    const dialogs = document.querySelectorAll('dialog[open]');
                    const dialog = document.activeElement.closest('dialog[open]') || dialogs[dialogs.length - 1];
                    if (!dialog) return false;
                    if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
                    return true;
                })()
                """, handled -> {
            if (isDestroyed() || isFinishing() || "true".equals(handled)) return;
            if (webView.canGoBack()) webView.goBack();
            else finish();
        });
    }

    // API 33 and later register an OnBackInvokedDispatcher callback.
    @SuppressLint("GestureBackNavigation")
    @Override
    public void onBackPressed() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) navigateBack();
    }

    @Override
    protected void onDestroy() {
        closeWorkspacePort();
        if (portalSessions != null) portalSessions.dispose();
        portalSessions = null;
        if (openDocument != null) openDocument.onReceiveValue(null);
        openDocument = null;
        pendingExport = null;
        worker.shutdown();
        if (webView != null) {
            content.removeView(webView);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
