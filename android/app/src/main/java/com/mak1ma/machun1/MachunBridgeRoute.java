package com.mak1ma.machun1;

import org.json.JSONObject;

final class MachunBridgeRoute {
    final String operation;
    final String region;

    private MachunBridgeRoute(String operation, String region) {
        this.operation = operation;
        this.region = region;
    }

    // Only the bundled CN document can enter JP settings. LXNS has a smaller return path.
    static MachunBridgeRoute resolve(String pageRegion, String operation, JSONObject params) {
        String region = pageRegion;
        if (operation.startsWith("settings.")) {
            if (!"cn".equals(pageRegion)) return null;
            operation = operation.substring("settings.".length());
            region = "jp";
        }
        if (operation.startsWith("lxns.cn.")) {
            if (!"jp".equals(region)) return null;
            operation = operation.substring("lxns.cn.".length());
            boolean allowed = switch (operation) {
                case "storage.read", "storage.write" ->
                        "source".equals(params.opt("key")) || "workspace".equals(params.opt("key"));
                case "token.present" -> true;
                case "token.write" -> params.has("token") && params.isNull("token");
                case "lxns.request" -> !params.has("token");
                default -> false;
            };
            if (!allowed) return null;
            region = "cn";
        } else if (!region.equals(pageRegion)) {
            switch (operation) {
                case "storage.read", "storage.write", "token.present", "token.write", "lxns.request",
                     "portal.identity", "portal.bind", "portal.cancel", "portal.unbind", "portal.sync", "portal.syncB50" -> {}
                default -> { return null; }
            }
        }
        if ((params.has("region") || !operation.equals("file.export")) && !region.equals(params.opt("region"))) {
            return null;
        }
        return new MachunBridgeRoute(operation, region);
    }
}
