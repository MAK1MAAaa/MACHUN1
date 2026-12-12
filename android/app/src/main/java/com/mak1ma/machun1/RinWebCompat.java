package com.mak1ma.machun1;

import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Compatibility for the OrderedDict class initializer in Rin's public entry module. */
final class RinWebCompat {
    private static final Pattern CHROME = Pattern.compile("\\bChrome/([0-9]{2,3})\\.");
    private static final Pattern ENTRY = Pattern.compile("/assets/index-[A-Za-z0-9_-]+\\.js");
    private static final Pattern INIT = Pattern.compile(
            "extends Map\\{static\\{([A-Za-z_$][A-Za-z0-9_$]*)\\(this,`OrderedDict`\\)\\}");
    // The signed-in view uses String.at to mask card numbers. Its Markdown
    // renderer also uses Array.at and Object.hasOwn, absent in WebView 91.
    private static final String FALLBACKS = """
            (() => {
                function at(index) {
                    const offset = Math.trunc(+index) || 0;
                    const i = offset < 0 ? this.length + offset : offset;
                    return i < 0 || i >= this.length ? undefined : this[i];
                }
                for (const type of [Array, String]) {
                    if (!type.prototype.at) Object.defineProperty(type.prototype, 'at',
                        { value: at, writable: true, configurable: true });
                }
                if (!Object.hasOwn) Object.defineProperty(Object, 'hasOwn', {
                    value: (obj, key) => Object.prototype.hasOwnProperty.call(obj, key),
                    writable: true, configurable: true
                });
            })();
            """;

    static boolean needed(String userAgent) {
        Matcher chrome = CHROME.matcher(userAgent);
        return chrome.find() && Integer.parseInt(chrome.group(1)) < 94;
    }

    static WebResourceResponse entry(WebResourceRequest request) {
        Uri url = request.getUrl();
        if (request.isForMainFrame() || !"GET".equals(request.getMethod())
                || !"https".equals(url.getScheme()) || !"portal.naominet.live".equals(url.getEncodedAuthority())
                || url.getEncodedQuery() != null || url.getEncodedFragment() != null
                || !ENTRY.matcher(url.getEncodedPath()).matches()) return null;

        // Only fetch the immutable public module. Do not forward cookies, credentials
        // or redirects. All other resources and login requests stay in WebView.
        try {
            HttpURLConnection connection = MachunNativeServices.openConnection(url.toString(), 15_000);
            try {
                if (connection.getResponseCode() != 200 || connection.getContentType() == null) return null;
                String mime = connection.getContentType().split(";", 2)[0].trim();
                if (!mime.equalsIgnoreCase("text/javascript") && !mime.equalsIgnoreCase("application/javascript")) return null;
                try (InputStream stream = connection.getInputStream()) {
                    String script = new String(MachunNativeServices.readBounded(stream, 4 * 1024 * 1024), StandardCharsets.UTF_8);
                    // A private static field evaluates the same expression once at class definition time.
                    Matcher initializer = INIT.matcher(script);
                    String compatible = initializer.find()
                            ? FALLBACKS + initializer.replaceFirst("extends Map{static #machunInit=$1(this,`OrderedDict`);")
                            : script;
                    return new WebResourceResponse(mime, "UTF-8",
                            new ByteArrayInputStream(compatible.getBytes(StandardCharsets.UTF_8)));
                }
            } finally {
                connection.disconnect();
            }
        } catch (IOException ignored) {
            return null;
        }
    }
}
