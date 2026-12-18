"""Satellite CMS contract tests.

Uses stdlib unittest with a mock CMS HTTP server and real uvicorn subprocesses
pointing at temporary SQLite databases. Test secrets below are dummy values.
"""

from __future__ import annotations

import hashlib
import hmac
import http.client
import json
import os
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.parse
import uuid
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOKEN = "test-satellite-token"
CALLBACK_SECRET = "test-callback-secret"
SERVICE_KEY = "varena"


def free_port() -> int:
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    return port


def http_request(method, url, body=None, headers=None, timeout=6.0):
    parsed = urlsplit(url)
    conn = http.client.HTTPConnection(parsed.hostname, parsed.port or 80, timeout=timeout)
    path = parsed.path or "/"
    if parsed.query:
        path += "?" + parsed.query
    hdrs = dict(headers or {})
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        hdrs.setdefault("Content-Type", "application/json")
    try:
        conn.request(method, path, body=data, headers=hdrs)
        response = conn.getresponse()
        raw = response.read()
        response_headers = {k.lower(): v for k, v in response.getheaders()}
    finally:
        conn.close()
    try:
        parsed_body = json.loads(raw.decode("utf-8")) if raw else None
    except Exception:
        parsed_body = raw.decode("utf-8", errors="replace")
    return response.status, parsed_body, response_headers


def make_config(
    *,
    service_status="active",
    placements_enabled=True,
    placement_flags=None,
    content_plan="live",
):
    placement_flags = placement_flags or {}
    placements = {}
    for code in ("varena:home", "varena:tool-result"):
        enabled = placement_flags.get(code, placements_enabled)
        placements[code] = {"placementCode": code, "enabled": enabled}
    return {
        "serviceKey": SERVICE_KEY,
        "serviceStatus": service_status,
        "featureFlags": {"affiliatePlacements": placements_enabled},
        "contentPlanState": content_plan,
        "affiliatePlacements": placements,
        "updatedAt": "2026-12-16T00:00:00Z",
        "publicUrl": "https://v-arena.houseandlife.vn",
        "adminUrl": "https://v-arena.houseandlife.vn/super-admin",
    }


class MockState:
    def __init__(self):
        self.lock = threading.Lock()
        self.online = True
        self.config = make_config()
        self.placements = {}
        self.legacy = None
        self.events = []
        self.canonical_events = []
        self.requests = []


CANONICAL_CODES = {
    "varena:home": "varena:trang-chinh",
    "varena:tool-result": "varena:ket-qua-cong-cu",
}
CANONICAL_TO_INTERNAL = {canonical: internal for internal, canonical in CANONICAL_CODES.items()}


def canonical_config_payload(cfg):
    placements = cfg.get("affiliatePlacements", {}) if isinstance(cfg, dict) else {}
    placement_rows = []
    for internal, entry in placements.items():
        if not isinstance(entry, dict):
            continue
        placement_rows.append(
            {
                "placement_code": CANONICAL_CODES.get(internal, internal),
                "enabled": bool(entry.get("enabled")),
            }
        )
    return {
        "protocol": "hlcp/1",
        "service_key": SERVICE_KEY,
        "service_status": cfg.get("serviceStatus", "active"),
        "config_version": 1,
        "updated_at": cfg.get("updatedAt", "2026-12-16T00:00:00Z"),
        "feature_flags": {
            "affiliate_placements": bool(
                cfg.get("featureFlags", {}).get("affiliatePlacements", True)
            )
        },
        "public_url": cfg.get("publicUrl") or "https://v-arena.houseandlife.vn",
        "admin_url": cfg.get("adminUrl") or "https://v-arena.houseandlife.vn/super-admin",
        "brand": {"name": "V-ARENA", "owner": "House & Life"},
        "placements": placement_rows,
    }


def canonical_placement_payload(payload, code):
    items = []
    for raw in payload.get("items", []) if isinstance(payload, dict) else []:
        if not isinstance(raw, dict):
            continue
        item = {
            "product_id": raw.get("productId") or raw.get("product_id"),
            "name": raw.get("name"),
            "click_url": raw.get("clickUrl") or raw.get("click_url"),
            "in_stock": raw.get("inStock", raw.get("in_stock", True)),
        }
        shop_name = raw.get("shop_name") or raw.get("provider")
        if shop_name:
            item["shop_name"] = shop_name
        price = raw.get("price_vnd")
        if price is None:
            price = raw.get("price")
        if price is not None:
            item["price_vnd"] = price
        expires = raw.get("expires_at") or raw.get("expiresAt")
        if expires:
            item["expires_at"] = expires
        items.append(item)
    return {
        "protocol": "hlcp/1",
        "placement_code": code,
        "service_key": SERVICE_KEY,
        "cart_id": payload.get("cartId") or payload.get("cart_id") or "cart-varena-1",
        "data_state": "real" if items else "empty",
        "items": items,
        "disclosure": payload.get("disclosure") or "Affiliate disclosure",
        "updated_at": payload.get("updatedAt") or "2026-12-15T10:00:00Z",
    }


class MockHandler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        return

    def _send(self, code, payload):
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _record(self, body=None):
        state = self.server.state
        with state.lock:
            state.requests.append(
                {
                    "method": self.command,
                    "path": self.path,
                    "headers": {k.lower(): v for k, v in self.headers.items()},
                    "body": body,
                }
            )

    def do_GET(self):
        parsed = urlsplit(self.path)
        path = parsed.path
        self._record()
        state = self.server.state
        with state.lock:
            online = state.online
        if not online:
            return self._send(503, {"status": "error", "message": "offline"})
        if path == f"/api/public/satellites/{SERVICE_KEY}/config":
            with state.lock:
                cfg = state.config
            return self._send(200, {"status": "success", "data": cfg})
        if path == f"/api/v1/config/{SERVICE_KEY}":
            with state.lock:
                cfg = state.config
            return self._send(200, canonical_config_payload(cfg))
        if path.startswith("/api/v1/affiliate/placements/"):
            code = urllib.parse.unquote(path[len("/api/v1/affiliate/placements/") :])
            internal = CANONICAL_TO_INTERNAL.get(code, code)
            with state.lock:
                payload = state.placements.get(
                    internal, state.placements.get(code, "404")
                )
            if payload == "404":
                return self._send(
                    404,
                    {"error": {"code": "not_found", "message": "placement not found"}},
                )
            return self._send(200, canonical_placement_payload(payload, code))
        if path.startswith("/api/public/affiliate/placements/"):
            code = urllib.parse.unquote(path[len("/api/public/affiliate/placements/") :])
            with state.lock:
                payload = state.placements.get(code, "404")
            if payload == "404":
                return self._send(404, {"status": "error", "message": "not found"})
            return self._send(200, {"status": "success", "data": payload})
        if path == "/api/public/affiliate":
            with state.lock:
                legacy = state.legacy
            if legacy is None:
                return self._send(404, {"status": "error", "message": "not found"})
            return self._send(200, {"status": "success", "data": legacy})
        if path == "/a/click":
            return self._send(200, {"status": "success", "data": {"ok": True}})
        return self._send(404, {"status": "error", "message": "not found"})

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b""
        try:
            body = json.loads(raw.decode("utf-8")) if raw else None
        except Exception:
            body = raw.decode("utf-8", errors="replace")
        self._record(body)
        state = self.server.state
        with state.lock:
            online = state.online
        if not online:
            return self._send(503, {"status": "error", "message": "offline"})
        if urlsplit(self.path).path == "/api/public/events":
            with state.lock:
                state.events.append(body)
            return self._send(200, {"status": "success", "data": {"received": True}})
        if urlsplit(self.path).path == "/api/v1/analytics/events":
            with state.lock:
                state.canonical_events.append(
                    {
                        "body": body,
                        "headers": {k.lower(): v for k, v in self.headers.items()},
                    }
                )
            return self._send(202, {"status": "accepted"})
        return self._send(404, {"status": "error", "message": "not found"})


class AppServer:
    def __init__(self, env_overrides):
        self.tmpdir = tempfile.mkdtemp(prefix="varena-sat-test-")
        self.port = free_port()
        self.base = f"http://127.0.0.1:{self.port}"
        self.db_path = os.path.join(self.tmpdir, "varena-test.sqlite")
        self.log_path = os.path.join(self.tmpdir, "server.log")
        env = os.environ.copy()
        for key in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"):
            env.pop(key, None)
        env.update(
            {
                "NO_PROXY": "127.0.0.1,localhost",
                "no_proxy": "127.0.0.1,localhost",
                "VARENA_AUTO_SEED": "0",
                "VARENA_DB_PATH": self.db_path,
                "VARENA_FRONTEND_DIST": os.path.join(self.tmpdir, "missing-dist"),
                "CMS_CACHE_TTL_SECONDS": "0",
                "CMS_TIMEOUT_SECONDS": "0.8",
                "SUPER_ADMIN_USERNAME": "test-super",
                "SUPER_ADMIN_PASSWORD": "TestSuperPass2026x",
            }
        )
        env.update(env_overrides)
        self.env = env
        self.proc = None
        self.log_file = None

    def start(self):
        self.log_file = open(self.log_path, "wb")
        self.proc = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "uvicorn",
                "app.main:app",
                "--host",
                "127.0.0.1",
                "--port",
                str(self.port),
                "--log-level",
                "warning",
            ],
            cwd=BACKEND_DIR,
            env=self.env,
            stdout=self.log_file,
            stderr=subprocess.STDOUT,
        )
        deadline = time.time() + 25
        while time.time() < deadline:
            if self.proc.poll() is not None:
                raise RuntimeError(f"Server exited early:\n{self.logs()}")
            try:
                status, _, _ = http_request("GET", self.base + "/api/health", timeout=1.0)
                if status == 200:
                    return self
            except Exception:
                pass
            time.sleep(0.15)
        raise RuntimeError(f"Server start timeout:\n{self.logs()}")

    def logs(self):
        try:
            with open(self.log_path, "rb") as handle:
                return handle.read().decode("utf-8", errors="replace")
        except OSError:
            return ""

    def stop(self):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        if self.log_file:
            try:
                self.log_file.close()
            except OSError:
                pass
        shutil.rmtree(self.tmpdir, ignore_errors=True)


class SatelliteContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.state = MockState()
        cls.cms_server = ThreadingHTTPServer(("127.0.0.1", 0), MockHandler)
        cls.cms_server.state = cls.state
        cls.cms_base = f"http://127.0.0.1:{cls.cms_server.server_address[1]}"
        cls.cms_thread = threading.Thread(target=cls.cms_server.serve_forever, daemon=True)
        cls.cms_thread.start()

        common = {
            "CMS_BASE_URL": cls.cms_base,
            "CMS_SATELLITE_TOKEN": TOKEN,
            "CMS_CALLBACK_SECRET": CALLBACK_SECRET,
        }
        cls.staging = AppServer(
            {**common, "VARENA_ENV": "staging", "VARENA_PUBLIC_URL": "https://v-arena.houseandlife.vn"}
        ).start()
        cls.prod = AppServer(
            {**common, "VARENA_ENV": "production", "VARENA_PUBLIC_URL": "https://v-arena.houseandlife.vn"}
        ).start()

    @classmethod
    def tearDownClass(cls):
        cls.staging.stop()
        cls.prod.stop()
        cls.cms_server.shutdown()
        cls.cms_server.server_close()

    def setUp(self):
        with self.state.lock:
            self.state.online = True
            self.state.config = make_config()
            self.state.legacy = None
            self.state.events.clear()
            self.state.requests.clear()
            self.state.placements = {
                "varena:home": self.placement([self.item()]),
                "varena:tool-result": self.placement([self.item()]),
            }
        for server in (self.staging, self.prod):
            self.refresh_config(server)

    # ---- helpers ---------------------------------------------------------

    def item(self, product_id="p-mock-1", name="Mock Product A", **overrides):
        base = {
            "productId": product_id,
            "cartId": "cart-varena-1",
            "name": name,
            "provider": "Mock Partner",
            "status": "active",
            "inStock": True,
            "expiresAt": "2099-01-01T00:00:00Z",
            "price": 1250000,
            "currency": "VND",
            "updatedAt": "2026-12-15T09:00:00Z",
            "clickUrl": f"{self.cms_base}/a/click?slug={product_id}",
        }
        base.update(overrides)
        return base

    def placement(self, items, data_state="real", cart_id="cart-varena-1"):
        return {
            "placementCode": "varena:home",
            "dataState": data_state,
            "cartId": cart_id,
            "source": "Mock CMS Feed",
            "updatedAt": "2026-12-15T10:00:00Z",
            "disclosure": "Liên kết tiếp thị — V-ARENA có thể nhận hoa hồng khi bạn mua qua liên kết này.",
            "items": items,
        }

    def refresh_config(self, server):
        status, body, _ = http_request(
            "GET",
            server.base + "/api/v1/config?refresh=1",
            headers={"X-CMS-Token": CALLBACK_SECRET},
        )
        self.assertEqual(status, 200, body)
        return body

    def get_json(self, server, path, headers=None):
        status, body, _ = http_request("GET", server.base + path, headers=headers)
        return status, body

    def post_json(self, server, path, payload, headers=None):
        status, body, _ = http_request("POST", server.base + path, body=payload, headers=headers)
        return status, body

    # ---- tests -----------------------------------------------------------

    def test_01_manifest(self):
        status, body = self.get_json(self.staging, "/api/v1/manifest")
        self.assertEqual(status, 200)
        raw = json.dumps(body)
        self.assertEqual(body["serviceKey"], SERVICE_KEY)
        self.assertEqual(body["apiVersion"], "v1")
        self.assertIn("healthUrl", body)
        self.assertIn("adminUrl", body)
        self.assertIn("affiliatePlacementCodes", body)
        self.assertIn("varena:home", body["affiliatePlacementCodes"])
        self.assertIn("varena:tool-result", body["affiliatePlacementCodes"])
        event_names = {item["name"] for item in body["analyticsEvents"]}
        for shared in (
            "page_view",
            "cta_click",
            "tool_use",
            "game_start",
            "game_complete",
            "signup",
            "lead_submit",
            "affiliate_click",
        ):
            self.assertIn(shared, event_names)
        self.assertIn("match_created", event_names)
        self.assertNotIn(TOKEN, raw)
        self.assertNotIn(CALLBACK_SECRET, raw)

    def test_02_health_connected(self):
        status, body = self.get_json(self.staging, "/api/v1/health")
        self.assertEqual(status, 200)
        self.assertEqual(body["serviceKey"], SERVICE_KEY)
        self.assertEqual(body["status"], "ok")
        self.assertEqual(body["dependencies"]["database"]["status"], "ok")
        self.assertEqual(body["dependencies"]["cms"]["status"], "connected")
        self.assertTrue(body["checkedAt"])
        raw = json.dumps(body)
        self.assertNotIn(TOKEN, raw)
        self.assertNotIn(CALLBACK_SECRET, raw)

    def test_03_config_and_protected_callback(self):
        status, body = self.get_json(self.staging, "/api/v1/config")
        self.assertEqual(status, 200)
        self.assertEqual(body["connection"]["state"], "connected")
        self.assertEqual(body["serviceStatus"], "active")
        self.assertEqual(body["contentPlanState"], "live")
        self.assertTrue(body["affiliatePlacements"]["varena:home"]["enabled"])

        status, body = self.post_json(self.staging, "/api/v1/cms/config", {"serviceStatus": "paused"})
        self.assertEqual(status, 401)
        self.assertIn("error", body)

        status, body = self.post_json(
            self.staging,
            "/api/v1/cms/config",
            {"serviceStatus": "paused"},
            headers={"X-CMS-Token": "wrong-secret"},
        )
        self.assertEqual(status, 401)
        self.assertIn("error", body)

        status, body = self.post_json(
            self.staging,
            "/api/v1/cms/config",
            {"serviceKey": "other-service"},
            headers={"X-CMS-Token": CALLBACK_SECRET},
        )
        self.assertEqual(status, 400)
        self.assertIn("error", body)

        status, body = self.post_json(
            self.staging,
            "/api/v1/cms/config",
            {"serviceStatus": "paused"},
            headers={"X-CMS-Token": CALLBACK_SECRET},
        )
        self.assertEqual(status, 200)
        self.assertEqual(body["status"], "success")
        data = body["data"]
        self.assertEqual(data["serviceStatus"], "paused")
        self.assertFalse(data["affiliatePlacements"]["varena:home"]["enabled"])
        self.assertFalse(data["affiliatePlacements"]["varena:tool-result"]["enabled"])

    def test_04_placement_real_filtering(self):
        items = [
            self.item("p-ok", "Mock Product OK"),
            self.item("p-expired", "Mock Expired", expiresAt="2020-01-01T00:00:00Z"),
            self.item("p-oos", "Mock Out Of Stock", inStock=False),
            self.item("p-inactive", "Mock Inactive", status="inactive"),
            self.item("p-invalid", "", productId="p-invalid-name"),
            self.item("p-ext", "Mock External", clickUrl="https://evil.example/click"),
            self.item("p-baddate", "Mock Bad Date", expiresAt="not-a-date"),
        ]
        with self.state.lock:
            self.state.placements["varena:home"] = self.placement(items)
        status, raw_body, _ = http_request(
            "GET", self.staging.base + "/api/v1/affiliate/placements/varena:home?page=/"
        )
        self.assertEqual(status, 200)
        body = raw_body
        self.assertEqual(body["state"], "connected")
        self.assertEqual(body["dataState"], "real")
        self.assertEqual(len(body["items"]), 1)
        shown = body["items"][0]
        self.assertEqual(shown["productId"], "p-ok")
        self.assertTrue(shown["href"].startswith("/api/v1/affiliate/click?"))
        query = urllib.parse.parse_qs(urlsplit(shown["href"]).query)
        self.assertEqual(query["placement"], ["varena:home"])
        self.assertEqual(query["cart"], ["cart-varena-1"])
        self.assertEqual(query["product"], ["p-ok"])
        self.assertEqual(query["page"], ["/"])
        self.assertEqual(body["filtered"], {"expired": 1, "outOfStock": 1, "inactive": 1, "invalid": 3, "demo": 0})
        raw_text = json.dumps(body)
        self.assertNotIn(self.cms_base, raw_text)
        self.assertNotIn("evil.example", raw_text)
        self.assertEqual(body["source"]["name"], "Mock CMS Feed")
        self.assertIn("disclosure", body)

    def test_05_click_redirect(self):
        status, body = self.get_json(self.staging, "/api/v1/affiliate/placements/varena:home")
        self.assertEqual(status, 200)
        href = body["items"][0]["href"]
        status, redirect_body, headers = http_request("GET", self.staging.base + href)
        self.assertEqual(status, 302, redirect_body)
        location = headers.get("location", "")
        parsed = urlsplit(location)
        self.assertEqual(parsed.netloc, urlsplit(self.cms_base).netloc)
        self.assertEqual(parsed.path, "/a/click")
        query = urllib.parse.parse_qs(parsed.query)
        self.assertEqual(query["service_key"], [SERVICE_KEY])
        self.assertEqual(query["placement"], ["varena:home"])
        self.assertEqual(query["cart"], ["cart-varena-1"])
        self.assertEqual(query["product"], ["p-mock-1"])
        self.assertEqual(query["slug"], ["p-mock-1"])
        self.assertEqual(headers.get("cache-control"), "no-store")

        summary_headers = {"X-CMS-Token": CALLBACK_SECRET}
        status, summary = self.get_json(self.staging, "/api/v1/summary", headers=summary_headers)
        self.assertEqual(status, 200)
        self.assertGreaterEqual(summary["analytics"]["test"]["byEvent"].get("affiliate_click", 0), 1)

        status, body = self.get_json(
            self.staging,
            "/api/v1/affiliate/click?placement=varena:home&cart=cart-varena-1&product=missing",
        )
        self.assertEqual(status, 404)
        self.assertIn("error", body)
        status, body = self.get_json(
            self.staging,
            "/api/v1/affiliate/click?placement=unknown:slot&cart=cart-varena-1&product=p-mock-1",
        )
        self.assertEqual(status, 404)
        self.assertIn("error", body)

    def test_06_placement_empty(self):
        with self.state.lock:
            self.state.placements["varena:home"] = self.placement([])
        status, body = self.get_json(self.staging, "/api/v1/affiliate/placements/varena:home")
        self.assertEqual(status, 200)
        self.assertEqual(body["state"], "empty")
        self.assertEqual(body["dataState"], "empty")
        self.assertEqual(body["items"], [])

    def test_07_demo_staging_vs_production(self):
        demo_item = self.item("p-demo-1", "Mock Demo Product", demo=True)
        with self.state.lock:
            self.state.placements["varena:home"] = self.placement([demo_item], data_state="demo")
        self.refresh_config(self.prod)

        status, body = self.get_json(self.staging, "/api/v1/affiliate/placements/varena:home")
        self.assertEqual(status, 200)
        self.assertEqual(body["state"], "demo")
        self.assertEqual(body["dataState"], "demo")
        self.assertEqual(len(body["items"]), 1)
        self.assertIsNone(body["items"][0]["href"])
        self.assertTrue(body["items"][0]["demo"])
        status, click_body = self.get_json(
            self.staging,
            "/api/v1/affiliate/click?placement=varena:home&cart=cart-varena-1&product=p-demo-1",
        )
        self.assertEqual(status, 409)
        self.assertIn("error", click_body)

        status, body = self.get_json(self.prod, "/api/v1/affiliate/placements/varena:home")
        self.assertEqual(status, 200)
        self.assertEqual(body["state"], "empty")
        self.assertEqual(body["items"], [])
        self.assertEqual(body["filtered"]["demo"], 1)

        with self.state.lock:
            self.state.placements["varena:home"] = self.placement(
                [demo_item, self.item("p-real-1", "Mock Real Product")], data_state="real"
            )
        status, body = self.get_json(self.staging, "/api/v1/affiliate/placements/varena:home")
        self.assertEqual(body["state"], "connected")
        self.assertEqual([item["productId"] for item in body["items"]], ["p-real-1"])

    def test_08_placement_offline_fallback(self):
        with self.state.lock:
            self.state.online = False
        try:
            status, body = self.get_json(self.staging, "/api/v1/affiliate/placements/varena:home")
            self.assertEqual(status, 200)
            self.assertEqual(body["state"], "not_connected")
            self.assertEqual(body["items"], [])

            status, body = self.get_json(
                self.staging,
                "/api/v1/config?refresh=1",
                headers={"X-CMS-Token": CALLBACK_SECRET},
            )
            self.assertEqual(status, 200)
            self.assertEqual(body["connection"]["state"], "fallback_cached")
            self.assertTrue(body["connection"]["stale"])
            self.assertFalse(body["connection"]["cmsReachable"])
        finally:
            with self.state.lock:
                self.state.online = True
            self.refresh_config(self.staging)

    def test_09_legacy_affiliate_fallback(self):
        with self.state.lock:
            self.state.placements["varena:home"] = "404"
            self.state.legacy = [
                {
                    "product_id": "p-legacy-1",
                    "slug": "legacy-product",
                    "status": "active",
                    "in_stock": True,
                    "expires_at": "2099-01-01T00:00:00Z",
                    "name": "Mock Legacy Product",
                    "product": {"id": "p-legacy-1", "name": "Mock Legacy Product", "provider": "Legacy Partner"},
                }
            ]
        status, body = self.get_json(self.staging, "/api/v1/affiliate/placements/varena:home")
        self.assertEqual(status, 200)
        self.assertEqual(body["state"], "connected")
        self.assertEqual(len(body["items"]), 1)
        self.assertTrue(body["items"][0]["href"].startswith("/api/v1/affiliate/click?"))
        with self.state.lock:
            legacy_hits = [r for r in self.state.requests if r["path"].startswith("/api/public/affiliate?")]
        self.assertTrue(legacy_hits)
        self.assertEqual(legacy_hits[-1]["headers"]["authorization"], f"Bearer {TOKEN}")

    def test_10_placement_disabled_states(self):
        with self.state.lock:
            self.state.config = make_config(placement_flags={"varena:home": False})
        self.refresh_config(self.staging)
        status, body = self.get_json(self.staging, "/api/v1/affiliate/placements/varena:home")
        self.assertEqual(status, 200)
        self.assertEqual(body["state"], "disabled")
        self.assertEqual(body["items"], [])

        with self.state.lock:
            self.state.config = make_config(placements_enabled=False)
        self.refresh_config(self.staging)
        status, body = self.get_json(self.staging, "/api/v1/affiliate/placements/varena:tool-result")
        self.assertEqual(body["state"], "disabled")

        with self.state.lock:
            self.state.config = make_config(service_status="disabled")
        self.refresh_config(self.staging)
        status, body = self.get_json(self.staging, "/api/v1/affiliate/placements/varena:home")
        self.assertEqual(body["state"], "disabled")

        status, body = self.get_json(self.staging, "/api/v1/affiliate/placements/unknown:slot")
        self.assertEqual(status, 404)
        self.assertIn("error", body)

    def test_11_analytics_validation_idempotency_and_separation(self):
        status, body = self.post_json(
            self.staging,
            "/api/v1/analytics/events",
            {"eventName": "unknown_event", "eventId": "e-bad-1"},
        )
        self.assertEqual(status, 400)
        self.assertIn("error", body)

        status, body = self.post_json(
            self.staging,
            "/api/v1/analytics/events",
            {"eventName": "page_view", "eventId": "e-bad-2", "serviceKey": "other"},
        )
        self.assertEqual(status, 400)

        event = {
            "eventId": "smoke-analytics-1",
            "eventName": "page_view",
            "serviceKey": SERVICE_KEY,
            "page": "/",
            "screen": "home",
            "source": "web",
            "channel": "web",
            "deviceClass": "desktop",
            "timestamp": "2026-12-16T00:00:00Z",
            "metadata": {"test": True},
        }
        status, body = self.post_json(
            self.staging,
            "/api/v1/analytics/events",
            event,
            headers={"Idempotency-Key": "smoke-analytics-1"},
        )
        self.assertEqual(status, 202, body)
        self.assertEqual(body["status"], "accepted")
        self.assertTrue(body["is_test"])
        self.assertFalse(body["delivery"]["forwarded"])
        self.assertEqual(body["delivery"]["state"], "skipped_test")
        with self.state.lock:
            self.assertEqual(self.state.events, [])

        status, duplicate = self.post_json(
            self.staging,
            "/api/v1/analytics/events",
            event,
            headers={"Idempotency-Key": "smoke-analytics-1"},
        )
        self.assertEqual(status, 200)
        self.assertEqual(duplicate["status"], "duplicate")
        self.assertEqual(duplicate["event_id"], "smoke-analytics-1")

        real_event = {
            "eventId": str(uuid.uuid4()),
            "eventName": "cta_click",
            "serviceKey": SERVICE_KEY,
            "page": "/",
            "screen": "home",
            "source": "web",
            "channel": "web",
            "deviceClass": "desktop",
            "timestamp": "2026-12-16T00:00:00Z",
            "metadata": {"cta": "hero_create_club"},
        }
        status, body = self.post_json(self.prod, "/api/v1/analytics/events", real_event)
        self.assertEqual(status, 202, body)
        self.assertFalse(body["is_test"])
        self.assertTrue(body["delivery"]["forwarded"])
        self.assertEqual(body["delivery"]["state"], "forwarded")
        with self.state.lock:
            forwarded = list(self.state.events)
            event_posts = [r for r in self.state.requests if r["path"] == "/api/public/events"]
        self.assertEqual(len(forwarded), 1)
        self.assertEqual(forwarded[0]["event_type"], "cta_click")
        self.assertEqual(forwarded[0]["site_key"], SERVICE_KEY)
        self.assertEqual(forwarded[0]["page_path"], "/")
        self.assertEqual(forwarded[0]["metadata"]["service_key"], SERVICE_KEY)
        self.assertEqual(forwarded[0]["metadata"]["source"], "web")
        self.assertEqual(forwarded[0]["metadata"]["channel"], "web")
        self.assertEqual(event_posts[-1]["headers"]["authorization"], f"Bearer {TOKEN}")

    def test_12_summary_auth_and_buckets(self):
        status, body = self.get_json(self.prod, "/api/v1/summary")
        self.assertEqual(status, 401)
        self.assertIn("error", body)

        status, body = self.get_json(
            self.prod, "/api/v1/summary", headers={"X-CMS-Token": "wrong-secret"}
        )
        self.assertEqual(status, 401)

        status, body = self.get_json(
            self.prod,
            "/api/v1/summary",
            headers={"Authorization": f"Bearer {CALLBACK_SECRET}"},
        )
        self.assertEqual(status, 200, body)
        self.assertEqual(body["serviceKey"], SERVICE_KEY)
        self.assertIn("from", body["timeRange"])
        self.assertIn("to", body["timeRange"])
        self.assertEqual(body["timeRange"]["timezone"], "UTC")
        self.assertIn(body["dataState"], ("real", "demo", "empty"))

        status, body, _ = http_request(
            "GET",
            self.prod.base + "/api/v1/summary?from=2026-13-99&to=2026-12-16",
            headers={"X-CMS-Token": CALLBACK_SECRET},
        )
        self.assertEqual(status, 400)
        self.assertIn("error", body)

        # Seed one club per bucket: real (API), demo (seed marker), test (qa slug).
        def create_club(slug, name, username):
            return http_request(
                "POST",
                self.prod.base + "/api/clubs",
                body={
                    "name": name,
                    "slug": slug,
                    "adminUsername": username,
                    "adminPassword": "Passw0rd!x",
                    "viewPassword": "ViewPass!x",
                    "phone": "0900000000",
                    "location": "Test",
                },
            )[0]

        self.assertEqual(create_club("clb-real-a", "CLB Real A", "admin_real_a"), 201)
        self.assertEqual(create_club("demo-seed-a", "CLB Demo A", "admin_demo_a"), 201)
        self.assertEqual(create_club("qa-smoke-a", "CLB QA A", "admin_qa_a"), 201)

        conn = sqlite3.connect(self.prod.db_path, timeout=5)
        try:
            conn.execute("UPDATE clubs SET data_class = 'demo' WHERE slug = 'demo-seed-a'")
            conn.commit()
        finally:
            conn.close()

        http_request(
            "POST",
            self.prod.base + "/api/v1/analytics/events",
            body={
                "eventName": "page_view",
                "serviceKey": SERVICE_KEY,
                "page": "/",
                "source": "web",
                "channel": "web",
                "deviceClass": "desktop",
            },
        )
        http_request(
            "POST",
            self.prod.base + "/api/v1/analytics/events",
            body={
                "eventName": "page_view",
                "serviceKey": SERVICE_KEY,
                "page": "/",
                "source": "web",
                "channel": "web",
                "deviceClass": "desktop",
                "metadata": {"test": True},
            },
        )

        status, body, _ = http_request(
            "GET",
            self.prod.base + "/api/v1/summary",
            headers={"X-CMS-Token": CALLBACK_SECRET},
        )
        self.assertEqual(status, 200, body)
        raw = json.dumps(body)
        self.assertNotIn(CALLBACK_SECRET, raw)
        self.assertNotIn(TOKEN, raw)
        self.assertEqual(body["dataState"], "real")
        totals = body["serviceTotals"]
        self.assertEqual(totals["real"]["clubs"]["total"], 1)
        self.assertEqual(totals["demo"]["clubs"]["total"], 1)
        self.assertEqual(totals["test"]["clubs"]["total"], 1)
        self.assertTrue(body["totals"]["real"]["users"]["supported"])
        self.assertIsNone(body["totals"]["real"]["sessions"]["value"])
        self.assertGreaterEqual(body["analytics"]["real"]["total"], 1)
        self.assertGreaterEqual(body["analytics"]["test"]["total"], 1)
        self.assertTrue(body["analytics"]["test"]["excludedFromReal"])
        self.assertGreaterEqual(body["analytics"]["real"]["byEvent"].get("page_view", 0), 1)

    def test_13_unknown_route_predictable_error(self):
        status, body = self.get_json(self.staging, "/api/v1/does-not-exist")
        self.assertEqual(status, 404)
        self.assertIn("error", body)


class BareServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = AppServer(
            {
                "CMS_BASE_URL": "",
                "CMS_SATELLITE_TOKEN": "",
                "CMS_CALLBACK_SECRET": "",
                "VARENA_ENV": "production",
            }
        ).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()

    def test_not_connected_states(self):
        status, body = http_request("GET", self.server.base + "/api/v1/health")[:2]
        self.assertEqual(status, 200)
        self.assertEqual(body["status"], "ok")
        self.assertEqual(body["dependencies"]["cms"]["status"], "not_configured")
        self.assertFalse(body["dependencies"]["cms"]["configured"])

        status, body = http_request("GET", self.server.base + "/api/v1/config")[:2]
        self.assertEqual(status, 200)
        self.assertEqual(body["connection"]["state"], "not_connected")
        self.assertFalse(body["connection"]["cmsConfigured"])
        self.assertEqual(body["connection"]["source"], "local_defaults")

        status, body = http_request("GET", self.server.base + "/api/v1/affiliate/placements/varena:home")[:2]
        self.assertEqual(status, 200)
        self.assertEqual(body["state"], "not_connected")
        self.assertEqual(body["items"], [])
        self.assertEqual(body["source"], None)

        status, body = http_request("GET", self.server.base + "/api/v1/summary")[:2]
        self.assertEqual(status, 503)
        self.assertIn("error", body)

        status, body = http_request(
            "POST", self.server.base + "/api/v1/cms/config", body={"serviceStatus": "paused"}
        )[:2]
        self.assertEqual(status, 503)
        self.assertIn("error", body)

        status, body = http_request(
            "POST",
            self.server.base + "/api/v1/analytics/events",
            body={
                "eventName": "page_view",
                "serviceKey": SERVICE_KEY,
                "page": "/",
                "source": "web",
                "channel": "web",
            },
        )[:2]
        self.assertEqual(status, 202)
        self.assertFalse(body["is_test"])
        self.assertEqual(body["delivery"]["state"], "not_connected")

        status, body = http_request(
            "POST",
            self.server.base + "/api/v1/analytics/events",
            body={
                "eventName": "page_view",
                "serviceKey": SERVICE_KEY,
                "page": "/",
                "source": "smoke",
                "channel": "web",
            },
        )[:2]
        self.assertEqual(status, 202)
        self.assertTrue(body["is_test"])
        self.assertIn("source.smoke", body["test_reasons"])
        self.assertEqual(body["delivery"]["state"], "skipped_test")


class OfflineCmsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        dead_port = free_port()
        cls.server = AppServer(
            {
                "CMS_BASE_URL": f"http://127.0.0.1:{dead_port}",
                "CMS_SATELLITE_TOKEN": TOKEN,
                "CMS_CALLBACK_SECRET": CALLBACK_SECRET,
                "VARENA_ENV": "production",
            }
        ).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()

    def test_unreachable_cms_safe_fallback(self):
        status, body = http_request("GET", self.server.base + "/api/v1/health")[:2]
        self.assertEqual(status, 200)
        self.assertEqual(body["status"], "degraded")
        self.assertTrue(body["dependencies"]["cms"]["configured"])
        self.assertIn(body["dependencies"]["cms"]["status"], ("unreachable", "timeout", "error"))

        status, body = http_request("GET", self.server.base + "/api/v1/config")[:2]
        self.assertEqual(status, 200)
        self.assertEqual(body["connection"]["state"], "not_connected")
        self.assertTrue(body["connection"]["cmsConfigured"])
        self.assertFalse(body["connection"]["cmsReachable"])
        self.assertEqual(body["connection"]["source"], "local_defaults")

        status, body = http_request(
            "GET", self.server.base + "/api/v1/affiliate/placements/varena:home"
        )[:2]
        self.assertEqual(status, 200)
        self.assertEqual(body["state"], "not_connected")
        self.assertEqual(body["items"], [])

        status, body = http_request("GET", self.server.base + "/api/v1/summary")[:2]
        self.assertEqual(status, 401)
        status, body = http_request(
            "GET",
            self.server.base + "/api/v1/summary",
            headers={"X-CMS-Token": CALLBACK_SECRET},
        )[:2]
        self.assertEqual(status, 200)
        self.assertEqual(body["dataState"], "empty")
        self.assertEqual(body["serviceTotals"]["real"]["clubs"]["total"], 0)
        raw = json.dumps(body)
        self.assertNotIn(CALLBACK_SECRET, raw)
        self.assertNotIn(TOKEN, raw)

        status, body = http_request(
            "POST",
            self.server.base + "/api/v1/analytics/events",
            body={
                "eventName": "page_view",
                "serviceKey": SERVICE_KEY,
                "page": "/",
                "source": "web",
                "channel": "web",
            },
        )[:2]
        self.assertEqual(status, 202)
        self.assertEqual(body["delivery"]["state"], "failed")
        self.assertTrue(str(body["delivery"]["note"]).startswith("cms_"))


class CanonicalHlcpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.hmac_secret = "test-varena-hmac-secret"
        cls.summary_secret = "test-varena-summary-secret"
        cls.state = MockState()
        cls.cms_server = ThreadingHTTPServer(("127.0.0.1", 0), MockHandler)
        cls.cms_server.state = cls.state
        cls.cms_base = f"http://127.0.0.1:{cls.cms_server.server_address[1]}"
        cls.cms_thread = threading.Thread(
            target=cls.cms_server.serve_forever, daemon=True
        )
        cls.cms_thread.start()

        common = {
            "CMS_BASE_URL": cls.cms_base,
            "CMS_SATELLITE_TOKEN": TOKEN,
            "CMS_CALLBACK_SECRET": CALLBACK_SECRET,
            "HLCP_VARENA_HMAC_SECRET": cls.hmac_secret,
            "HLCP_SUMMARY_SECRET": cls.summary_secret,
            "HLCP_MANIFEST_UPDATED_AT": "2026-12-17T00:00:00+07:00",
            "VARENA_ENV": "production",
            "VARENA_PUBLIC_URL": "https://v-arena.houseandlife.vn",
        }
        cls.server = AppServer(common).start()
        dead_port = free_port()
        cls.offline = AppServer(
            {
                **common,
                "CMS_BASE_URL": f"http://127.0.0.1:{dead_port}",
            }
        ).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()
        cls.offline.stop()
        cls.cms_server.shutdown()
        cls.cms_server.server_close()

    def setUp(self):
        with self.state.lock:
            self.state.online = True
            self.state.config = make_config()
            self.state.legacy = None
            self.state.events.clear()
            self.state.canonical_events.clear()
            self.state.requests.clear()
            self.state.placements = {
                "varena:home": self.placement([self.item()]),
                "varena:tool-result": self.placement([self.item()]),
            }

    def item(self, product_id="p-canonical-1", name="Mock Product A", **overrides):
        base = {
            "productId": product_id,
            "cartId": "cart-varena-1",
            "name": name,
            "provider": "Mock Partner",
            "status": "active",
            "inStock": True,
            "expiresAt": "2099-01-01T00:00:00Z",
            "price": 1250000,
            "currency": "VND",
            "updatedAt": "2026-12-15T09:00:00Z",
            "clickUrl": f"{self.cms_base}/a/click?slug={product_id}",
        }
        base.update(overrides)
        return base

    def placement(self, items, data_state="real", cart_id="cart-varena-1"):
        return {
            "placementCode": "varena:home",
            "dataState": data_state,
            "cartId": cart_id,
            "source": "Mock CMS Feed",
            "updatedAt": "2026-12-15T10:00:00Z",
            "disclosure": "Affiliate disclosure",
            "items": items,
        }

    def signed_summary_headers(
        self,
        *,
        secret=None,
        service_key="houseandlife",
        timestamp=None,
        nonce=None,
        signature=None,
    ):
        ts = timestamp or hlcp_now_iso()
        nonce_value = nonce or uuid.uuid4().hex
        secret_value = self.summary_secret if secret is None else secret
        digest = hashlib.sha256(b"").hexdigest()
        message = f"{ts}.GET./api/cms/summary.{digest}"
        expected = "v1=" + hmac.new(
            secret_value.encode("utf-8"), message.encode("utf-8"), hashlib.sha256
        ).hexdigest()
        return {
            "X-HLCP-Service-Key": service_key,
            "X-HLCP-Timestamp": ts,
            "X-HLCP-Nonce": nonce_value,
            "X-HLCP-Signature": signature or expected,
        }

    def wait_for_canonical_events(self, count, timeout=4.0):
        deadline = time.time() + timeout
        while time.time() < deadline:
            with self.state.lock:
                if len(self.state.canonical_events) >= count:
                    return list(self.state.canonical_events)
            time.sleep(0.05)
        with self.state.lock:
            return list(self.state.canonical_events)

    def create_club(self, server, slug, username):
        payload = {
            "name": f"CLB {slug}",
            "slug": slug,
            "adminUsername": username,
            "adminPassword": "AdminPass!2026",
            "viewPassword": "ViewPass!2026",
            "phone": "0900000000",
            "location": "Test",
            "sport": "Cầu lông",
        }
        status, body, _ = http_request(
            "POST", server.base + "/api/clubs", body=payload
        )
        self.assertEqual(status, 201, body)
        return body

    def admin_headers(self, server, username):
        status, body, _ = http_request(
            "POST",
            server.base + "/api/clubs/login",
            body={"username": username, "password": "AdminPass!2026"},
        )
        self.assertEqual(status, 200, body)
        return {"X-Club-Token": body["adminToken"]}

    def test_01_manifest_hlcp(self):
        status, body, _ = http_request(
            "GET", self.server.base + "/.well-known/house-life-service.json"
        )
        self.assertEqual(status, 200)
        self.assertEqual(body["protocol"], "hlcp/1")
        self.assertEqual(body["service_key"], SERVICE_KEY)
        self.assertEqual(body["environment"], "production")
        self.assertEqual(body["version"], "1.0.0")
        self.assertEqual(body["public_url"], "https://v-arena.houseandlife.vn")
        self.assertEqual(
            body["health_url"], "https://v-arena.houseandlife.vn/api/health"
        )
        self.assertEqual(
            body["summary_url"], "https://v-arena.houseandlife.vn/api/cms/summary"
        )
        self.assertEqual(body["data_state"], "partial")
        self.assertEqual(body["updated_at"], "2026-12-17T00:00:00+07:00")
        self.assertLessEqual(
            set(body["capabilities"]),
            {"analytics", "summary", "affiliate_placements", "content", "config"},
        )
        for capability in ("analytics", "summary", "affiliate_placements", "config"):
            self.assertIn(capability, body["capabilities"])
        self.assertEqual(
            set(body["analytics_events"]),
            {
                "page_view",
                "cta_click",
                "tool_view",
                "tool_use",
                "signup",
                "club_create",
                "match_record",
                "tournament_create",
            },
        )
        self.assertEqual(
            set(body["affiliate_placements"]),
            {"varena:trang-chinh", "varena:ket-qua-cong-cu"},
        )
        raw = json.dumps(body)
        self.assertNotIn(self.hmac_secret, raw)
        self.assertNotIn(TOKEN, raw)
        self.assertNotIn(CALLBACK_SECRET, raw)
        self.assertEqual(
            set(body),
            {
                "protocol",
                "service_key",
                "display_name",
                "environment",
                "version",
                "public_url",
                "health_url",
                "summary_url",
                "capabilities",
                "analytics_events",
                "affiliate_placements",
                "data_state",
                "updated_at",
            },
        )

    def test_02_health_hlcp_online_and_offline(self):
        status, body, _ = http_request("GET", self.server.base + "/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(body["protocol"], "hlcp/1")
        self.assertEqual(body["service_key"], SERVICE_KEY)
        self.assertEqual(body["status"], "ok")
        self.assertEqual(body["version"], "1.0.0")
        self.assertTrue(body["checked_at"])
        self.assertEqual(body["dependencies"], {"database": "ok", "cms": "ok"})
        self.assertEqual(
            set(body),
            {
                "protocol",
                "service_key",
                "status",
                "version",
                "checked_at",
                "dependencies",
            },
        )
        self.assertEqual(
            set(body["dependencies"].values()),
            {"ok"},
        )
        raw = json.dumps(body)
        self.assertNotIn(self.hmac_secret, raw)
        self.assertNotIn(TOKEN, raw)

        status, body, _ = http_request("GET", self.offline.base + "/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(body["protocol"], "hlcp/1")
        self.assertEqual(body["status"], "degraded")
        self.assertEqual(body["dependencies"]["database"], "ok")
        self.assertEqual(body["dependencies"]["cms"], "degraded")

        status, body, _ = http_request(
            "GET", self.offline.base + "/.well-known/house-life-service.json"
        )
        self.assertEqual(status, 200)
        self.assertEqual(body["protocol"], "hlcp/1")

    def test_03_canonical_config_and_placement(self):
        with self.state.lock:
            self.state.requests.clear()
        status, body, _ = http_request(
            "GET", self.server.base + "/api/v1/config"
        )
        self.assertEqual(status, 200, body)
        self.assertEqual(body["connection"]["state"], "connected")
        self.assertEqual(body["serviceStatus"], "active")
        self.assertTrue(body["featureFlags"]["affiliatePlacements"])
        self.assertTrue(body["affiliatePlacements"]["varena:home"]["enabled"])
        self.assertEqual(
            body["affiliatePlacements"]["varena:home"]["canonicalCode"],
            "varena:trang-chinh",
        )
        with self.state.lock:
            config_requests = [
                r
                for r in self.state.requests
                if r["path"] == f"/api/v1/config/{SERVICE_KEY}"
            ]
        self.assertTrue(config_requests)
        headers = config_requests[-1]["headers"]
        self.assertEqual(headers.get("x-hlcp-service-key"), SERVICE_KEY)
        self.assertTrue(headers.get("x-hlcp-signature", "").startswith("v1="))
        self.assertTrue(headers.get("x-hlcp-timestamp"))
        self.assertTrue(headers.get("x-hlcp-nonce"))

        with self.state.lock:
            self.state.requests.clear()
        status, body, _ = http_request(
            "GET",
            self.server.base + "/api/v1/affiliate/placements/varena:trang-chinh?page=/",
        )
        self.assertEqual(status, 200, body)
        self.assertEqual(body["state"], "connected")
        self.assertEqual(body["dataState"], "real")
        self.assertEqual(body["placementCode"], "varena:trang-chinh")
        self.assertEqual(len(body["items"]), 1)
        item = body["items"][0]
        self.assertEqual(item["productId"], "p-canonical-1")
        self.assertEqual(item["provider"], "Mock Partner")
        self.assertEqual(item["price"], 1250000)
        self.assertEqual(item["currency"], "VND")
        query = urllib.parse.parse_qs(urlsplit(item["href"]).query)
        self.assertEqual(query["placement"], ["varena:trang-chinh"])
        with self.state.lock:
            placement_requests = [
                r
                for r in self.state.requests
                if urlsplit(r["path"]).path
                == "/api/v1/affiliate/placements/varena:trang-chinh"
            ]
            legacy_requests = [
                r
                for r in self.state.requests
                if r["path"].startswith("/api/public/affiliate")
            ]
        self.assertTrue(placement_requests)
        self.assertFalse(legacy_requests)
        headers = placement_requests[-1]["headers"]
        self.assertEqual(headers.get("x-hlcp-service-key"), SERVICE_KEY)
        self.assertTrue(headers.get("x-hlcp-signature", "").startswith("v1="))

        status, body_raw, headers = http_request(
            "GET", self.server.base + item["href"]
        )
        self.assertEqual(status, 302, body_raw)
        location = urlsplit(headers.get("location", ""))
        self.assertEqual(location.netloc, urlsplit(self.cms_base).netloc)
        redirect_query = urllib.parse.parse_qs(location.query)
        self.assertEqual(redirect_query["placement"], ["varena:trang-chinh"])
        self.assertEqual(redirect_query["service_key"], [SERVICE_KEY])

        status, alias_body, _ = http_request(
            "GET", self.server.base + "/api/v1/affiliate/placements/varena:home"
        )
        self.assertEqual(status, 200)
        self.assertEqual(alias_body["state"], "connected")
        self.assertEqual(alias_body["placementCode"], "varena:trang-chinh")

        with self.state.lock:
            self.state.config = make_config(
                placement_flags={"varena:home": False}
            )
        status, disabled_body, _ = http_request(
            "GET",
            self.server.base + "/api/v1/affiliate/placements/varena:trang-chinh",
        )
        self.assertEqual(status, 200)
        self.assertEqual(disabled_body["state"], "disabled")
        self.assertEqual(disabled_body["items"], [])

    def test_04_canonical_offline_and_disabled_safe(self):
        status, config_body, _ = http_request(
            "GET", self.offline.base + "/api/v1/config"
        )
        self.assertEqual(status, 200)
        self.assertEqual(config_body["connection"]["state"], "not_connected")
        status, placement_body, _ = http_request(
            "GET",
            self.offline.base
            + "/api/v1/affiliate/placements/varena:trang-chinh",
        )
        self.assertEqual(status, 200)
        self.assertEqual(placement_body["state"], "not_connected")
        self.assertEqual(placement_body["items"], [])
        status, summary_body, _ = http_request(
            "GET",
            self.offline.base
            + "/api/cms/summary?from=2026-12-01&to=2026-12-17",
            headers=self.signed_summary_headers(),
        )
        self.assertEqual(status, 200, summary_body)
        self.assertEqual(summary_body["protocol"], "hlcp/1")

        with self.state.lock:
            self.state.config = make_config(placements_enabled=False)
        status, body, _ = http_request(
            "GET",
            self.server.base + "/api/v1/affiliate/placements/varena:trang-chinh",
        )
        self.assertEqual(status, 200)
        self.assertEqual(body["state"], "disabled")
        self.assertEqual(body["items"], [])

    def test_05_summary_auth_and_validation(self):
        path = "/api/cms/summary?from=2026-12-01&to=2026-12-17"
        status, body, _ = http_request("GET", self.server.base + "/api/cms/summary")
        self.assertEqual(status, 401)
        self.assertIn("error", body)
        status, body, _ = http_request(
            "GET", self.server.base + path, headers=self.signed_summary_headers(secret="wrong")
        )
        self.assertEqual(status, 401)
        status, body, _ = http_request(
            "GET",
            self.server.base + path,
            headers=self.signed_summary_headers(service_key="bds"),
        )
        self.assertEqual(status, 401)
        stale = (datetime.now(timezone.utc) - timedelta(minutes=10)).isoformat().replace(
            "+00:00", "Z"
        )
        status, body, _ = http_request(
            "GET",
            self.server.base + path,
            headers=self.signed_summary_headers(timestamp=stale),
        )
        self.assertEqual(status, 401)

        nonce = uuid.uuid4().hex
        headers = self.signed_summary_headers(nonce=nonce)
        status, body, _ = http_request(
            "GET", self.server.base + path, headers=headers
        )
        self.assertEqual(status, 200, body)
        status, replay, _ = http_request(
            "GET", self.server.base + path, headers=headers
        )
        self.assertEqual(status, 401)
        self.assertIn("error", replay)

        for invalid_path in (
            "/api/cms/summary",
            "/api/cms/summary?from=2026-12-01",
            "/api/cms/summary?from=bad&to=2026-12-17",
            "/api/cms/summary?from=2026-12-17&to=2026-12-01",
            "/api/cms/summary?from=2025-01-01&to=2026-12-17",
        ):
            status, body, _ = http_request(
                "GET",
                self.server.base + invalid_path,
                headers=self.signed_summary_headers(),
            )
            self.assertEqual(status, 400, (invalid_path, body))
            self.assertIn("error", body)

        status, body, _ = http_request(
            "GET", self.server.base + path, headers=self.signed_summary_headers()
        )
        self.assertEqual(status, 200)
        self.assertEqual(body["protocol"], "hlcp/1")
        self.assertEqual(body["service_key"], SERVICE_KEY)
        self.assertEqual(body["period_from"], "2026-12-01")
        self.assertEqual(body["period_to"], "2026-12-17")
        self.assertEqual(body["timezone"], "Asia/Ho_Chi_Minh")
        self.assertEqual(body["data_state"], "real")
        self.assertTrue(body["updated_at"])
        metrics = body["metrics"]
        for key in (
            "visits",
            "page_views",
            "signups",
            "active_users",
            "conversions",
            "affiliate_clicks",
        ):
            self.assertIn(key, metrics)
        self.assertIsNone(metrics["visits"])
        self.assertIsNone(metrics["page_views"])
        self.assertIsNone(metrics["active_users"])
        self.assertEqual(
            set(body),
            {
                "protocol",
                "service_key",
                "period_from",
                "period_to",
                "timezone",
                "data_state",
                "updated_at",
                "metrics",
            },
        )

    def test_06_server_events_and_summary_counts(self):
        real_club = self.create_club(self.server, "clb-real-hlcp", "admin_real_hlcp")
        club_id = real_club["club"]["id"]
        headers = self.admin_headers(self.server, "admin_real_hlcp")
        events = self.wait_for_canonical_events(2)
        self.assertEqual(len(events), 2)
        names = [e["body"]["event_name"] for e in events]
        self.assertEqual(names, ["signup", "club_create"])

        self.create_club(self.server, "qa-smoke-hlcp", "admin_qa_hlcp")
        time.sleep(0.3)
        with self.state.lock:
            after_qa = list(self.state.canonical_events)
        self.assertEqual(len(after_qa), 2)

        status, match_body, _ = http_request(
            "POST",
            self.server.base + f"/api/clubs/{club_id}/matches",
            body={
                "matchType": "doubles",
                "team1Name": "Đội 1",
                "team2Name": "Đội 2",
                "detailScore": "21-15",
                "winnerTeam": 1,
                "lossFeePerPlayer": 20000,
            },
            headers=headers,
        )
        self.assertEqual(status, 201, match_body)
        status, tournament_body, _ = http_request(
            "POST",
            self.server.base + f"/api/clubs/{club_id}/tournaments",
            body={
                "name": "Giải HLCP",
                "format": "group_stage_knockout",
                "matchType": "doubles",
                "startDate": "2026-01-01",
                "endDate": "2026-01-02",
                "groupCount": 1,
            },
            headers=headers,
        )
        self.assertEqual(status, 201, tournament_body)

        events = self.wait_for_canonical_events(4)
        self.assertEqual(len(events), 4)
        by_name = {e["body"]["event_name"]: e for e in events[2:]}
        self.assertEqual(set(by_name), {"match_record", "tournament_create"})
        self._assert_event_envelope(events[0], "signup", "user")
        self._assert_event_envelope(events[1], "club_create", "club")
        self._assert_event_envelope(by_name["match_record"], "match_record", "match")
        self._assert_event_envelope(
            by_name["tournament_create"], "tournament_create", "tournament"
        )
        self.assertEqual(events[0]["body"]["metadata"]["signup_channel"], "web_form")
        self.assertEqual(events[1]["body"]["metadata"]["sport"], "Cầu lông")
        self.assertEqual(by_name["match_record"]["body"]["metadata"]["club_id"], str(club_id))
        self.assertEqual(
            by_name["match_record"]["body"]["metadata"]["result_side"], "home_win"
        )
        self.assertEqual(
            by_name["match_record"]["body"]["metadata"]["format"], "doubles"
        )
        self.assertEqual(
            by_name["tournament_create"]["body"]["metadata"]["format"],
            "group_stage_knockout",
        )
        event_ids = [e["body"]["event_id"] for e in events]
        self.assertEqual(len(set(event_ids)), len(event_ids))
        for entry in events:
            self.assertEqual(entry["body"]["protocol"], "hlcp/1")
            self.assertNotIn(self.hmac_secret, json.dumps(entry))

        today = datetime.now(timezone.utc).date().isoformat()
        status, summary, _ = http_request(
            "GET",
            self.server.base
            + f"/api/cms/summary?from={today}&to={today}",
            headers=self.signed_summary_headers(),
        )
        self.assertEqual(status, 200, summary)
        metrics = summary["metrics"]
        self.assertEqual(metrics["signups"], 1)
        self.assertEqual(metrics["clubs_created"], 1)
        self.assertEqual(metrics["conversions"], 1)
        self.assertEqual(metrics["matches_recorded"], 1)
        self.assertEqual(metrics["tournaments_created"], 1)
        self.assertIsInstance(metrics["affiliate_clicks"], int)
        self.assertEqual(summary["data_state"], "partial")

    def _assert_event_envelope(self, entry, event_name, object_type):
        body = entry["body"]
        headers = entry["headers"]
        self.assertEqual(body["protocol"], "hlcp/1")
        self.assertEqual(body["service_key"], SERVICE_KEY)
        self.assertEqual(body["environment"], "production")
        self.assertEqual(body["event_name"], event_name)
        self.assertEqual(body["event_source"], "server")
        self.assertEqual(body["object"]["type"], object_type)
        self.assertIsInstance(body["event_id"], str)
        parsed_id = uuid.UUID(body["event_id"])
        self.assertEqual(parsed_id.version, 4)
        self.assertTrue(body["occurred_at"].endswith(("Z", "+00:00")))
        self.assertEqual(headers.get("x-hlcp-service-key"), SERVICE_KEY)
        timestamp = headers.get("x-hlcp-timestamp")
        nonce = headers.get("x-hlcp-nonce")
        signature = headers.get("x-hlcp-signature")
        self.assertTrue(timestamp)
        self.assertTrue(nonce)
        self.assertTrue(signature and signature.startswith("v1="))
        raw_body = json.dumps(body, ensure_ascii=False).encode("utf-8")
        digest = hashlib.sha256(raw_body).hexdigest()
        message = f"{timestamp}.POST./api/v1/analytics/events.{digest}"
        expected = "v1=" + hmac.new(
            self.hmac_secret.encode("utf-8"),
            message.encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()
        self.assertEqual(signature, expected)


def hlcp_now_iso():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


if __name__ == "__main__":
    unittest.main(verbosity=2)
