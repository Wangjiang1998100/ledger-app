#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""肖肖账本 · 统一数据访问层

对 HTTP 层暴露一致接口，支持两种后端：
  - sqlite : 本机零依赖开发/回退，单文件 server/data/ledger.db（JSON payload 存储）
  - mysql  : 云端生产，结构化表 + 中文备注，server/db_config.json 读取连接配置

安全：密码只以 PBKDF2 加盐哈希入库，令牌只存哈希，业务数据一律按 user_id 隔离。
本文件不包含任何明文凭据。
"""
import hashlib
import hmac
import json
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

PBKDF2_ROUNDS = 200000
TOKEN_DAYS = 30
KINDS = ("bill", "receipt", "recurring", "settings")
MAX_ID_LEN = 120

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "server" / "data"
DB_PATH = DATA_DIR / "ledger.db"
CONFIG_PATH = ROOT / "server" / "db_config.json"

SQLITE_SCHEMA = """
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
  pull_count INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS ops_sync_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  action TEXT NOT NULL,
  sync_mode TEXT NOT NULL DEFAULT '',
  saved_count INTEGER NOT NULL DEFAULT 0,
  deleted_count INTEGER NOT NULL DEFAULT 0,
  client_ip TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
"""


def now_iso():
    """UTC ISO 字符串，用于对外返回与 sqlite 存储。"""
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def now_sql():
    """UTC 字符串，用于 MySQL DATETIME 字段。"""
    return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")


def sql_to_iso(value):
    """MySQL DATETIME -> 带时区的 ISO 字符串，便于前端 new Date() 解析。"""
    if not value:
        return None
    if isinstance(value, datetime):
        return value.replace(tzinfo=timezone.utc).isoformat(timespec="seconds")
    return str(value).replace(" ", "T") + "+00:00"


def hash_password(password, salt):
    return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), PBKDF2_ROUNDS).hex()


def token_hash(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


class StoreError(Exception):
    """数据层业务异常，HTTP 层转成对应的状态码。"""
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def _num(value, default=None):
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _text(value, limit=None):
    s = "" if value is None else str(value)
    return s[:limit] if limit else s


class SqliteStore:
    """本机零依赖后端：与 v0.2 版数据格式完全一致。"""
    name = "sqlite"

    def __init__(self):
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        with self.connection() as conn:
            conn.executescript(SQLITE_SCHEMA)
            # 兼容 v0.2 旧库：sync_meta 早期无 pull_count 列
            cols = {row["name"] for row in conn.execute("PRAGMA table_info(sync_meta)")}
            if "pull_count" not in cols:
                conn.execute("ALTER TABLE sync_meta ADD COLUMN pull_count INTEGER NOT NULL DEFAULT 0")

    @contextmanager
    def connection(self):
        conn = sqlite3.connect(str(DB_PATH), timeout=10)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _issue_token(self, conn, user_id):
        token = secrets.token_urlsafe(32)
        expires = (datetime.now(timezone.utc) + timedelta(days=TOKEN_DAYS)).isoformat(timespec="seconds")
        conn.execute("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)",
                     (token_hash(token), user_id, now_iso(), expires))
        return token

    def _audit(self, conn, user_id, action, mode="", saved=0, deleted=0, ip=""):
        conn.execute("""INSERT INTO ops_sync_log(user_id,action,sync_mode,saved_count,deleted_count,client_ip,created_at)
                        VALUES(?,?,?,?,?,?,?)""", (user_id, action, mode, saved, deleted, ip, now_iso()))

    def health(self):
        with self.connection() as conn:
            count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        return {"service": "ledger-local", "version": "1.0", "database": "sqlite", "registeredUsers": count}

    def register(self, username, password, nickname, ip=""):
        with self.connection() as conn:
            if conn.execute("SELECT 1 FROM users WHERE username = ?", (username,)).fetchone():
                raise StoreError("用户名已存在", 409)
            salt = secrets.token_hex(16)
            cur = conn.execute("INSERT INTO users(username,password_hash,salt,nickname,created_at) VALUES(?,?,?,?,?)",
                               (username, hash_password(password, salt), salt, nickname, now_iso()))
            uid = cur.lastrowid
            conn.execute("INSERT INTO sync_meta(user_id) VALUES(?)", (uid,))
            token = self._issue_token(conn, uid)
            self._audit(conn, uid, "register", ip=ip)
        return {"token": token, "user": {"id": uid, "username": username, "nickname": nickname}}

    def login(self, username, password, ip=""):
        with self.connection() as conn:
            row = conn.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
            if not row or not hmac.compare_digest(row["password_hash"], hash_password(password, row["salt"])):
                raise StoreError("用户名或密码错误", 401)
            conn.execute("UPDATE users SET last_login_at = ? WHERE id = ?", (now_iso(), row["id"]))
            token = self._issue_token(conn, row["id"])
            self._audit(conn, row["id"], "login", ip=ip)
            return {"token": token, "user": {"id": row["id"], "username": row["username"],
                                             "nickname": row["nickname"]}}

    def current_user(self, token):
        with self.connection() as conn:
            row = conn.execute(
                """SELECT u.id, u.username, u.nickname, u.created_at, u.last_login_at
                   FROM sessions s JOIN users u ON u.id = s.user_id
                   WHERE s.token_hash = ? AND s.expires_at > ?""",
                (token_hash(token), now_iso())).fetchone()
        if not row:
            raise StoreError("登录已过期，请重新登录", 401)
        return {"id": row["id"], "username": row["username"], "nickname": row["nickname"],
                "createdAt": row["created_at"]}

    def logout(self, token):
        user = self.current_user(token)
        with self.connection() as conn:
            conn.execute("DELETE FROM sessions WHERE token_hash = ? AND user_id = ?", (token_hash(token), user["id"]))
            self._audit(conn, user["id"], "logout")

    def status(self, user):
        with self.connection() as conn:
            counts = {kind: conn.execute("SELECT COUNT(*) FROM records WHERE user_id = ? AND kind = ?",
                                         (user["id"], kind)).fetchone()[0] for kind in KINDS}
            meta = conn.execute("SELECT * FROM sync_meta WHERE user_id = ?", (user["id"],)).fetchone()
        return {"counts": counts,
                "lastPushAt": meta["last_push_at"] if meta else None,
                "lastPullAt": meta["last_pull_at"] if meta else None,
                "pushCount": meta["push_count"] if meta else 0}

    @staticmethod
    def incoming(body):
        items = []
        for kind, key in (("bill", "bills"), ("receipt", "receipts"), ("recurring", "recurring")):
            seq = body.get(key, [])
            if not isinstance(seq, list):
                raise StoreError("%s 格式不正确" % key)
            for item in seq:
                if not isinstance(item, dict):
                    continue
                rid = str(item.get("id") or "").strip()
                if rid and len(rid) <= MAX_ID_LEN:
                    items.append((kind, rid, item))
        if isinstance(body.get("settings"), dict):
            items.append(("settings", "settings", body["settings"]))
        return items

    def push(self, user, body, ip=""):
        incoming = self.incoming(body)
        replace = bool(body.get("replace"))
        ts = now_iso()
        with self.connection() as conn:
            for kind, rid, item in incoming:
                conn.execute("""INSERT INTO records(user_id,kind,id,payload,updated_at) VALUES(?,?,?,?,?)
                                ON CONFLICT(user_id,id) DO UPDATE SET
                                  kind=excluded.kind, payload=excluded.payload, updated_at=excluded.updated_at""",
                             (user["id"], kind, rid, json.dumps(item, ensure_ascii=False), ts))
            deleted = 0
            if replace:
                ids = [rid for _, rid, _ in incoming]
                if ids:
                    marks = ",".join("?" for _ in ids)
                    deleted = conn.execute("DELETE FROM records WHERE user_id = ? AND id NOT IN (%s)" % marks,
                                           [user["id"]] + ids).rowcount
            conn.execute("UPDATE sync_meta SET last_push_at = ?, push_count = push_count + 1 WHERE user_id = ?",
                         (ts, user["id"]))
            self._audit(conn, user["id"], "push", "replace" if replace else "merge", len(incoming), deleted, ip)
        return {"saved": len(incoming), "deleted": deleted, "pushedAt": ts}

    def pull(self, user, ip=""):
        with self.connection() as conn:
            rows = conn.execute("SELECT kind, payload FROM records WHERE user_id = ?", (user["id"],)).fetchall()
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
            conn.execute("UPDATE sync_meta SET last_pull_at = ?, pull_count = pull_count + 1 WHERE user_id = ?",
                         (ts, user["id"]))
            self._audit(conn, user["id"], "pull", "merge", 0, 0, ip)
        result["pulledAt"] = ts
        return result


class MysqlStore:
    """云端 MySQL 后端：结构化表存储，字段/表名/备注见 server/mysql/001_schema.sql。"""
    name = "mysql"

    def __init__(self, config):
        vendor = ROOT / "server" / "vendor"
        if vendor.is_dir() and str(vendor) not in __import__("sys").path:
            __import__("sys").path.insert(0, str(vendor))
        import pymysql  # noqa: F401  (纯 Python 驱动，放置于 server/vendor/)
        self.pymysql = pymysql
        self.cfg = {
            "host": config.get("host", "127.0.0.1"),
            "port": int(config.get("port", 3306)),
            "user": config.get("user"),
            "password": config.get("password"),
            "database": config.get("database", "ledger_app"),
            "charset": "utf8mb4",
            "cursorclass": pymysql.cursors.DictCursor,
            "autocommit": False,
            "connect_timeout": 10,
            "read_timeout": 30,
            "write_timeout": 60,
        }
        self.max_allowed = None
        with self.connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT 1")

    @contextmanager
    def connection(self):
        conn = self.pymysql.connect(**self.cfg)
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _issue_token(self, cur, user_id):
        token = secrets.token_urlsafe(32)
        expires = (datetime.now(timezone.utc) + timedelta(days=TOKEN_DAYS)).strftime("%Y-%m-%d %H:%M:%S")
        cur.execute("INSERT INTO sys_session(token_hash,user_id,created_at,expires_at) VALUES(%s,%s,%s,%s)",
                    (token_hash(token), user_id, now_sql(), expires))
        return token

    def _audit(self, cur, user_id, action, mode="", saved=0, deleted=0, ip=""):
        cur.execute("""INSERT INTO ops_sync_log(user_id,action,sync_mode,saved_count,deleted_count,client_ip,created_at)
                       VALUES(%s,%s,%s,%s,%s,%s,%s)""",
                    (user_id, action, mode, saved, deleted, ip[:64], now_sql()))

    def health(self):
        with self.connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT COUNT(*) AS c FROM sys_user")
                count = cur.fetchone()["c"]
        return {"service": "ledger-local", "version": "1.0", "database": "mysql", "registeredUsers": count}

    def register(self, username, password, nickname, ip=""):
        with self.connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT 1 FROM sys_user WHERE username = %s", (username,))
                if cur.fetchone():
                    raise StoreError("用户名已存在", 409)
                salt = secrets.token_hex(16)
                cur.execute("""INSERT INTO sys_user(username,password_hash,salt,nickname,status,created_at)
                               VALUES(%s,%s,%s,%s,1,%s)""",
                            (username, hash_password(password, salt), salt, nickname, now_sql()))
                uid = cur.lastrowid
                cur.execute("INSERT INTO ops_sync_meta(user_id) VALUES(%s)", (uid,))
                token = self._issue_token(cur, uid)
                self._init_defaults(cur, uid)
                self._audit(cur, uid, "register", ip=ip)
        return {"token": token, "user": {"id": uid, "username": username, "nickname": nickname}}

    def _init_defaults(self, cur, user_id):
        """新账号预置默认分类与账户字典，后续由 settings 同步覆盖。"""
        defaults = [("餐饮", "食", "#C2712E", "expense"), ("超市", "超", "#1B6E5B", "expense"),
                    ("日用", "用", "#5B7FA6", "expense"), ("交通", "行", "#6C63A6", "expense"),
                    ("服饰", "衣", "#B0587A", "expense"), ("娱乐", "乐", "#C39A2C", "expense"),
                    ("医疗", "药", "#3E8E8A", "expense"), ("居住", "住", "#7A6A55", "expense"),
                    ("人情", "礼", "#A4554E", "expense"), ("其他", "·", "#8A9693", "expense"),
                    ("工资", "薪", "#1B8A5A", "income"), ("副业", "副", "#2E9C77", "income"),
                    ("理财", "益", "#5B9E4A", "income"), ("红包", "红", "#B0587A", "income"),
                    ("其他收入", "·", "#8A9693", "income")]
        for i, (name, icon, color, typ) in enumerate(defaults):
            cur.execute("""INSERT INTO biz_category(user_id,name,icon,color,category_type,sort_no)
                           VALUES(%s,%s,%s,%s,%s,%s)""", (user_id, name, icon, color, typ, i))
        for i, name in enumerate(["现金", "微信", "支付宝", "银行卡", "信用卡", "其他"]):
            cur.execute("INSERT INTO biz_account(user_id,name,sort_no) VALUES(%s,%s,%s)", (user_id, name, i))
        cur.execute("""INSERT INTO sys_user_setting(user_id,setting_key,setting_value,remark)
                       VALUES(%s,'budget_total',%s,'月度总预算(元)'),
                             (%s,'category_budgets',%s,'各分类预算(JSON对象)')""",
                    (user_id, "0", user_id, "{}"))

    def login(self, username, password, ip=""):
        with self.connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT * FROM sys_user WHERE username = %s", (username,))
                row = cur.fetchone()
                if not row or row["status"] != 1 or not hmac.compare_digest(
                        row["password_hash"], hash_password(password, row["salt"])):
                    raise StoreError("用户名或密码错误", 401)
                cur.execute("UPDATE sys_user SET last_login_at = %s WHERE id = %s", (now_sql(), row["id"]))
                token = self._issue_token(cur, row["id"])
                self._audit(cur, row["id"], "login", ip=ip)
                return {"token": token, "user": {"id": row["id"], "username": row["username"],
                                                 "nickname": row["nickname"]}}

    def current_user(self, token):
        with self.connection() as conn:
            with conn.cursor() as cur:
                cur.execute("""SELECT u.id, u.username, u.nickname, u.created_at, u.last_login_at
                               FROM sys_session s JOIN sys_user u ON u.id = s.user_id
                               WHERE s.token_hash = %s AND s.expires_at > %s AND u.status = 1""",
                            (token_hash(token), now_sql()))
                row = cur.fetchone()
        if not row:
            raise StoreError("登录已过期，请重新登录", 401)
        return {"id": row["id"], "username": row["username"], "nickname": row["nickname"],
                "createdAt": sql_to_iso(row["created_at"])}

    def logout(self, token):
        user = self.current_user(token)
        with self.connection() as conn:
            with conn.cursor() as cur:
                cur.execute("DELETE FROM sys_session WHERE token_hash = %s AND user_id = %s",
                            (token_hash(token), user["id"]))
                self._audit(cur, user["id"], "logout")

    def status(self, user):
        tables = {"bill": "biz_bill", "receipt": "biz_receipt",
                  "recurring": "biz_recurring", "settings": "sys_user_setting"}
        with self.connection() as conn:
            with conn.cursor() as cur:
                counts = {}
                for kind, table in tables.items():
                    cur.execute("SELECT COUNT(*) AS c FROM %s WHERE user_id = %%s" % table, (user["id"],))
                    counts[kind] = cur.fetchone()["c"]
                # 与 sqlite 后端语义对齐：设置按「一份用户配置」计数，不按 KV 行数
                counts["settings"] = 1 if counts["settings"] else 0
                cur.execute("SELECT * FROM ops_sync_meta WHERE user_id = %s", (user["id"],))
                meta = cur.fetchone()
        return {"counts": counts,
                "lastPushAt": sql_to_iso(meta["last_push_at"]) if meta else None,
                "lastPullAt": sql_to_iso(meta["last_pull_at"]) if meta else None,
                "pushCount": meta["push_count"] if meta else 0}

    def incoming(self, body):
        return SqliteStore.incoming(body)

    def _upsert_bill(self, cur, user_id, item, rid):
        cur.execute("""INSERT INTO biz_bill
            (user_id,id,bill_type,amount,category,account,bill_date,note,image_data,from_ocr,receipt_id,app_created_at)
            VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
            ON DUPLICATE KEY UPDATE bill_type=VALUES(bill_type),amount=VALUES(amount),category=VALUES(category),
              account=VALUES(account),bill_date=VALUES(bill_date),note=VALUES(note),image_data=VALUES(image_data),
              from_ocr=VALUES(from_ocr),receipt_id=VALUES(receipt_id),app_created_at=VALUES(app_created_at)""",
                    (user_id, rid, _text(item.get("type"), 16) or "expense",
                     _num(item.get("amount"), 0), _text(item.get("category"), 64),
                     _text(item.get("account"), 64), _text(item.get("date"), 10) or now_sql()[:10],
                     _text(item.get("note"), 255), item.get("image") or None,
                     1 if item.get("fromOcr") else 0, item.get("receiptId") or None,
                     item.get("createdAt")))

    def _upsert_receipt(self, cur, user_id, item, rid):
        parsed = item.get("parsed") if isinstance(item.get("parsed"), dict) else {}
        items = parsed.get("items") if isinstance(parsed.get("items"), list) else []
        cur.execute("""INSERT INTO biz_receipt
            (user_id,id,image_data,ocr_text,merchant,amount,receipt_date,category,confidence,parsed_json,app_created_at)
            VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
            ON DUPLICATE KEY UPDATE image_data=VALUES(image_data),ocr_text=VALUES(ocr_text),
              merchant=VALUES(merchant),amount=VALUES(amount),receipt_date=VALUES(receipt_date),
              category=VALUES(category),confidence=VALUES(confidence),parsed_json=VALUES(parsed_json),
              app_created_at=VALUES(app_created_at)""",
                    (user_id, rid, item.get("image") or None,
                     item.get("text") if item.get("text") is not None else parsed.get("raw"),
                     _text(parsed.get("merchant"), 128), _num(parsed.get("amount")),
                     _text(parsed.get("date"), 10) or None, _text(parsed.get("category"), 64),
                     _num(parsed.get("confidence")),
                     json.dumps(parsed, ensure_ascii=False) if parsed else None,
                     item.get("createdAt")))
        cur.execute("DELETE FROM biz_receipt_item WHERE user_id = %s AND receipt_id = %s", (user_id, rid))
        for order, entry in enumerate(items[:500]):
            if not isinstance(entry, dict):
                continue
            cur.execute("""INSERT INTO biz_receipt_item(user_id,receipt_id,item_name,item_amount,sort_no)
                           VALUES(%s,%s,%s,%s,%s)""",
                        (user_id, rid, _text(entry.get("name"), 255), _num(entry.get("amount")), order))

    def _upsert_recurring(self, cur, user_id, item, rid):
        cur.execute("""INSERT INTO biz_recurring(user_id,id,name,amount,cycle_day)
                       VALUES(%s,%s,%s,%s,%s)
                       ON DUPLICATE KEY UPDATE name=VALUES(name),amount=VALUES(amount),cycle_day=VALUES(cycle_day)""",
                    (user_id, rid, _text(item.get("name"), 128), _num(item.get("amount"), 0),
                     int(_num(item.get("day"), 1) or 1)))

    def _replace_settings(self, cur, user_id, settings):
        """设置是全量覆盖：分类、账户、预算按本次 settings 重建。"""
        cur.execute("DELETE FROM biz_category WHERE user_id = %s", (user_id,))
        cur.execute("DELETE FROM biz_account WHERE user_id = %s", (user_id,))
        for order, cat in enumerate(settings.get("categories") or []):
            if not isinstance(cat, dict) or not cat.get("name"):
                continue
            cur.execute("""INSERT INTO biz_category(user_id,name,icon,color,category_type,sort_no)
                           VALUES(%s,%s,%s,%s,%s,%s)
                           ON DUPLICATE KEY UPDATE icon=VALUES(icon),color=VALUES(color),sort_no=VALUES(sort_no)""",
                        (user_id, _text(cat.get("name"), 64), _text(cat.get("icon"), 16),
                         _text(cat.get("color"), 7), _text(cat.get("type"), 16) or "expense", order))
        for order, name in enumerate(settings.get("accounts") or []):
            cur.execute("INSERT INTO biz_account(user_id,name,sort_no) VALUES(%s,%s,%s)",
                        (user_id, _text(name, 64), order))
        for key, value in (("budget_total", settings.get("budgetTotal", 0)),
                           ("category_budgets", settings.get("categoryBudgets", {}))):
            cur.execute("""INSERT INTO sys_user_setting(user_id,setting_key,setting_value,remark)
                           VALUES(%s,%s,%s,%s)
                           ON DUPLICATE KEY UPDATE setting_value=VALUES(setting_value)""",
                        (user_id, key, json.dumps(value, ensure_ascii=False), ""))

    def push(self, user, body, ip=""):
        incoming = self.incoming(body)
        replace = bool(body.get("replace"))
        ts = now_sql()
        with self.connection() as conn:
            with conn.cursor() as cur:
                for kind, rid, item in incoming:
                    if kind == "bill":
                        self._upsert_bill(cur, user["id"], item, rid)
                    elif kind == "receipt":
                        self._upsert_receipt(cur, user["id"], item, rid)
                    elif kind == "recurring":
                        self._upsert_recurring(cur, user["id"], item, rid)
                    elif kind == "settings":
                        self._replace_settings(cur, user["id"], item)
                deleted = 0
                if replace:
                    for table, keys in (("biz_bill", [r for k, r, _ in incoming if k == "bill"]),
                                        ("biz_receipt", [r for k, r, _ in incoming if k == "receipt"]),
                                        ("biz_recurring", [r for k, r, _ in incoming if k == "recurring"])):
                        if keys:
                            marks = ",".join(["%s"] * len(keys))
                            cur.execute("DELETE FROM %s WHERE user_id = %%s AND id NOT IN (%s)" % (table, marks),
                                        [user["id"]] + keys)
                        else:
                            cur.execute("DELETE FROM %s WHERE user_id = %%s" % table, (user["id"],))
                        deleted += cur.rowcount
                cur.execute("""UPDATE ops_sync_meta SET last_push_at=%s, push_count=push_count+1
                               WHERE user_id=%s""", (ts, user["id"]))
                self._audit(cur, user["id"], "push", "replace" if replace else "merge", len(incoming), deleted, ip)
        return {"saved": len(incoming), "deleted": deleted, "pushedAt": sql_to_iso(ts)}

    def pull(self, user, ip=""):
        uid = user["id"]
        with self.connection() as conn:
            with conn.cursor() as cur:
                result = {"bills": [], "receipts": [], "recurring": [], "settings": {}}
                cur.execute("SELECT * FROM biz_bill WHERE user_id = %s", (uid,))
                for r in cur.fetchall():
                    result["bills"].append({
                        "id": r["id"], "type": r["bill_type"], "amount": float(r["amount"]),
                        "category": r["category"], "account": r["account"],
                        "date": r["bill_date"].isoformat() if r["bill_date"] else "",
                        "note": r["note"], "image": r["image_data"] or "",
                        "fromOcr": bool(r["from_ocr"]), "receiptId": r["receipt_id"],
                        "createdAt": r["app_created_at"]})
                cur.execute("SELECT * FROM biz_receipt WHERE user_id = %s", (uid,))
                for r in cur.fetchall():
                    parsed = r["parsed_json"]
                    if isinstance(parsed, str):
                        try:
                            parsed = json.loads(parsed)
                        except json.JSONDecodeError:
                            parsed = {}
                    parsed = parsed or {}
                    result["receipts"].append({
                        "id": r["id"], "image": r["image_data"] or "",
                        "text": r["ocr_text"] or "", "parsed": parsed,
                        "createdAt": r["app_created_at"]})
                cur.execute("SELECT * FROM biz_recurring WHERE user_id = %s", (uid,))
                for r in cur.fetchall():
                    result["recurring"].append({"id": r["id"], "name": r["name"],
                                                "amount": float(r["amount"]), "day": r["cycle_day"]})
                cur.execute("SELECT * FROM biz_category WHERE user_id = %s ORDER BY sort_no", (uid,))
                cats = [{"name": r["name"], "icon": r["icon"], "color": r["color"], "type": r["category_type"]}
                        for r in cur.fetchall()]
                cur.execute("SELECT * FROM biz_account WHERE user_id = %s ORDER BY sort_no", (uid,))
                accounts = [r["name"] for r in cur.fetchall()]
                cur.execute("SELECT * FROM sys_user_setting WHERE user_id = %s", (uid,))
                settings = {}
                for r in cur.fetchall():
                    v = r["setting_value"]
                    if isinstance(v, str):
                        try:
                            v = json.loads(v)
                        except json.JSONDecodeError:
                            pass
                    settings[r["setting_key"]] = v
                result["settings"] = {"categories": cats, "accounts": accounts,
                                      "budgetTotal": settings.get("budget_total", 0),
                                      "categoryBudgets": settings.get("category_budgets", {})}
                ts = now_sql()
                cur.execute("UPDATE ops_sync_meta SET last_pull_at=%s, pull_count=pull_count+1 WHERE user_id=%s",
                            (ts, uid))
                self._audit(cur, uid, "pull", "merge", 0, 0, ip)
        result["pulledAt"] = sql_to_iso(ts)
        return result


def create_store(backend=None, config_path=None):
    """backend: sqlite | mysql | None(读 db_config.json 的 backend，缺省 sqlite)"""
    cfg = {}
    path = Path(config_path) if config_path else CONFIG_PATH
    if path.is_file():
        cfg = json.loads(path.read_text(encoding="utf-8"))
    backend = backend or cfg.get("backend") or "sqlite"
    if backend == "mysql":
        return MysqlStore(cfg)
    if backend == "sqlite":
        return SqliteStore()
    raise StoreError("未知数据库后端：%s" % backend)
