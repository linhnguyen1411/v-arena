"""HLCP/1 satellite helpers: outbound event delivery (HMAC) and summary verification."""

from __future__ import annotations

import hashlib
import hmac
import json
import re
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException

from . import cms_client, config
from .cms_client import CMSError

PROTOCOL = "hlcp/1"
ENVIRONMENTS = {
    "production": "production",
    "prod": "production",
    "staging": "staging",
    "development": "development",
    "dev": "development",
    "test": "test",
}
HMAC_WINDOW_SECONDS = 300
NONCE_TTL_SECONDS = 600
SEMVER_PATTERN = re.compile(r"^\d+\.\d+\.\d+$")

_NONCES: dict[str, float] = {}
_NONCE_LOCK = threading.Lock()


def _iso(value: datetime) -> str:
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def now_iso() -> str:
    return _iso(datetime.now(timezone.utc))


def semver(value: str | None) -> str:
    text = str(value or "").strip()
    return text if SEMVER_PATTERN.match(text) else "1.0.0"


def environment() -> str:
    raw = (config.APP_ENV or "production").strip().lower()
    return ENVIRONMENTS.get(raw, "development")


def _safe_path(value: str | None, default: str = "/api/cms/summary") -> str:
    text = str(value or "").strip()
    if not text:
        return default
    return text.split("?", 1)[0]


def build_signature(secret: str, timestamp: str, method: str, path: str, body: bytes) -> str:
    digest = hashlib.sha256(body or b"").hexdigest()
    message = f"{timestamp}.{method.upper()}.{path}.{digest}"
    signature = hmac.new(secret.encode("utf-8"), message.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"v1={signature}"


def signed_headers(
    method: str,
    path: str,
    body: bytes = b"",
    *,
    secret: str | None = None,
    service_key: str | None = None,
    timestamp: str | None = None,
    nonce: str | None = None,
) -> dict[str, str]:
    signing_secret = secret if secret is not None else config.HLCP_HMAC_SECRET
    timestamp_value = timestamp or now_iso()
    nonce_value = nonce or uuid.uuid4().hex
    signature = build_signature(
        signing_secret, timestamp_value, method, _safe_path(path), body or b""
    )
    return {
        "X-HLCP-Service-Key": service_key or config.SERVICE_KEY,
        "X-HLCP-Timestamp": timestamp_value,
        "X-HLCP-Nonce": nonce_value,
        "X-HLCP-Signature": signature,
    }


def event_delivery_configured() -> bool:
    return bool(cms_client.is_configured() and config.HLCP_HMAC_SECRET)


def build_event(
    event_name: str,
    metadata: dict | None = None,
    *,
    object_type: str | None = None,
    object_id: str | None = None,
    page_path: str | None = None,
    occurred_at: datetime | None = None,
    event_id: str | None = None,
) -> dict:
    payload: dict = {
        "protocol": PROTOCOL,
        "event_id": event_id or str(uuid.uuid4()),
        "service_key": config.SERVICE_KEY,
        "environment": environment(),
        "event_name": event_name,
        "event_source": "server",
        "occurred_at": _iso(occurred_at or datetime.now(timezone.utc)),
    }
    if page_path:
        payload["page"] = {"path": str(page_path)[:500] or "/"}
    if object_type or object_id:
        obj: dict = {}
        if object_type:
            obj["type"] = str(object_type)[:32]
        if object_id is not None:
            obj["id"] = str(object_id)[:128]
        if obj:
            payload["object"] = obj
    if metadata:
        payload["metadata"] = metadata
    return payload


def send_event(
    event_name: str,
    metadata: dict | None = None,
    *,
    object_type: str | None = None,
    object_id: str | None = None,
    page_path: str | None = None,
    occurred_at: datetime | None = None,
    event_id: str | None = None,
) -> str:
    """Send one server event to CMS canonical ingestion. Never raises."""
    if not event_delivery_configured():
        return "not_configured"
    payload = build_event(
        event_name,
        metadata,
        object_type=object_type,
        object_id=object_id,
        page_path=page_path,
        occurred_at=occurred_at,
        event_id=event_id,
    )
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    path = "/api/v1/analytics/events"
    headers = signed_headers("POST", path, body)
    headers["Content-Type"] = "application/json"
    try:
        cms_client.cms_request_json(
            "POST",
            path,
            body=payload,
            timeout=config.HLCP_REQUEST_TIMEOUT_SECONDS,
            headers={k: v for k, v in headers.items() if k != "Content-Type"},
        )
    except CMSError as exc:
        return f"failed:{exc.kind}"
    return "forwarded"


def _parse_timestamp(raw: str) -> datetime | None:
    text = str(raw or "").strip()
    if not text or not re.search(r"(?:Z|[+-]\d{2}:\d{2})$", text):
        return None
    normalized = text[:-1] + "+00:00" if text.endswith(("Z", "z")) else text
    try:
        parsed = datetime.fromisoformat(normalized)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        return None
    return parsed.astimezone(timezone.utc)


def _consume_nonce(nonce: str) -> bool:
    value = str(nonce or "").strip()
    if not value or len(value) < 8 or len(value) > 128:
        return False
    now = time.time()
    with _NONCE_LOCK:
        expired = [key for key, expires in _NONCES.items() if expires <= now]
        for key in expired:
            _NONCES.pop(key, None)
        if value in _NONCES:
            return False
        _NONCES[value] = now + NONCE_TTL_SECONDS
    return True


def require_summary_auth(request, *, path: str = "/api/cms/summary") -> None:
    secret = config.HLCP_SUMMARY_SECRET
    if not secret:
        raise HTTPException(status_code=503, detail="HLCP summary secret chưa được cấu hình trên máy chủ")
    service_key = str(request.headers.get("x-hlcp-service-key") or "").strip()
    timestamp = str(request.headers.get("x-hlcp-timestamp") or "").strip()
    nonce = str(request.headers.get("x-hlcp-nonce") or "").strip()
    signature = str(request.headers.get("x-hlcp-signature") or "").strip()
    if not (service_key and timestamp and nonce and signature):
        raise HTTPException(status_code=401, detail="Thiếu thông tin xác thực service-to-service")
    if service_key not in (config.HLCP_CALLER_SERVICE_KEY, config.SERVICE_KEY):
        raise HTTPException(status_code=401, detail="Service key không được phép đọc summary")
    parsed = _parse_timestamp(timestamp)
    now = datetime.now(timezone.utc)
    if parsed is None or abs((now - parsed).total_seconds()) > HMAC_WINDOW_SECONDS:
        raise HTTPException(status_code=401, detail="Timestamp xác thực không hợp lệ hoặc ngoài cửa sổ cho phép")
    expected = build_signature(secret, timestamp, request.method, path, b"")
    if not signature.startswith("v1=") or not hmac.compare_digest(expected, signature):
        raise HTTPException(status_code=401, detail="Chữ ký service-to-service không hợp lệ")
    if not _consume_nonce(nonce):
        raise HTTPException(status_code=401, detail="Nonce đã sử dụng hoặc không hợp lệ")


def manifest_public_url() -> str:
    base = (config.PUBLIC_URL or "").rstrip("/")
    if base.startswith("https://"):
        return base
    if base.startswith("http://"):
        return "https://" + base[len("http://") :]
    return "https://v-arena.houseandlife.vn"


def build_manifest() -> dict:
    base = manifest_public_url()
    payload: dict = {
        "protocol": PROTOCOL,
        "service_key": config.SERVICE_KEY,
        "display_name": (config.BRAND_NAME or "V-ARENA")[:120],
        "environment": environment() if environment() in ("production", "staging") else "development",
        "version": semver(config.SERVICE_VERSION),
        "public_url": base,
        "health_url": f"{base}/api/health",
        "summary_url": f"{base}/api/cms/summary",
        "capabilities": ["analytics", "summary", "affiliate_placements", "config"],
        "analytics_events": [
            "page_view",
            "cta_click",
            "tool_view",
            "tool_use",
            "signup",
            "club_create",
            "match_record",
            "tournament_create",
        ],
        "affiliate_placements": ["varena:trang-chinh", "varena:ket-qua-cong-cu"],
        "data_state": "partial",
        "updated_at": config.HLCP_MANIFEST_UPDATED_AT,
    }
    return payload
