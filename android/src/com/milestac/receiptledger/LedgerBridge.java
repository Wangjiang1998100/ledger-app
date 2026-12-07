package com.milestac.receiptledger;

import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * 原生网络通道：由 Java 直接访问服务器 API，避开 WebView 跨域与混合内容限制。
 * JS 通过 window.LedgerBridge.request(...) 发请求，结果由 __ledgerNativeCb 回调。
 */
public final class LedgerBridge {
    private final WebView web;

    public LedgerBridge(WebView web) { this.web = web; }

    @JavascriptInterface
    public void request(final String cbId, final String method, final String url,
                        final String body, final String auth) {
        new Thread(() -> {
            String result = call(method, url, body, auth);
            web.post(() -> web.evaluateJavascript(
                    "window.__ledgerNativeCb && window.__ledgerNativeCb(" + jsonString(cbId) + "," + result + ")", null));
        }, "ledger-api").start();
    }

    private static String call(String method, String url, String body, String auth) {
        HttpURLConnection c = null;
        try {
            URL u = new URL(url);
            if (!"http".equals(u.getProtocol()) && !"https".equals(u.getProtocol())) return fail("不支持的地址");
            c = (HttpURLConnection) u.openConnection();
            c.setRequestMethod(method);
            c.setConnectTimeout(15000);
            c.setReadTimeout(90000);
            c.setRequestProperty("Content-Type", "application/json");
            c.setRequestProperty("Accept", "application/json");
            if (auth != null && !auth.isEmpty()) c.setRequestProperty("Authorization", auth);
            if (body != null && !body.isEmpty()) {
                c.setDoOutput(true);
                byte[] data = body.getBytes(StandardCharsets.UTF_8);
                c.setFixedLengthStreamingMode(data.length);
                try (OutputStream os = c.getOutputStream()) { os.write(data); }
            }
            int status = c.getResponseCode();
            InputStream is = status >= 400 ? c.getErrorStream() : c.getInputStream();
            String text = "";
            if (is != null) {
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] tmp = new byte[16384];
                int r;
                while ((r = is.read(tmp)) > 0) buf.write(tmp, 0, r);
                text = new String(buf.toByteArray(), StandardCharsets.UTF_8);
                is.close();
            }
            JSONObject o = new JSONObject();
            o.put("status", status);
            o.put("body", text);
            return o.toString();
        } catch (Exception e) {
            return fail("无法连接服务器：" + e.getClass().getSimpleName());
        } finally { if (c != null) c.disconnect(); }
    }

    private static String fail(String message) {
        try {
            JSONObject o = new JSONObject();
            o.put("status", 0);
            o.put("body", new JSONObject().put("ok", false).put("error", message).toString());
            return o.toString();
        } catch (JSONException e) { return "{\"status\":0,\"body\":\"{}\"}"; }
    }

    private static String jsonString(String s) {
        try { return JSONObject.quote(s == null ? "" : s); }
        catch (Exception e) { return "\"\""; }
    }
}
