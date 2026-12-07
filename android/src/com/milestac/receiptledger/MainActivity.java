package com.milestac.receiptledger;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.KeyEvent;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.File;
import java.util.UUID;

/** 肖肖账本 · 原生 Android 容器：界面由 APK 内置资源离线提供。 */
public class MainActivity extends Activity {
    private static final int REQ_FILE = 1001;
    private static final int REQ_CAMERA = 1002;
    private static final String PHOTO_AUTHORITY = "com.milestac.receiptledger.photos";

    private WebView web;
    private AssetServer server;
    private ValueCallback<Uri[]> fileCallback;
    private Uri pendingPhoto;
    private long lastBack;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        String token = UUID.randomUUID().toString().replace("-", "");
        try { server = new AssetServer(getAssets(), token); }
        catch (Exception e) { Toast.makeText(this, "本地服务启动失败", Toast.LENGTH_LONG).show(); finish(); return; }

        web = new WebView(this);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        if (Build.VERSION.SDK_INT >= 21) s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        WebView.setWebContentsDebuggingEnabled(false);

        web.addJavascriptInterface(new LedgerBridge(web), "LedgerBridge");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, String url) {
                if (url.startsWith("http://127.0.0.1:")) return false;
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); }
                    catch (Exception ignored) { }
                    return true;
                }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
                return chooseFile(cb, params);
            }
        });
        web.loadUrl(server.entryUrl());
    }

    private boolean chooseFile(ValueCallback<Uri[]> cb, WebChromeClient.FileChooserParams params) {
        if (fileCallback != null) fileCallback.onReceiveValue(null);
        fileCallback = cb;
        pendingPhoto = null;
        Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
        pick.addCategory(Intent.CATEGORY_OPENABLE);
        pick.setType("image/*");
        pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        String[] accept = params.getAcceptTypes();
        if (accept != null && accept.length > 0 && accept[0] != null && accept[0].contains("/")) pick.setType(accept[0]);

        Intent chooser = Intent.createChooser(pick, "选择小票图片或拍照");
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            Intent cam = cameraIntent();
            if (cam != null) chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{cam});
        } else {
            requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA);
        }
        try { startActivityForResult(chooser, REQ_FILE); }
        catch (Exception e) { fileCallback = null; cb.onReceiveValue(null); return false; }
        return true;
    }

    private Intent cameraIntent() {
        String name = "receipt_" + System.currentTimeMillis() + ".jpg";
        pendingPhoto = Uri.parse("content://" + PHOTO_AUTHORITY + "/" + name);
        Intent cam = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        cam.putExtra(MediaStore.EXTRA_OUTPUT, pendingPhoto);
        cam.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        if (cam.resolveActivity(getPackageManager()) == null) { pendingPhoto = null; return null; }
        return cam;
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(req, permissions, results);
        if (req == REQ_CAMERA && results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
            Toast.makeText(this, "相机已授权，再次点击拍小票即可拍照", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    protected void onActivityResult(int req, int result, Intent data) {
        super.onActivityResult(req, result, data);
        if (req != REQ_FILE || fileCallback == null) return;
        ValueCallback<Uri[]> cb = fileCallback;
        fileCallback = null;
        Uri[] out = null;
        if (result == RESULT_OK) {
            if (data != null && data.getClipData() != null) {
                ClipData clip = data.getClipData();
                out = new Uri[clip.getItemCount()];
                for (int i = 0; i < clip.getItemCount(); i++) out[i] = clip.getItemAt(i).getUri();
            } else if (data != null && data.getData() != null) {
                out = new Uri[]{data.getData()};
            } else if (pendingPhoto != null && photoExists(pendingPhoto)) {
                out = new Uri[]{pendingPhoto};
            }
        }
        cb.onReceiveValue(out);
        pendingPhoto = null;
    }

    private boolean photoExists(Uri uri) {
        String name = uri.getLastPathSegment();
        if (name == null) return false;
        File f = new File(new File(getFilesDir(), "photos"), name);
        return f.exists() && f.length() > 0;
    }

    @Override
    public boolean onKeyDown(int code, KeyEvent event) {
        if (code == KeyEvent.KEYCODE_BACK) {
            if (web.canGoBack()) { web.goBack(); return true; }
            long t = System.currentTimeMillis();
            if (t - lastBack < 2000) { finish(); return true; }
            lastBack = t;
            Toast.makeText(this, "再按一次返回键退出", Toast.LENGTH_SHORT).show();
            return true;
        }
        return super.onKeyDown(code, event);
    }

    @Override
    protected void onDestroy() {
        if (server != null) server.stop();
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
