#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""下载离线 OCR 资源到 android/assets/tesseract/（构建 APK 前运行一次）。

资源来自公开的 tesseract.js 发行包，随 APK 内置后识别无需联网。
"""
import urllib.request
from pathlib import Path

BASE = Path(__file__).resolve().parent / "assets" / "tesseract"
JS = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/"
CORE = "https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1/"
LANG = "https://tessdata.projectnaptha.com/4.0.0/"

FILES = [
    (JS + "tesseract.min.js", "tesseract.min.js"),
    (JS + "worker.min.js", "worker.min.js"),
    (CORE + "tesseract-core-simd-lstm.wasm.js", "tesseract-core-simd-lstm.wasm.js"),
    (CORE + "tesseract-core-lstm.wasm.js", "tesseract-core-lstm.wasm.js"),
    (CORE + "tesseract-core-simd.wasm.js", "tesseract-core-simd.wasm.js"),
    (CORE + "tesseract-core.wasm.js", "tesseract-core.wasm.js"),
    (LANG + "chi_sim.traineddata.gz", "lang/chi_sim.traineddata.gz"),
    (LANG + "eng.traineddata.gz", "lang/eng.traineddata.gz"),
]


def main():
    (BASE / "lang").mkdir(parents=True, exist_ok=True)
    for url, rel in FILES:
        out = BASE / rel
        if out.exists() and out.stat().st_size > 1000:
            print("已存在:", rel, out.stat().st_size)
            continue
        print("下载:", rel, flush=True)
        req = urllib.request.Request(url, headers={"User-Agent": "ledger-build"})
        with urllib.request.urlopen(req, timeout=600) as r, open(out, "wb") as f:
            while True:
                chunk = r.read(262144)
                if not chunk:
                    break
                f.write(chunk)
        print("完成:", rel, out.stat().st_size, flush=True)
    print("OCR 资源就绪")


if __name__ == "__main__":
    main()
