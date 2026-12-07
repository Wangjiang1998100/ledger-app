#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""构建原生 Android 测试包（不依赖 Gradle / Android Studio）。

前置条件（由工具链脚本准备）：
  LEDGER_TOOLCHAIN 指向含 jdk/ 与 sdk/ 的目录，或自动探测工作区 toolchain。

流程：生成 assets -> javac -> d8 -> aapt2 -> zipalign -> apksigner。
签名密钥只存在工具链目录，不写入项目与仓库。
"""
import argparse
import os
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ANDROID = Path(__file__).resolve().parent
ROOT = ANDROID.parent
APP = ROOT / "app"
ASSETS = ANDROID / "assets"
RES = ANDROID / "res"
BUILD = ANDROID / "build"
DEFAULT_API = "http://101.37.182.234/ledger/api.py?p="


def find_toolchain():
    env = os.environ.get("LEDGER_TOOLCHAIN")
    if env:
        return Path(env)
    cands = [
        Path(r"C:\Users\wj196\WorkBuddy\2026-12-07-10-31-36\toolchain"),
        ANDROID.parent / "toolchain",
    ]
    for c in cands:
        if (c / "jdk" / "bin" / "javac.exe").exists():
            return c
    raise SystemExit("未找到工具链，请设置 LEDGER_TOOLCHAIN")


def run(cmd, **kw):
    safe = ["<hidden>" if str(x).startswith("pass:") else str(x) for x in cmd[:6]]
    print("  $", " ".join(safe), "...", flush=True)
    try:
        subprocess.run([str(x) for x in cmd], check=True, **kw)
    except subprocess.CalledProcessError:
        raise RuntimeError("构建步骤失败: " + " ".join(safe))


def prepare_assets(api_base):
    for name in ["index.html", "manifest.webmanifest", "sw.js"]:
        if (ASSETS / name).exists():
            (ASSETS / name).unlink()
    shutil.copytree(APP, ASSETS, dirs_exist_ok=True,
                    ignore=shutil.ignore_patterns("*.map"))
    p = ASSETS / "index.html"
    html = p.read_text(encoding="utf-8")
    html = html.replace("https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js",
                        "/tesseract/tesseract.min.js")
    inject = ("<script>window.LEDGER_API_BASE=" + repr(api_base).replace("'", '"')
              + ";window.LEDGER_OFFLINE_OCR=true;</script>")
    html = html.replace("</head>", inject + "\n</head>", 1)
    p.write_text(html, encoding="utf-8")
    if not (ASSETS / "tesseract" / "lang" / "chi_sim.traineddata.gz").exists():
        raise SystemExit("缺少离线 OCR 资源，请先运行 fetch_ocr_assets.py")
    print("assets 已生成:", sum(1 for _ in ASSETS.rglob("*") if _.is_file()), "个文件")


def prepare_res():
    shutil.rmtree(RES, ignore_errors=True)
    (RES / "values").mkdir(parents=True)
    (RES / "mipmap").mkdir(parents=True)
    (RES / "values" / "strings.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
        '  <string name="app_name">肖肖账本</string>\n</resources>\n', encoding="utf-8")
    shutil.copy(APP / "icons" / "icon-192.png", RES / "mipmap" / "ic_launcher.png")


def build(api_base, out):
    tc = find_toolchain()
    # aapt2 等原生 Windows 工具对非 ASCII 路径支持不佳，统一在 ASCII 工作区构建
    work = tc / "buildwork" / ("run-" + __import__("time").strftime("%Y%m%d-%H%M%S"))
    work.mkdir(parents=True, exist_ok=True)
    jdk = tc / "jdk"
    sdk = tc / "sdk"
    bt = sdk / "build-tools" / "34.0.0"
    android_jar = sdk / "platforms" / "android-34" / "android.jar"
    for f in [jdk / "bin" / "javac.exe", bt / "lib" / "d8.jar",
              bt / "aapt2.exe", bt / "zipalign.exe", bt / "lib" / "apksigner.jar", android_jar]:
        if not f.exists():
            raise SystemExit("工具链缺少: " + str(f))
    java = jdk / "bin" / "java.exe"
    prepare_assets(api_base)
    prepare_res()
    shutil.copytree(ASSETS, work / "assets", dirs_exist_ok=True)
    shutil.copytree(RES, work / "res", dirs_exist_ok=True)
    shutil.copy(ANDROID / "AndroidManifest.xml", work / "AndroidManifest.xml")
    BUILD = work / "build"
    BUILD.mkdir()
    classes = BUILD / "classes"
    classes.mkdir()
    dexdir = BUILD / "dex"
    dexdir.mkdir()
    shutil.copytree(ANDROID / "src", work / "src", dirs_exist_ok=True)
    srcs = list((work / "src").rglob("*.java"))

    print("[1/6] 编译 Java 源码")
    run([jdk / "bin" / "javac.exe", "-source", "8", "-target", "8", "-encoding", "UTF-8",
         "-cp", android_jar, "-d", classes] + srcs)
    classfiles = list(classes.rglob("*.class"))
    print("  class 文件:", len(classfiles))

    print("[2/6] d8 生成 classes.dex")
    run([java, "-cp", bt / "lib" / "d8.jar", "com.android.tools.r8.D8",
         "--lib", android_jar, "--min-api", "24", "--output", dexdir] + classfiles)

    print("[3/6] aapt2 编译资源")
    compiled = BUILD / "res.zip"
    run([bt / "aapt2.exe", "compile", "--dir", work / "res", "-o", compiled])

    print("[4/6] aapt2 链接并打包 assets")
    base_apk = BUILD / "base.apk"
    run([bt / "aapt2.exe", "link", "-o", base_apk, "-I", android_jar,
         "--manifest", work / "AndroidManifest.xml", "-R", compiled,
         "-A", work / "assets", "--auto-add-overlay", "--min-sdk-version", "24",
         "--target-sdk-version", "34"])
    aligned = BUILD / "aligned.apk"
    # aapt2 link 的 -A 不会包含 classes.dex，需要补入
    with zipfile.ZipFile(base_apk, "a", zipfile.ZIP_STORED) as z:
        z.write(dexdir / "classes.dex", "classes.dex")

    print("[5/6] zipalign 对齐")
    run([bt / "zipalign.exe", "-f", "-p", "4", base_apk, aligned])

    print("[6/6] apksigner 签名")
    ks = tc / "ledger-release.jks"
    pw_file = tc / "keystore.txt"
    if not ks.exists() or not pw_file.exists():
        raise SystemExit("缺少签名密钥（工具链目录 ledger-release.jks / keystore.txt）")
    pw = pw_file.read_text(encoding="utf-8").strip().splitlines()[0]
    signed = BUILD / "signed.apk"
    run([java, "-cp", bt / "lib" / "apksigner.jar", "com.android.apksigner.ApkSignerTool",
         "sign", "--ks", ks, "--ks-pass", "pass:" + pw, "--key-pass", "pass:" + pw,
         "--v1-signing-enabled", "true", "--v2-signing-enabled", "true",
         "--out", signed, aligned])
    out.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy(signed, out)
    print("完成:", out, os.path.getsize(out), "bytes")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--api-base", default=DEFAULT_API)
    ap.add_argument("--out", default=str(ROOT.parent / "ledger-app-android-test" / "肖肖账本-v0.3.2-native.apk"))
    a = ap.parse_args()
    build(a.api_base, Path(a.out))
