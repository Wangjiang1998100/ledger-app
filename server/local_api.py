#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""肖肖账本 · HTTP 数据服务

只负责 HTTP/CORS/路由/限流，数据访问统一交给 server/store.py。
零第三方依赖（云端 mysql 后端使用内置的纯 Python pymysql 驱动）。

启动：python server/local_api.py [--host 127.0.0.1] [--port 8765] [--db sqlite|mysql]
手机同网测试：python server/local_api.py --host 0.0.0.0 --port 8765
云端 mysql：由 server/db_config.json 提供连接配置（该文件不入库、不含于交付文档）。
安全说明：密码只以 PBKDF2 加盐哈希入库；令牌随机生成且仅存哈希。
"""
import argparse
import json
import re
import sys
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))
from store import StoreError, create_store  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
APP_DIR = ROOT / "app"

MAX_BODY = 25 * 1024 * 1024  # 25MB，覆盖小票图片
USERNAME_RE = re.compile(r"^[\w\u4e00-\u9fa5]{2,32}$")


class ApiError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


class Handler(SimpleHTTPRequestHandler):
    server_version = "LedgerLocal/1.0"
    protocol_version = "HTTP/1.1"
    login_attempts = {}
    store = None

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(APP_DIR), **kwargs)

    def log_message(self, fmt, *args):
        # 不记录请求头/正文，避免令牌或账号信息进入日志
        sys.stderr.write("[ledger-api] %s %s\n" % (self.command, urlparse(self.path).path))

    # ---------- 基础响应 ----------
    def cors_headers(self):
        origin = self.headers.get("Origin", "*")
        self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Vary", "Origin")

    def send_json(self, obj, status=200):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.cors_headers()
        self.end_headers()
        self.wfile.write(data)

    def read_json(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            raise ApiError("请求长度无效")
        if length <= 0:
            return {}
        if length > MAX_BODY:
            raise ApiError("数据过大，请分批推送", 413)
        try:
            obj = json.loads(self.rfile.read(length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ApiError("请求不是有效的 JSON")
        if not isinstance(obj, dict):
            raise ApiError("请求格式不正确")
        return obj

    def route(self):
        return urlparse(self.path).path

    def client_ip(self):
        return self.client_address[0] if self.client_address else "unknown"

    def bearer(self):
        auth = self.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            raise ApiError("请先登录", 401)
        token = auth[7:].strip()
        if not token:
            raise ApiError("请先登录", 401)
        return token

    def do_OPTIONS(self):
        if self.route().startswith("/api/"):
            self.send_response(204)
            self.send_header("Content-Length", "0")
            self.cors_headers()
            self.end_headers()
        else:
            super().do_OPTIONS()

    def do_GET(self):
        path = self.route()
        if path.startswith("/api/"):
            self.dispatch(path, "GET")
        else:
            super().do_GET()

    def do_POST(self):
        path = self.route()
        if path.startswith("/api/"):
            self.dispatch(path, "POST")
        else:
            self.send_error(405, "仅 /api/ 支持 POST")

    def dispatch(self, path, method):
        store = self.store
        try:
            key = (method, path)
            if key == ("GET", "/api/health"):
                result = store.health()
            elif key == ("POST", "/api/register"):
                body = self.read_json()
                username = str(body.get("username") or "").strip()
                password = str(body.get("password") or "")
                nickname = str(body.get("nickname") or "").strip()[:24] or username
                if not USERNAME_RE.match(username):
                    raise ApiError("用户名需为 2-32 位字母、数字、下划线或中文")
                if len(password) < 6:
                    raise ApiError("密码至少 6 位")
                if len(password) > 128:
                    raise ApiError("密码过长")
                result = store.register(username, password, nickname, self.client_ip())
            elif key == ("POST", "/api/login"):
                body = self.read_json()
                bucket = int(time.time() // 300)
                ck = (self.client_ip(), bucket)
                if self.login_attempts.get(ck, 0) >= 10:
                    raise ApiError("尝试次数过多，请 5 分钟后再试", 429)
                try:
                    result = store.login(str(body.get("username") or "").strip(),
                                         str(body.get("password") or ""), self.client_ip())
                except StoreError as e:
                    if e.status == 401:
                        self.login_attempts[ck] = self.login_attempts.get(ck, 0) + 1
                    raise
            elif key == ("POST", "/api/logout"):
                result = store.logout(self.bearer()) or {}
            elif key == ("GET", "/api/me"):
                result = {"user": store.current_user(self.bearer())}
            elif key == ("GET", "/api/sync/status"):
                result = store.status(store.current_user(self.bearer()))
            elif key == ("POST", "/api/sync/push"):
                result = store.push(store.current_user(self.bearer()), self.read_json(), self.client_ip())
            elif key == ("GET", "/api/sync/pull"):
                result = store.pull(store.current_user(self.bearer()), self.client_ip())
            else:
                raise ApiError("接口不存在", 404)
            self.send_json({"ok": True, **result})
        except (ApiError, StoreError) as e:
            self.send_json({"ok": False, "error": str(e)}, e.status)
        except Exception:
            self.send_json({"ok": False, "error": "服务处理失败"}, 500)


def main():
    parser = argparse.ArgumentParser(description="肖肖账本数据服务")
    parser.add_argument("--host", default="127.0.0.1", help="监听地址，手机同网测试用 0.0.0.0")
    parser.add_argument("--port", type=int, default=8765, help="监听端口，默认 8765")
    parser.add_argument("--db", default=None, choices=["sqlite", "mysql"], help="数据库后端，缺省读 db_config.json")
    args = parser.parse_args()

    store = create_store(args.db)
    Handler.store = store
    handler = partial(Handler)
    server = ThreadingHTTPServer((args.host, args.port), handler)
    server.daemon_threads = True
    print("肖肖账本数据服务已启动")
    print("  应用地址: http://%s:%d/" % ("127.0.0.1" if args.host == "0.0.0.0" else args.host, args.port))
    print("  数据库:   %s" % store.name)
    print("  停止服务: Ctrl+C")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
