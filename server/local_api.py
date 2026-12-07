#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""小票记账 · 本机数据服务

零第三方依赖：Python 标准库 http.server + sqlite3。
同时提供静态站点（app/）与 /api/ 接口；账目按账号隔离存储。

启动：python server/local_api.py [--host 127.0.0.1] [--port 8765]
手机同网测试：python server/local_api.py --host 0.0.0.0 --port 8765
安全说明：密码只以 PBKDF2 加盐哈希入库；令牌随机生成且仅存哈希；
本文件与数据库中均不包含任何明文凭据。
"""
import argparse
import hashlib
import hmac
import json
import re
import secrets
import sqlite3
import sys
import time
from datetime import datetime, timedelta, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent.parent
APP_DIR = ROOT / "app"
DATA_DIR = ROOT / "server" / "data"
DB_PATH = DATA_DIR / "ledger.db"

MAX_BODY = 25 * 1024 * 1024  # 25MB，覆盖小票图片
PBKDF2_ROUNDS = 200000
TOKEN_DAYS = 30
USERNAME_RE = re.compile(r"^[\w\u4e00-\u9fa5]{2,32}$")

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  nickname TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS records (
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(user_id, id),
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_records_user_kind ON records(user_id, kind);
CREATE TABLE IF NOT EXISTS sync_meta (
  user_id INTEGER PRIMARY KEY,
  last_push_at TEXT,
  last_pull_at TEXT,
  push_count INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
"""

KINDS = ("bill", "receipt", "recurring", "settings")


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def hash_password(password, salt):
    return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), PBKDF2_ROUNDS).hex()


def token_hash(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def connect():
    conn = sqlite3.connect(str(DB_PATH), timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with connect() as conn:
        conn.executescript(SCHEMA)
    return DB_PATH


class ApiError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


class Handler(SimpleHTTPRequestHandler):
    server_version = "LedgerLocal/0.2"
    protocol_version = "HTTP/1.1"
    login_attempts = {}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(APP_DIR), **kwargs)

    def log_message(self, fmt, *args):
        # 不记录请求头/正文，避免令牌或账号信息进入日志
        sys.stderr.write("[local-api] %s %s\n" % (self.command, urlparse(self.path).path))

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
        try:
            with connect() as conn:
                key = (method, path)
                if key == ("GET", "/api/health"):
                    result = self.api_health(conn)
                elif key == ("POST", "/api/register"):
                    result = self.api_register(conn, self.read_json())
                elif key == ("POST", "/api/login"):
                    result = self.api_login(conn, self.read_json())
                elif key == ("POST", "/api/logout"):
                    result = self.api_logout(conn)
                elif key == ("GET", "/api/me"):
                    result = self.api_me(conn)
                elif key == ("GET", "/api/sync/status"):
                    result = self.api_status(conn)
                elif key == ("POST", "/api/sync/push"):
                    result = self.api_push(conn, self.read_json())
                elif key == ("GET", "/api/sync/pull"):
                    result = self.api_pull(conn)
                else:
                    raise ApiError("接口不存在", 404)
            self.send_json({"ok": True, **result})
        except ApiError as e:
            self.send_json({"ok": False, "error": str(e)}, e.status)
        except sqlite3.IntegrityError:
            self.send_json({"ok": False, "error": "用户名已存在"}, 409)
        except Exception as e:
            self.send_json({"ok": False, "error": "服务处理失败：%s" % type(e).__name__}, 500)

    # ---------- 身份 ----------
    def api_health(self, conn):
        count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        return {"service": "ledger-local", "version": "0.2", "registeredUsers": count}

    def current_user(self, conn):
        auth = self.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            raise ApiError("请先登录", 401)
        token = auth[7:].strip()
        row = conn.execute(
            """SELECT u.id, u.username, u.nickname, u.created_at, u.last_login_at
               FROM sessions s JOIN users u ON u.id = s.user_id
               WHERE s.token_hash = ? AND s.expires_at > ?""",
            (token_hash(token), now_iso()),
        ).fetchone()
        if not row:
            raise ApiError("登录已过期，请重新登录", 401)
        return row

    def issue_token(self, conn, user_id):
        token = secrets.token_urlsafe(32)
        expires = (datetime.now(timezone.utc) + timedelta(days=TOKEN_DAYS)).isoformat(timespec="seconds")
        conn.execute(
            "INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)",
            (token_hash(token), user_id, now_iso(), expires),
        )
        return token

    def api_register(self, conn, body):
        username = str(body.get("username") or "").strip()
        password = str(body.get("password") or "")
        nickname = str(body.get("nickname") or "").strip()[:24] or username
        if not USERNAME_RE.match(username):
            raise ApiError("用户名需为 2-32 位字母、数字、下划线或中文")
        if len(password) < 6:
            raise ApiError("密码至少 6 位")
        if len(password) > 128:
            raise ApiError("密码过长")
        if conn.execute("SELECT 1 FROM users WHERE username = ?", (username,)).fetchone():
            raise ApiError("用户名已存在", 409)
        salt = secrets.token_hex(16)
        cur = conn.execute(
            "INSERT INTO users(username,password_hash,salt,nickname,created_at) VALUES(?,?,?,?,?)",
            (username, hash_password(password, salt), salt, nickname, now_iso()),
        )
        user_id = cur.lastrowid
        conn.execute("INSERT INTO sync_meta(user_id) VALUES(?)", (user_id,))
        token = self.issue_token(conn, user_id)
        return {"token": token, "user": {"id": user_id, "username": username, "nickname": nickname}}

    def api_login(self, conn, body):
        username = str(body.get("username") or "").strip()
        password = str(body.get("password") or "")
        ip = self.client_address[0] if self.client_address else "unknown"
        bucket = int(time.time() // 300)
        attempts = self.login_attempts.get((ip, bucket), 0)
        if attempts >= 10:
            raise ApiError("尝试次数过多，请 5 分钟后再试", 429)
        row = conn.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
        if not row or not hmac.compare_digest(row["password_hash"], hash_password(password, row["salt"])):
            self.login_attempts[(ip, bucket)] = attempts + 1
            raise ApiError("用户名或密码错误", 401)
        conn.execute("UPDATE users SET last_login_at = ? WHERE id = ?", (now_iso(), row["id"]))
        token = self.issue_token(conn, row["id"])
        return {"token": token, "user": {"id": row["id"], "username": row["username"], "nickname": row["nickname"]}}

    def api_logout(self, conn):
        user = self.current_user(conn)
        auth = self.headers.get("Authorization", "")
        token = auth[7:].strip() if auth.startswith("Bearer ") else ""
        conn.execute("DELETE FROM sessions WHERE token_hash = ? AND user_id = ?", (token_hash(token), user["id"]))
        return {}

    def api_me(self, conn):
        u = self.current_user(conn)
        return {"user": {"id": u["id"], "username": u["username"], "nickname": u["nickname"], "createdAt": u["created_at"]}}

    # ---------- 数据同步 ----------
    def api_status(self, conn):
        u = self.current_user(conn)
        counts = {}
        for kind in KINDS:
            counts[kind] = conn.execute("SELECT COUNT(*) FROM records WHERE user_id = ? AND kind = ?", (u["id"], kind)).fetchone()[0]
        meta = conn.execute("SELECT * FROM sync_meta WHERE user_id = ?", (u["id"],)).fetchone()
        return {
            "counts": counts,
            "lastPushAt": meta["last_push_at"] if meta else None,
            "lastPullAt": meta["last_pull_at"] if meta else None,
            "pushCount": meta["push_count"] if meta else 0,
        }

    def api_push(self, conn, body):
        u = self.current_user(conn)
        replace = bool(body.get("replace"))
        incoming = []
        for kind, key in (("bill", "bills"), ("receipt", "receipts"), ("recurring", "recurring")):
            items = body.get(key, [])
            if not isinstance(items, list):
                raise ApiError("%s 格式不正确" % key)
            for item in items:
                if not isinstance(item, dict):
                    continue
                rid = str(item.get("id") or "").strip()
                if not rid or len(rid) > 120:
                    continue
                incoming.append((kind, rid, item))
        settings = body.get("settings")
        if isinstance(settings, dict):
            incoming.append(("settings", "settings", settings))

        ts = now_iso()
        for kind, rid, item in incoming:
            conn.execute(
                """INSERT INTO records(user_id,kind,id,payload,updated_at) VALUES(?,?,?,?,?)
                   ON CONFLICT(user_id,id) DO UPDATE SET
                     kind=excluded.kind, payload=excluded.payload, updated_at=excluded.updated_at""",
                (u["id"], kind, rid, json.dumps(item, ensure_ascii=False), ts),
            )

        deleted = 0
        if replace:
            ids = [rid for _, rid, _ in incoming]
            if ids:
                marks = ",".join("?" for _ in ids)
                deleted = conn.execute(
                    "DELETE FROM records WHERE user_id = ? AND id NOT IN (%s)" % marks,
                    [u["id"]] + ids,
                ).rowcount
        conn.execute(
            "UPDATE sync_meta SET last_push_at = ?, push_count = push_count + 1 WHERE user_id = ?",
            (ts, u["id"]),
        )
        return {"saved": len(incoming), "deleted": deleted, "pushedAt": ts}

    def api_pull(self, conn):
        u = self.current_user(conn)
        rows = conn.execute("SELECT kind, payload FROM records WHERE user_id = ?", (u["id"],)).fetchall()
        result = {"bills": [], "receipts": [], "recurring": [], "settings": {}}
        for row in rows:
            try:
                obj = json.loads(row["payload"])
            except json.JSONDecodeError:
                continue
            if row["kind"] == "bill":
                result["bills"].append(obj)
            elif row["kind"] == "receipt":
                result["receipts"].append(obj)
            elif row["kind"] == "recurring":
                result["recurring"].append(obj)
            elif row["kind"] == "settings":
                result["settings"] = obj
        ts = now_iso()
        conn.execute("UPDATE sync_meta SET last_pull_at = ? WHERE user_id = ?", (ts, u["id"]))
        result["pulledAt"] = ts
        return result


def main():
    parser = argparse.ArgumentParser(description="小票记账本机数据服务")
    parser.add_argument("--host", default="127.0.0.1", help="监听地址，手机同网测试用 0.0.0.0")
    parser.add_argument("--port", type=int, default=8765, help="监听端口，默认 8765")
    args = parser.parse_args()

    db = init_db()
    handler = partial(Handler)
    server = ThreadingHTTPServer((args.host, args.port), handler)
    server.daemon_threads = True
    print("小票记账本机服务已启动")
    print("  应用地址: http://%s:%d/" % ("127.0.0.1" if args.host == "0.0.0.0" else args.host, args.port))
    print("  数据库:   %s" % db)
    print("  停止服务: Ctrl+C")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
