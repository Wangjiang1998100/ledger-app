#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""IIS CGI 入口：把 /ledger/api.py?p=<path> 转发到服务器本机的数据服务。

仅允许白名单接口；转发目标固定为 127.0.0.1，不接受客户端指定地址。
不含任何账号、密码或密钥。
"""
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

UPSTREAM = "http://127.0.0.1:8765/api"
ALLOWED = {
    "/health", "/register", "/login", "/logout", "/me",
    "/sync/status", "/sync/push", "/sync/pull",
}


def emit(status, body, reason=""):
    out = sys.stdout.buffer
    out.write(("Status: %d %s\r\n" % (status, reason)).encode("ascii"))
    out.write(b"Content-Type: application/json; charset=utf-8\r\n")
    out.write(b"Cache-Control: no-store\r\n")
    origin = os.environ.get("HTTP_ORIGIN") or "*"
    out.write(("Access-Control-Allow-Origin: %s\r\n" % origin).encode("utf-8"))
    out.write(b"Access-Control-Allow-Headers: Content-Type, Authorization\r\n")
    out.write(b"Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n")
    out.write(b"Vary: Origin\r\n")
    out.write(("Content-Length: %d\r\n\r\n" % len(body)).encode("ascii"))
    out.write(body)
    out.flush()


def main():
    method = os.environ.get("REQUEST_METHOD", "GET").upper()
    query = os.environ.get("QUERY_STRING", "")
    params = urllib.parse.parse_qs(query, keep_blank_values=True)
    path = (params.get("p") or [""])[0] or os.environ.get("PATH_INFO", "") or "/"
    if path != "/" and not path.startswith("/"):
        path = "/" + path
    if path == "/" or path not in ALLOWED:
        emit(404, b'{"ok":false,"error":"interface not found"}', "Not Found")
        return
    if method == "OPTIONS":
        emit(204, b"", "No Content")
        return
    if method not in ("GET", "POST"):
        emit(405, b'{"ok":false,"error":"method not allowed"}', "Method Not Allowed")
        return
    try:
        length = int(os.environ.get("CONTENT_LENGTH") or 0)
    except ValueError:
        length = 0
    if length > 25 * 1024 * 1024:
        emit(413, b'{"ok":false,"error":"payload too large"}', "Payload Too Large")
        return
    body = sys.stdin.buffer.read(length) if length else None
    url = UPSTREAM + path
    headers = {"Content-Type": "application/json"}
    auth = os.environ.get("HTTP_AUTHORIZATION")
    if auth:
        headers["Authorization"] = auth
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            emit(r.status, r.read())
    except urllib.error.HTTPError as e:
        emit(e.code, e.read())
    except Exception:
        emit(502, b'{"ok":false,"error":"data service unavailable"}', "Bad Gateway")


if __name__ == "__main__":
    main()
