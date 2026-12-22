package com.mak1ma.machun1;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.Application;
import android.app.Service;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Message;
import android.os.Messenger;
import android.os.ParcelFileDescriptor;
import android.webkit.CookieManager;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.window.OnBackInvokedDispatcher;

import com.mak1ma.machun1.MachunPortalSessions.Source;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** Private WebView processes for providers without AndroidX MULTI_PROFILE support. */
public final class LegacyPortal extends Application {
    // A second directory lets a cancelled re-login leave the bound account intact.
    enum Slot {
        munet_a(Source.MUNET, MuNetA.class, MuNetSyncA.class),
        munet_b(Source.MUNET, MuNetB.class, MuNetSyncB.class),
        rin_a(Source.RIN, RinA.class, RinSyncA.class),
        rin_b(Source.RIN, RinB.class, RinSyncB.class),
        otogame_a(Source.OTOGAME, OtoA.class, OtoSyncA.class),
        otogame_b(Source.OTOGAME, OtoB.class, OtoSyncB.class);

        final Source source;
        final Class<? extends Login> login;
        final Class<? extends Worker> worker;

        Slot(Source source, Class<? extends Login> login, Class<? extends Worker> worker) {
            this.source = source;
            this.login = login;
            this.worker = worker;
        }
    }

    static Slot nextSlot(Source source, String previous) {
        for (Slot slot : Slot.values()) {
            if (slot.source == source && !slot.name().equals(previous)) return slot;
        }
        throw new IllegalStateException();
    }

    static boolean isSlot(Source source, String profile) {
        for (Slot slot : Slot.values()) {
            if (slot.source == source && slot.name().equals(profile)) return true;
        }
        return false;
    }

    static JSONObject failure() {
        return MachunPortalAdapter.failure("SERVICE_ERROR", "无法连接来源网页，请稍后重试。");
    }

    // Only these non-exported components run in this process. Never initialize
    // android.webkit (including CookieManager) before assigning its directory.
    private Slot slot;
    private MachunPortalSessions sessions;

    @Override
    public void onCreate() {
        super.onCreate();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return;
        String prefix = getPackageName() + ":portal_";
        String name = Application.getProcessName();
        if (!name.startsWith(prefix)) return;
        Slot selected = Slot.valueOf(name.substring(prefix.length()));
        try {
            WebView.setDataDirectorySuffix("portal_" + selected.name());
            slot = selected;
        } catch (IllegalStateException ignored) {
            // A provider initialized too early cannot guarantee a private directory.
        }
    }

    private void initialize(Class<?> component) throws IOException {
        if (slot == null || (slot.login != component && slot.worker != component)) throw new IOException();
        if (sessions == null) sessions = new MachunPortalSessions(this);
    }

    private void clearSession(Runnable done) {
        sessions.dispose();
        WebView cleaner = new WebView(this);
        cleaner.clearCache(true);
        cleaner.destroy();
        WebStorage.getInstance().deleteAllData();
        CookieManager cookies = CookieManager.getInstance();
        cookies.removeAllCookies(removed -> {
            cookies.flush();
            done.run();
        });
    }

    public abstract static class Login extends Activity {
        private LegacyPortal host;

        @Override
        protected void onCreate(Bundle savedInstanceState) {
            super.onCreate(savedInstanceState);
            FrameLayout parent = MainActivity.createContent(this);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                        OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
            }
            try {
                host = (LegacyPortal) getApplication();
                host.initialize(getClass());
                host.clearSession(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    try {
                        host.sessions.loginInProcess(this, parent, host.slot.source, this::complete);
                    } catch (RuntimeException ignored) {
                        complete(failure());
                    }
                });
            } catch (IOException | RuntimeException ignored) {
                complete(failure());
            }
        }

        private void complete(JSONObject result) {
            if (isFinishing() || isDestroyed()) return;
            setResult(RESULT_OK, new Intent().putExtra("result", result.toString()));
            finish();
        }

        private void back() {
            if (host.sessions == null || !host.sessions.navigateBack()) finish();
        }

        @Override
        @SuppressLint("GestureBackNavigation")
        public void onBackPressed() { back(); }

        @Override
        protected void onDestroy() {
            if (host.sessions != null) host.sessions.detachLogin(this);
            super.onDestroy();
        }
    }

    public abstract static class Worker extends Service {
        private LegacyPortal host;
        private ParcelFileDescriptor output;

        @Override
        public IBinder onBind(Intent intent) {
            return new Messenger(new Handler(Looper.getMainLooper(), this::receive)).getBinder();
        }

        private boolean receive(Message request) {
            if (!(request.obj instanceof ParcelFileDescriptor pipe)) return true;
            if (output != null) {
                send(pipe, MachunPortalAdapter.failure("BUSY", "该来源正在处理，请等待完成。"));
                return true;
            }
            output = pipe;
            try {
                host = (LegacyPortal) getApplication();
                host.initialize(getClass());
                String syncRequest = request.getData().getString("syncRequest");
                if (request.what == LegacyPortalClient.CLEAR && syncRequest == null) {
                    host.clearSession(() -> complete(pipe, MachunPortalSessions.ok(true)));
                } else if (request.what == LegacyPortalClient.SYNC && syncRequest != null) {
                    host.sessions.syncInProcess(host.slot.source, new JSONObject(syncRequest), result -> complete(pipe, result));
                } else complete(pipe, failure());
            } catch (JSONException | IOException | RuntimeException ignored) {
                complete(pipe, failure());
            }
            return true;
        }

        private void complete(ParcelFileDescriptor pipe, JSONObject result) {
            if (pipe != output) return;
            output = null;
            send(pipe, result);
        }

        // Scores can be larger than a Binder transaction. Never put them in an Intent.
        private void send(ParcelFileDescriptor pipe, JSONObject result) {
            new Thread(() -> {
                try (OutputStream stream = new ParcelFileDescriptor.AutoCloseOutputStream(pipe)) {
                    stream.write(result.toString().getBytes(StandardCharsets.UTF_8));
                } catch (IOException ignored) {
                    // The workspace may have disconnected while a sync was in progress.
                }
            }, "portal-reply").start();
        }

        @Override
        public void onDestroy() {
            if (output != null) {
                if (host.sessions != null) host.sessions.dispose();
                try { output.close(); } catch (IOException ignored) {}
                output = null;
            }
            super.onDestroy();
        }
    }

    public static final class MuNetA extends Login {}
    public static final class MuNetB extends Login {}
    public static final class RinA extends Login {}
    public static final class RinB extends Login {}
    public static final class OtoA extends Login {}
    public static final class OtoB extends Login {}
    public static final class MuNetSyncA extends Worker {}
    public static final class MuNetSyncB extends Worker {}
    public static final class RinSyncA extends Worker {}
    public static final class RinSyncB extends Worker {}
    public static final class OtoSyncA extends Worker {}
    public static final class OtoSyncB extends Worker {}
}
