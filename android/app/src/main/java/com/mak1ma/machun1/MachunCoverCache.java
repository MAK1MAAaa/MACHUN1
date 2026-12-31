package com.mak1ma.machun1;

import android.graphics.BitmapFactory;
import android.net.Uri;
import android.util.AtomicFile;
import android.webkit.WebResourceResponse;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;

final class MachunCoverCache {
    private static final int IMAGE_LIMIT = 5 * 1024 * 1024;
    private static final int PARALLEL_DOWNLOADS = 4;
    private static final String PATH = "/api/covers/";
    private static final String SOURCE = "https://otoge-db.net/chunithm/jacket/";
    private static final String JPEG = "image/jpeg";
    private static final Pattern FILENAME = Pattern.compile("[A-Za-z0-9_-]{1,128}\\.jpg");

    private final File directory;
    private final ExecutorService workers = Executors.newFixedThreadPool(PARALLEL_DOWNLOADS);
    private final Semaphore downloads = new Semaphore(PARALLEL_DOWNLOADS, true);
    private final Object[] locks = new Object[32];
    private final Set<String> failed = new HashSet<>();
    private Set<String> manifest;
    private String state = "idle";

    MachunCoverCache(File directory) {
        this.directory = directory;
        for (int index = 0; index < locks.length; index++) locks[index] = new Object();
    }

    WebResourceResponse response(Uri uri) {
        String path = uri.getEncodedPath();
        if (path == null || !path.startsWith(PATH)) return null;
        String name = path.substring(PATH.length());
        if (!FILENAME.matcher(name).matches()) return null;
        try {
            byte[] image = image(name);
            var headers = new HashMap<String, String>();
            headers.put("Cache-Control", "private, max-age=86400");
            headers.put("X-Content-Type-Options", "nosniff");
            return new WebResourceResponse(JPEG, null, 200, "OK", headers, new ByteArrayInputStream(image));
        } catch (IOException error) {
            return null;
        }
    }

    private static Set<String> readManifest(JSONArray filenames) throws JSONException {
        if (filenames.length() > 10_000) throw new IllegalArgumentException("曲绘请求过大。");
        Set<String> names = new HashSet<>();
        for (int index = 0; index < filenames.length(); index++) {
            Object value = filenames.get(index);
            if (!(value instanceof String name) || !FILENAME.matcher(name).matches()) {
                throw new IllegalArgumentException("曲绘文件名无效。");
            }
            names.add(name);
        }
        return names;
    }

    synchronized Object request(String operation, JSONArray filenames) throws JSONException {
        if (filenames != null) manifest = readManifest(filenames);
        if (manifest == null) return JSONObject.NULL;
        JSONArray cached = "covers.cached".equals(operation) ? new JSONArray() : null;
        List<String> missing = new ArrayList<>();
        int failedCount = 0;
        for (String name : manifest) {
            File file = new File(directory, name);
            long size = file.length();
            if (size >= 57 && size <= IMAGE_LIMIT && file.isFile()) {
                if (cached != null) cached.put(name);
                continue;
            }
            missing.add(name);
            if (failed.contains(name)) failedCount++;
        }
        if (cached != null) return cached;
        if ("covers.start".equals(operation) && !state.equals("downloading")) {
            failed.clear();
            failedCount = 0;
            if (missing.isEmpty()) state = "complete";
            else startBatch(missing);
        }
        return new JSONObject().put("state", state).put("total", manifest.size())
                .put("cached", manifest.size() - missing.size()).put("failed", failedCount);
    }

    private void startBatch(List<String> missing) {
        state = "downloading";
        var queue = new ConcurrentLinkedQueue<>(missing);
        int workerCount = Math.min(PARALLEL_DOWNLOADS, missing.size());
        var remaining = new AtomicInteger(workerCount);
        for (int index = 0; index < workerCount; index++) {
            workers.execute(() -> {
                try {
                    for (String name; (name = queue.poll()) != null; ) {
                        try {
                            image(name);
                        } catch (IOException error) {
                            synchronized (this) { failed.add(name); }
                        }
                    }
                } finally {
                    if (remaining.decrementAndGet() == 0) {
                        synchronized (this) { state = "complete"; }
                    }
                }
            });
        }
    }

    private byte[] image(String name) throws IOException {
        synchronized (locks[Math.floorMod(name.hashCode(), locks.length)]) {
            AtomicFile file = new AtomicFile(new File(directory, name));
            byte[] stored = MachunNativeServices.read(file, IMAGE_LIMIT);
            if (stored != null && validJpeg(stored)) return stored;
            byte[] downloaded = download(name);
            MachunNativeServices.write(file, downloaded);
            synchronized (this) { failed.remove(name); }
            return downloaded;
        }
    }

    private byte[] download(String name) throws IOException {
        try {
            downloads.acquire();
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw new IOException("曲绘下载已取消。", error);
        }
        try {
            HttpURLConnection connection = MachunNativeServices.openConnection(SOURCE + name, 15_000);
            connection.setRequestProperty("Accept", JPEG);
            try {
                String type = connection.getContentType();
                if (connection.getResponseCode() != 200 || type == null
                        || !JPEG.equalsIgnoreCase(type.split(";", 2)[0].trim())) {
                    throw new IOException("曲绘不可用。");
                }
                try (InputStream stream = connection.getInputStream()) {
                    byte[] data = MachunNativeServices.readBounded(stream, IMAGE_LIMIT);
                    if (!validJpeg(data)) throw new IOException("曲绘格式无效。");
                    return data;
                }
            } finally {
                connection.disconnect();
            }
        } finally {
            downloads.release();
        }
    }

    private static boolean validJpeg(byte[] data) {
        if (data.length < 57 || data[0] != (byte) 0xff || data[1] != (byte) 0xd8
                || data[data.length - 2] != (byte) 0xff || data[data.length - 1] != (byte) 0xd9) return false;
        var dimensions = new BitmapFactory.Options();
        dimensions.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(data, 0, data.length, dimensions);
        return JPEG.equals(dimensions.outMimeType) && dimensions.outWidth > 0 && dimensions.outWidth <= 4096
                && dimensions.outHeight > 0 && dimensions.outHeight <= 4096;
    }
}
