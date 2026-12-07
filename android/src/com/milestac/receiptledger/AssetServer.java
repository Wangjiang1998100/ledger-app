package com.milestac.receiptledger;

import android.content.res.AssetManager;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.util.Locale;

/**
 * 只绑定 127.0.0.1 的轻量静态服务，把 APK 内置 assets 提供给 WebView。
 * 应用界面完全离线加载，不依赖任何云端页面。
 */
public final class AssetServer {
    private final AssetManager assets;
    private final String token;
    private final ServerSocket server;
    private final Thread worker;
    private volatile boolean running = true;

    public AssetServer(AssetManager assets, String token) throws IOException {
        this.assets = assets;
        this.token = token;
        this.server = new ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"));
        this.worker = new Thread(this::loop, "ledger-asset-server");
        this.worker.setDaemon(true);
        this.worker.start();
    }

    public int port() { return server.getLocalPort(); }

    public String entryUrl() {
        return "http://127.0.0.1:" + port() + "/" + token + "/index.html";
    }

    public void stop() {
        running = false;
        try { server.close(); } catch (IOException ignored) { }
    }

    private void loop() {
        while (running) {
            try {
                Socket s = server.accept();
                s.setSoTimeout(15000);
                new Thread(() -> { try { handle(s); } catch (Exception ignored) { } finally { try { s.close(); } catch (IOException ignored) { } } }, "ledger-asset-req").start();
            } catch (IOException e) {
                if (running) continue;
                return;
            }
        }
    }

    private void handle(Socket s) throws IOException {
        BufferedInputStream in = new BufferedInputStream(s.getInputStream());
        byte[] head = new byte[8192];
        int n = in.read(head, 0, head.length);
        if (n <= 0) return;
        String request = new String(head, 0, n, "UTF-8");
        int eol = request.indexOf("\r\n");
        if (eol < 0) return;
        String[] parts = eol > 0 ? request.substring(0, eol).split(" ") : new String[0];
        if (parts.length < 2) return;
        String method = parts[0].toUpperCase(Locale.US);
        String rawPath = parts[1];
        int q = rawPath.indexOf('?');
        if (q >= 0) rawPath = rawPath.substring(0, q);
        String path;
        try { path = URLDecoder.decode(rawPath, "UTF-8"); }
        catch (Exception e) { path = rawPath; }
        String prefix = "/" + token + "/";
        if (path.startsWith(prefix)) path = path.substring(prefix.length());
        else if (path.startsWith("/tesseract/")) path = path.substring(1); // OCR 静态资源，只读
        else { write(s, 403, "text/plain", "forbidden".getBytes("UTF-8"), method); return; }
        if (path.isEmpty()) path = "index.html";
        if (path.contains("..") || path.contains("\\") || path.startsWith("/")) {
            write(s, 403, "text/plain", "forbidden".getBytes("UTF-8"), method); return;
        }
        InputStream is;
        try { is = assets.open(path); }
        catch (IOException e) { write(s, 404, "text/plain", "not found".getBytes("UTF-8"), method); return; }
        try {
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] tmp = new byte[32768];
            int r;
            while ((r = is.read(tmp)) > 0) buf.write(tmp, 0, r);
            byte[] data = buf.toByteArray();
            OutputStream out = s.getOutputStream();
            out.write(("HTTP/1.1 200 OK\r\nContent-Type: " + mime(path) + "\r\nContent-Length: " + data.length
                    + "\r\nCache-Control: public, max-age=86400\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n").getBytes("UTF-8"));
            if (!method.equals("HEAD")) out.write(data);
            out.flush();
        } finally { try { is.close(); } catch (IOException ignored) { } }
    }

    private static void write(Socket s, int code, String mime, byte[] body, String method) throws IOException {
        OutputStream out = s.getOutputStream();
        out.write(("HTTP/1.1 " + code + " " + (code == 404 ? "Not Found" : "Forbidden")
                + "\r\nContent-Type: " + mime + "\r\nContent-Length: " + body.length
                + "\r\nConnection: close\r\n\r\n").getBytes("UTF-8"));
        if (!method.equals("HEAD")) out.write(body);
        out.flush();
    }

    private static String mime(String path) {
        String p = path.toLowerCase(Locale.US);
        if (p.endsWith(".html") || p.endsWith(".htm")) return "text/html; charset=utf-8";
        if (p.endsWith(".js")) return "application/javascript; charset=utf-8";
        if (p.endsWith(".css")) return "text/css; charset=utf-8";
        if (p.endsWith(".json") || p.endsWith(".webmanifest")) return "application/json; charset=utf-8";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".wasm")) return "application/wasm";
        if (p.endsWith(".gz")) return "application/gzip";
        return "application/octet-stream";
    }
}
