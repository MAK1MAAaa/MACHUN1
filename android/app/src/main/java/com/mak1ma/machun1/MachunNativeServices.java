package com.mak1ma.machun1;

import android.content.Context;
import android.content.res.AssetManager;
import android.net.Uri;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import android.util.Base64;
import android.webkit.WebResourceResponse;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;
import java.util.zip.GZIPInputStream;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class MachunNativeServices {
    private static final int WORKSPACE_LIMIT = 32 * 1024 * 1024;
    private static final int RESPONSE_LIMIT = 16 * 1024 * 1024;
    private static final int CHART_BLOCK_LIMIT = 1024 * 1024;
    private static final String CHART_PACK = "chart-preview/charts.bin";
    private static final int TOKEN_LIMIT = 4096;
    private static final int NONCE_BYTES = 12;
    private static final String PLAYER_URL = "https://maimai.lxns.net/api/v0/user/chunithm/player";
    private static final Object STORAGE_LOCK = new Object();
    private static MachunCoverCache sharedCovers;

    private final File dataDirectory;
    private final AssetManager assets;
    private final MachunCoverCache covers;

    MachunNativeServices(Context context) {
        dataDirectory = context.getNoBackupFilesDir();
        assets = context.getAssets();
        synchronized (STORAGE_LOCK) {
            if (sharedCovers == null) sharedCovers = new MachunCoverCache(new File(context.getCacheDir(), "jackets"));
            covers = sharedCovers;
        }
    }

    Object perform(String operation, JSONObject params, String region) throws Exception {
        if (!("cn".equals(region) || "jp".equals(region)) || !region.equals(params.optString("region"))) {
            throw new IllegalArgumentException("工作区区服无效。");
        }
        switch (operation) {
            case "storage.read":
                synchronized (STORAGE_LOCK) {
                    byte[] data = read(storageFile(params, region), WORKSPACE_LIMIT);
                    return data == null ? JSONObject.NULL : new JSONObject(new String(data, StandardCharsets.UTF_8));
                }
            case "storage.write":
                synchronized (STORAGE_LOCK) {
                    byte[] data = params.getJSONObject("value").toString().getBytes(StandardCharsets.UTF_8);
                    if (data.length > WORKSPACE_LIMIT) throw new IOException("本地数据过大。");
                    write(storageFile(params, region), data);
                    return true;
                }
            case "token.present":
                return readToken(region) != null;
            case "token.write":
                if (!params.has("token")) throw new IllegalArgumentException("缺少落雪 Token。");
                saveToken(region, params.isNull("token") ? null : validToken(params.get("token")));
                return true;
            case "lxns.request":
                if (!(params.opt("scores") instanceof Boolean)) throw new IllegalArgumentException("落雪请求无效。");
                String token = params.has("token") ? validToken(params.get("token")) : readToken(region);
                return requestLxns(params.getBoolean("scores"), token);
            case "covers.status":
            case "covers.cached":
            case "covers.start":
                return covers.request(operation, params.has("filenames") ? params.getJSONArray("filenames") : null);
            case "chartPreview.index":
                try (var pack = assets.openFd(CHART_PACK);
                     InputStream index = assets.open("chart-preview/index.json")) {
                    if (pack.getLength() == 0) return JSONObject.NULL;
                    return new JSONObject(new String(readBounded(index, CHART_BLOCK_LIMIT), StandardCharsets.UTF_8));
                } catch (FileNotFoundException missing) {
                    return JSONObject.NULL;
                }
            case "chartPreview.inflate":
                return inflateChart(params);
            default:
                throw new IllegalArgumentException("该操作在 Android 版上不可用。");
        }
    }

    private String inflateChart(JSONObject params) throws IOException {
        if (!(params.opt("offset") instanceof Integer offset) || offset < 0
                || !(params.opt("length") instanceof Integer length) || length < 1 || length > CHART_BLOCK_LIMIT) {
            throw new IllegalArgumentException("谱面读取范围无效。");
        }
        // Read just one gzip member. Adjacent entries are independent songs and difficulties.
        byte[] block = new byte[length];
        try (var input = new DataInputStream(assets.open(CHART_PACK, AssetManager.ACCESS_RANDOM))) {
            if (input.skipBytes(offset) != offset) throw new IOException("谱面偏移无效。");
            input.readFully(block);
        }
        try (var chart = new GZIPInputStream(new ByteArrayInputStream(block))) {
            return Base64.encodeToString(readBounded(chart, 4 * CHART_BLOCK_LIMIT), Base64.NO_WRAP);
        }
    }

    WebResourceResponse coverResponse(Uri uri) {
        return covers.response(uri);
    }

    private AtomicFile storageFile(JSONObject params, String region) {
        String key = params.optString("key");
        boolean browserSources = "jp".equals(region) && "browserSources".equals(key);
        if (!"workspace".equals(key) && !"source".equals(key) && !browserSources) {
            throw new IllegalArgumentException("本地数据请求无效。");
        }
        return new AtomicFile(new File(dataDirectory, region + "-" + key + ".json"));
    }

    private AtomicFile tokenFile(String region) {
        return new AtomicFile(new File(dataDirectory, region + "-lxns-token.bin"));
    }

    private String readToken(String region) throws Exception {
        synchronized (STORAGE_LOCK) {
            byte[] data = read(tokenFile(region), TOKEN_LIMIT + NONCE_BYTES + 16);
            if (data == null) return null;
            if (data.length <= NONCE_BYTES + 16) throw new IOException("无法读取落雪 Token。");
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, tokenKey(region, false), new GCMParameterSpec(128, data, 0, NONCE_BYTES));
            return validToken(new String(cipher.doFinal(data, NONCE_BYTES, data.length - NONCE_BYTES), StandardCharsets.UTF_8));
        }
    }

    private void saveToken(String region, String token) throws Exception {
        synchronized (STORAGE_LOCK) {
            AtomicFile file = tokenFile(region);
            if (token == null) {
                file.delete();
                if (read(file, TOKEN_LIMIT + NONCE_BYTES + 16) != null) throw new IOException("无法移除落雪 Token。");
                return;
            }
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, tokenKey(region, true));
            byte[] nonce = cipher.getIV();
            if (nonce.length != NONCE_BYTES) throw new IOException("无法加密落雪 Token。");
            byte[] ciphertext = cipher.doFinal(token.getBytes(StandardCharsets.UTF_8));
            byte[] data = Arrays.copyOf(nonce, nonce.length + ciphertext.length);
            System.arraycopy(ciphertext, 0, data, nonce.length, ciphertext.length);
            write(file, data);
        }
    }

    private static SecretKey tokenKey(String region, boolean create) throws Exception {
        String alias = "machun1-lxns-" + region;
        KeyStore keys = KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        if (keys.getKey(alias, null) instanceof SecretKey key) return key;
        if (!create) throw new IOException("落雪密钥不可用，请重新绑定。");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build());
        return generator.generateKey();
    }

    private static String validToken(Object value) {
        if (!(value instanceof String token) || token.isEmpty() || token.length() > TOKEN_LIMIT
                || !token.chars().allMatch(character -> character >= 33 && character <= 126)) {
            throw new IllegalArgumentException("落雪 Token 格式无效。");
        }
        return token;
    }

    private static JSONObject requestLxns(boolean scores, String token) throws Exception {
        if (token == null) return new JSONObject().put("status", 401).put("body", "");
        HttpURLConnection connection = openConnection(PLAYER_URL + (scores ? "/scores" : ""), 30_000);
        connection.setRequestProperty("Accept", "application/json");
        connection.setRequestProperty("X-User-Token", token);
        try {
            int status = connection.getResponseCode();
            String body = "";
            InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            if (stream != null) {
                try (stream) {
                    body = new String(readBounded(stream, RESPONSE_LIMIT), StandardCharsets.UTF_8);
                }
            }
            return new JSONObject().put("status", status).put("body", body);
        } finally {
            connection.disconnect();
        }
    }

    static HttpURLConnection openConnection(String url, int readTimeout) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(8_000);
        connection.setReadTimeout(readTimeout);
        connection.setInstanceFollowRedirects(false);
        return connection;
    }

    static byte[] readBounded(InputStream stream, int limit) throws IOException {
        ByteArrayOutputStream result = new ByteArrayOutputStream();
        byte[] chunk = new byte[8192];
        for (int count; (count = stream.read(chunk)) != -1; ) {
            if (count > limit - result.size()) throw new IOException("数据超过大小限制。");
            result.write(chunk, 0, count);
        }
        return result.toByteArray();
    }

    static byte[] read(AtomicFile file, int limit) throws IOException {
        try (InputStream stream = file.openRead()) {
            return readBounded(stream, limit);
        } catch (FileNotFoundException error) {
            if (file.getBaseFile().exists()) throw error;
            return null;
        }
    }

    static void write(AtomicFile file, byte[] bytes) throws IOException {
        FileOutputStream stream = file.startWrite();
        try {
            stream.write(bytes);
            stream.getFD().sync();
            file.finishWrite(stream);
        } catch (IOException error) {
            file.failWrite(stream);
            throw error;
        }
    }
}
