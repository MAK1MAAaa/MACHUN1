package com.mak1ma.machun1;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Message;
import android.os.Messenger;
import android.os.ParcelFileDescriptor;
import android.os.RemoteException;
import android.webkit.ValueCallback;

import com.mak1ma.machun1.LegacyPortal.Slot;
import com.mak1ma.machun1.MachunPortalSessions.Source;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.Map;

/** Workspace-side coordinator. Browser cookies stay in their dedicated process. */
final class LegacyPortalClient {
    static final int LOGIN = 3;
    static final int CLEAR = 1, SYNC = 2;
    private final Activity activity;
    private final SharedPreferences pendingClears;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Map<Source, Request> requests = new EnumMap<>(Source.class);
    private Slot signingIn;
    private ValueCallback<JSONObject> completion;
    private boolean cancelled;

    LegacyPortalClient(Activity activity) {
        this.activity = activity;
        pendingClears = activity.getSharedPreferences("portal-cleanup", Context.MODE_PRIVATE);
    }

    void retryCleanup(Source source, String active) {
        if (busy(source)) return;
        for (Slot slot : Slot.values()) {
            if (slot.source != source || !pendingClears.contains(slot.name())) continue;
            if (slot.name().equals(active)) {
                pendingClears.edit().remove(active).apply();
            } else {
                request(slot.name(), null, ignored -> {});
                return;
            }
        }
    }

    boolean loggingIn() { return signingIn != null; }

    boolean busy(Source source) {
        return (signingIn != null && signingIn.source == source) || requests.containsKey(source);
    }

    void saveLogin(Bundle out) {
        if (signingIn == null) return;
        out.putString("portal.slot", signingIn.name());
        out.putBoolean("portal.cancelled", cancelled);
    }

    void login(Slot slot, Bundle restored, ValueCallback<JSONObject> callback) {
        if (loggingIn() || busy(slot.source)) throw new IllegalStateException();
        if (restored == null) activity.startActivityForResult(new Intent(activity, slot.login), LOGIN);
        signingIn = slot;
        completion = callback;
        cancelled = restored != null && restored.getBoolean("portal.cancelled");
    }

    void cancel(Source source) {
        if (signingIn == null || signingIn.source != source) return;
        cancelled = true;
        activity.finishActivity(LOGIN);
    }

    void onLoginResult(int code, Intent data) {
        if (signingIn == null) return;
        Slot slot = signingIn;
        ValueCallback<JSONObject> callback = completion;
        signingIn = null;
        completion = null;
        JSONObject result;
        try {
            if (cancelled || code == Activity.RESULT_CANCELED) {
                result = MachunPortalSessions.ok(JSONObject.NULL);
            } else {
                result = new JSONObject(data.getStringExtra("result"));
            }
        } catch (JSONException | RuntimeException ignored) {
            result = LegacyPortal.failure();
        }
        if (!result.optBoolean("ok") || result.isNull("value")) {
            JSONObject reply = result;
            request(slot.name(), null, ignored -> callback.onReceiveValue(reply));
        } else {
            callback.onReceiveValue(result);
        }
    }

    // A null request clears this slot only.
    void request(String profile, JSONObject syncRequest, ValueCallback<JSONObject> callback) {
        Slot slot = Slot.valueOf(profile);
        if (busy(slot.source)) throw new IllegalStateException();
        if (syncRequest == null) pendingClears.edit().putBoolean(profile, true).apply();
        Request request = new Request(slot, syncRequest, callback);
        requests.put(slot.source, request);
        request.start();
    }

    void dispose() {
        if (signingIn != null && activity.isFinishing()) cancel(signingIn.source);
        for (Request request : new ArrayList<>(requests.values())) request.finish(null);
    }

    private final class Request implements ServiceConnection {
        final Slot slot;
        final JSONObject syncRequest;
        final ValueCallback<JSONObject> callback;
        final Runnable timeout = () -> finish(LegacyPortal.failure());
        boolean bound;

        Request(Slot slot, JSONObject syncRequest, ValueCallback<JSONObject> callback) {
            this.slot = slot;
            this.syncRequest = syncRequest;
            this.callback = callback;
        }

        void start() {
            try {
                bound = activity.bindService(new Intent(activity, slot.worker), this, Context.BIND_AUTO_CREATE);
            } catch (RuntimeException ignored) {
                bound = false;
            }
            if (bound) main.postDelayed(timeout, syncRequest == null ? 30_000 : 15 * 60_000);
            else finish(LegacyPortal.failure());
        }

        @Override
        public void onServiceConnected(ComponentName name, IBinder binder) {
            if (!bound) return;
            ParcelFileDescriptor[] pipe = null;
            try {
                pipe = ParcelFileDescriptor.createPipe();
                try (ParcelFileDescriptor write = pipe[1]) {
                    Message message = Message.obtain();
                    message.what = syncRequest == null ? CLEAR : SYNC;
                    message.obj = write;
                    if (syncRequest != null) message.getData().putString("syncRequest", syncRequest.toString());
                    new Messenger(binder).send(message);
                }
                ParcelFileDescriptor read = pipe[0];
                new Thread(() -> readReply(read), "portal-read").start();
            } catch (IOException | RemoteException | RuntimeException ignored) {
                if (pipe != null) try { pipe[0].close(); } catch (IOException unused) {}
                finish(LegacyPortal.failure());
            }
        }

        private void readReply(ParcelFileDescriptor pipe) {
            try (InputStream stream = new ParcelFileDescriptor.AutoCloseInputStream(pipe)) {
                byte[] bytes = MachunNativeServices.readBounded(stream, 32 * 1024 * 1024);
                JSONObject result = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
                main.post(() -> finish(result));
            } catch (IOException | JSONException ignored) {
                main.post(() -> finish(LegacyPortal.failure()));
            }
        }

        @Override public void onServiceDisconnected(ComponentName name) { finish(LegacyPortal.failure()); }
        @Override public void onBindingDied(ComponentName name) { finish(LegacyPortal.failure()); }
        @Override public void onNullBinding(ComponentName name) { finish(LegacyPortal.failure()); }

        void finish(JSONObject result) {
            if (!requests.remove(slot.source, this)) return;
            main.removeCallbacks(timeout);
            if (bound) activity.unbindService(this);
            bound = false;
            if (syncRequest == null && result != null && result.optBoolean("ok")) {
                pendingClears.edit().remove(slot.name()).apply();
            }
            if (result != null) callback.onReceiveValue(result);
        }
    }
}
