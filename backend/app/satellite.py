from __future__ import annotations

import copy
import json
import threading
import time
from datetime import date, datetime, timedelta, timezone
from urllib.parse import parse_qsl, quote, urlencode, urlsplit, urlunsplit

from fastapi import HTTPException
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from . import cms_client, config, hlcp
from .analytics_adapter import SERVICE_EVENTS, SHARED_EVENTS, analytics_totals
from .cms_client import CMSError
from .models import (
    Club,
    Match,
    Member,
    ServiceRuntimeConfig,
    SatelliteEvent,
    Tournament,
    Transaction,
    utcnow,
)

PLACEMENTS: dict[str, dict[str, str]] = {
    "varena:home": {
        "intent": "home",
        "label": "Trang chủ V-ARENA",
        "description": "Homepage placement below product features, outside the primary conversion flow.",
    },
    "varena:tool-result": {
        "intent": "tool-result",
        "label": "Kết quả công cụ CLB",
        "description": "Below club tool results (leaderboard, tournaments, fund report, quick match).",
    },
}
PLACEMENT_CODES = tuple(PLACEMENTS.keys())
CANONICAL_PLACEMENT_CODES = {
    "varena:home": "varena:trang-chinh",
    "varena:tool-result": "varena:ket-qua-cong-cu",
}
CANONICAL_TO_INTERNAL_PLACEMENT = {
    canonical: internal for internal, canonical in CANONICAL_PLACEMENT_CODES.items()
}


def resolve_placement_code(code: str | None) -> str | None:
    """Return the internal placement key for either the canonical or legacy alias code."""
    value = str(code or "").strip()
    if value in PLACEMENTS:
        return value
    return CANONICAL_TO_INTERNAL_PLACEMENT.get(value)

_satellite_lock = threading.Lock()
_config_cache: dict = {
    "result": None,
    "fetched_at": 0.0,
    "fetched_at_iso": None,
    "last_failure_at": 0.0,
    "failure_kind": None,
}
_placement_cache: dict[str, dict] = {}
_health_cache: dict = {"cms": None, "at": 0.0}


def _iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _now_iso() -> str:
    return _iso(datetime.now(timezone.utc)) or ""


def _clean(value: object, limit: int) -> str | None:
    if value is None:
        return None
    text_value = str(value).strip()
    if not text_value:
        return None
    return text_value[:limit]


def _parse_iso(value: object) -> datetime | None:
    if value is None:
        return None
    raw = str(value).strip()
    if not raw:
        return None
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(raw)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _safe_public_url(value: object) -> str:
    if not isinstance(value, str):
        return ""
    candidate = value.strip()
    if not candidate or len(candidate) > 512:
        return ""
    parsed = urlsplit(candidate)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return ""
    return candidate.rstrip("/")


# ---------------------------------------------------------------------------
# Manifest
# ---------------------------------------------------------------------------


def build_manifest() -> dict:
    base = config.PUBLIC_URL or ""
    prefix = f"{base}/api/v1" if base else "/api/v1"
    analytics_events = [
        {"name": name, "scope": "shared", "description": description}
        for name, description in SHARED_EVENTS.items()
    ]
    analytics_events += [
        {"name": name, "scope": "service", "description": description}
        for name, description in SERVICE_EVENTS.items()
    ]
    placements = [
        {
            "placementCode": code,
            "intent": meta["intent"],
            "label": meta["label"],
            "description": meta["description"],
        }
        for code, meta in PLACEMENTS.items()
    ]
    return {
        "serviceKey": config.SERVICE_KEY,
        "displayName": config.BRAND_NAME,
        "description": "Multi-sport club management: quick match entry, fund ledger, leaderboard and tournaments.",
        "apiVersion": "v1",
        "contractVersion": config.CMS_CONTRACT_VERSION,
        "version": config.SERVICE_VERSION,
        "publicUrl": config.PUBLIC_URL or None,
        "adminUrl": config.ADMIN_URL or None,
        "healthUrl": f"{prefix}/health",
        "manifestUrl": f"{prefix}/manifest",
        "endpoints": {
            "manifest": "/api/v1/manifest",
            "health": "/api/v1/health",
            "config": "/api/v1/config",
            "summary": "/api/v1/summary",
            "analyticsEvents": "/api/v1/analytics/events",
            "affiliatePlacement": "/api/v1/affiliate/placements/{placementCode}",
            "affiliateClick": "/api/v1/affiliate/click",
            "cmsConfigCallback": "/api/v1/cms/config",
        },
        "capabilities": [
            "club_management",
            "member_management",
            "match_tracking",
            "fund_report",
            "tournament_management",
            "analytics_events",
            "affiliate_placements",
        ],
        "contentTypes": [
            "club",
            "member",
            "match",
            "tournament",
            "fund_transaction",
        ],
        "analytics": {
            "endpoint": "/api/v1/analytics/events",
            "method": "POST",
            "idempotencyHeader": "Idempotency-Key",
            "contractFields": [
                "event_id",
                "event_name",
                "service_key",
                "page",
                "screen",
                "source",
                "channel",
                "utm_source",
                "utm_medium",
                "utm_campaign",
                "utm_content",
                "utm_term",
                "device_class",
                "timestamp",
                "session_id",
                "visitor_id",
                "metadata",
            ],
            "sharedEvents": list(SHARED_EVENTS.keys()),
            "serviceEvents": list(SERVICE_EVENTS.keys()),
            "testSeparation": (
                "Smoke, seed, staging-host, localhost-origin and internal test events are "
                "marked is_test and excluded from real metrics; the satellite summarizes "
                "them separately and does not forward them to CMS real event metrics."
            ),
        },
        "analyticsEvents": analytics_events,
        "affiliatePlacementCodes": list(PLACEMENT_CODES),
        "affiliatePlacements": placements,
        "dataStates": {
            "connected": "CMS reachable and active real, unexpired, in-stock deals are shown.",
            "demo": "CMS returned demo-flagged data; labelled demo, not clickable, never shown in production.",
            "empty": "CMS reachable with no active eligible deals; safe empty state.",
            "not_connected": "CMS not configured or unreachable; slot hidden with safe empty state.",
            "disabled": "Placement disabled by CMS config.",
        },
        "cms": {
            "configured": cms_client.is_configured(),
            "contractVersion": config.CMS_CONTRACT_VERSION,
        },
    }


# ---------------------------------------------------------------------------
# Health
# ---------------------------------------------------------------------------


def _cms_dependency_health() -> dict:
    if not cms_client.is_configured():
        return {"status": "not_configured", "configured": False}
    with _satellite_lock:
        cached = _health_cache.get("cms")
        cached_at = _health_cache.get("at", 0.0)
    if cached is not None and time.time() - cached_at < 15.0:
        return dict(cached)
    started = time.monotonic()
    path = f"/api/v1/config/{config.SERVICE_KEY}"
    legacy_path = f"/api/public/satellites/{config.SERVICE_KEY}/config"
    timeout = min(config.CMS_TIMEOUT_SECONDS, 1.5)
    try:
        if config.HLCP_HMAC_SECRET:
            try:
                cms_client.cms_request_json(
                    "GET",
                    path,
                    timeout=timeout,
                    headers=hlcp.signed_headers("GET", path),
                )
            except CMSError as exc:
                if not (exc.kind == "http" and exc.status in (404, 405)):
                    raise
                cms_client.cms_request_json("GET", legacy_path, timeout=timeout)
        else:
            cms_client.cms_request_json("GET", legacy_path, timeout=timeout)
        status = "connected"
    except CMSError as exc:
        if exc.kind == "http":
            status = "not_connected" if exc.status in (404, 405) else "error"
        elif exc.kind == "invalid_response":
            status = "error"
        else:
            status = "unreachable"
    result = {
        "status": status,
        "configured": True,
        "latencyMs": int((time.monotonic() - started) * 1000),
    }
    with _satellite_lock:
        _health_cache["cms"] = result
        _health_cache["at"] = time.time()
    return dict(result)


def build_health(db: Session) -> tuple[dict, int]:
    try:
        db.execute(text("SELECT 1"))
        db_status = "ok"
    except Exception:
        db_status = "error"

    cms_dep = _cms_dependency_health()
    if db_status != "ok":
        overall = "error"
    elif cms_dep.get("configured") and cms_dep.get("status") != "connected":
        overall = "degraded"
    else:
        overall = "ok"

    payload = {
        "serviceKey": config.SERVICE_KEY,
        "status": overall,
        "version": config.SERVICE_VERSION,
        "checkedAt": _now_iso(),
        "dependencies": {
            "database": {"status": db_status},
            "cms": cms_dep,
        },
    }
    return payload, (200 if db_status == "ok" else 503)


def build_hlcp_health(db: Session) -> tuple[dict, int]:
    try:
        db.execute(text("SELECT 1"))
        db_status = "ok"
    except Exception:
        db_status = "down"

    cms_dep = _cms_dependency_health()
    cms_raw = cms_dep.get("status")
    if cms_raw == "connected":
        cms_status = "ok"
    elif cms_raw in ("not_configured", "not_connected"):
        cms_status = "not_connected"
    elif not cms_dep.get("configured"):
        cms_status = "not_connected"
    else:
        cms_status = "degraded"

    if db_status != "ok":
        overall = "down"
    elif cms_status == "degraded":
        overall = "degraded"
    else:
        overall = "ok"

    payload = {
        "protocol": hlcp.PROTOCOL,
        "service_key": config.SERVICE_KEY,
        "status": overall,
        "version": hlcp.semver(config.SERVICE_VERSION),
        "checked_at": hlcp.now_iso(),
        "dependencies": {
            "database": db_status,
            "cms": cms_status,
        },
    }
    return payload, (200 if db_status == "ok" else 503)


# ---------------------------------------------------------------------------
# Runtime config (CMS-controlled, cached with safe fallback)
# ---------------------------------------------------------------------------


def _local_default_config() -> dict:
    return {
        "serviceKey": config.SERVICE_KEY,
        "brand": {
            "name": config.BRAND_NAME,
            "owner": config.BRAND_OWNER,
            "hotline": config.HOTLINE,
        },
        "publicUrl": config.PUBLIC_URL,
        "adminUrl": config.ADMIN_URL,
        "serviceStatus": "active",
        "featureFlags": {"affiliatePlacements": False},
        "contentPlanState": "not_connected",
        "affiliatePlacements": {
            code: {
                "placementCode": code,
                "enabled": False,
                "label": meta["label"],
                "intent": meta["intent"],
            }
            for code, meta in PLACEMENTS.items()
        },
        "updatedAt": None,
    }


def _normalize_cms_config(raw: dict) -> dict:
    base = _local_default_config()
    flags_in = raw.get("featureFlags")
    if flags_in is None:
        flags_in = raw.get("feature_flags")
    flags = {"affiliatePlacements": True}
    if isinstance(flags_in, dict):
        for key, value in flags_in.items():
            if not isinstance(key, str) or not isinstance(value, bool) or len(key) > 64:
                continue
            mapped = "affiliatePlacements" if key in ("affiliate_placements", "affiliatePlacements") else key
            flags[mapped] = value

    placements_in = raw.get("affiliatePlacements")
    if placements_in is None:
        placements_in = raw.get("affiliate_placements")
    if placements_in is None:
        placements_in = raw.get("placements")
    placements: dict[str, dict] = {}
    for code, meta in PLACEMENTS.items():
        enabled = bool(flags.get("affiliatePlacements", True))
        canonical_code = CANONICAL_PLACEMENT_CODES[code]
        entry = None
        if isinstance(placements_in, dict):
            entry = placements_in.get(code) or placements_in.get(canonical_code)
        elif isinstance(placements_in, list):
            entry = next(
                (
                    item
                    for item in placements_in
                    if isinstance(item, dict)
                    and (
                        item.get("placementCode") == code
                        or item.get("code") == code
                        or item.get("placement_code") == code
                        or item.get("placementCode") == canonical_code
                        or item.get("code") == canonical_code
                        or item.get("placement_code") == canonical_code
                    )
                ),
                None,
            )
        if isinstance(entry, dict):
            if "enabled" in entry:
                enabled = bool(entry.get("enabled"))
            elif "isEnabled" in entry:
                enabled = bool(entry.get("isEnabled"))
        placements[code] = {
            "placementCode": code,
            "canonicalCode": canonical_code,
            "enabled": enabled,
            "label": meta["label"],
            "intent": meta["intent"],
        }

    service_status = str(
        raw.get("serviceStatus") or raw.get("service_status") or "active"
    ).strip().lower()
    if service_status not in ("active", "paused", "disabled"):
        service_status = "active"
    if service_status != "active":
        for entry in placements.values():
            entry["enabled"] = False

    brand_in = raw.get("brand") if isinstance(raw.get("brand"), dict) else {}
    brand = {
        "name": _clean(brand_in.get("name"), 120) or base["brand"]["name"],
        "owner": _clean(brand_in.get("owner"), 120) or base["brand"]["owner"],
        "hotline": _clean(brand_in.get("hotline"), 60) or base["brand"]["hotline"],
    }
    return {
        "serviceKey": config.SERVICE_KEY,
        "brand": brand,
        "publicUrl": _safe_public_url(raw.get("publicUrl") or raw.get("public_url"))
        or base["publicUrl"],
        "adminUrl": _safe_public_url(raw.get("adminUrl") or raw.get("admin_url"))
        or base["adminUrl"],
        "serviceStatus": service_status,
        "featureFlags": flags,
        "contentPlanState": _clean(
            raw.get("contentPlanState") or raw.get("content_plan_state"), 64
        )
        or "unknown",
        "affiliatePlacements": placements,
        "updatedAt": _clean(raw.get("updatedAt") or raw.get("updated_at"), 40),
    }


def _merge_config(base: dict, patch: dict) -> dict:
    result = copy.deepcopy(base)
    for key, value in patch.items():
        if key in ("service_key", "serviceKey"):
            continue
        if isinstance(value, dict) and isinstance(result.get(key), dict):
            merged = dict(result[key])
            merged.update(value)
            result[key] = merged
        else:
            result[key] = value
    return result


def _config_response(
    cfg: dict,
    *,
    state: str,
    cms_configured: bool,
    cms_reachable: bool,
    source: str,
    fetched_at: str | None,
    cached: bool,
    stale: bool,
    note: str | None,
) -> dict:
    return {
        **cfg,
        "connection": {
            "state": state,
            "cmsConfigured": cms_configured,
            "cmsReachable": cms_reachable,
            "source": source,
            "fetchedAt": fetched_at,
            "cached": cached,
            "stale": stale,
            "note": note,
        },
    }


def _save_persisted_config(db: Session, cfg: dict, fetched_at_iso: str) -> None:
    try:
        row = db.get(ServiceRuntimeConfig, "cms_config")
        value = json.dumps({"config": cfg, "fetchedAt": fetched_at_iso}, ensure_ascii=False)
        if row is None:
            db.add(
                ServiceRuntimeConfig(
                    key="cms_config",
                    value_json=value,
                    updated_at=utcnow(),
                )
            )
        else:
            row.value_json = value
            row.updated_at = utcnow()
        db.commit()
    except Exception:
        db.rollback()


def _read_persisted_config(db: Session) -> tuple[dict, str | None] | None:
    try:
        row = db.get(ServiceRuntimeConfig, "cms_config")
        if row is None:
            return None
        payload = json.loads(row.value_json)
    except Exception:
        return None
    if not isinstance(payload, dict) or not isinstance(payload.get("config"), dict):
        return None
    fetched_at = payload.get("fetchedAt")
    return payload["config"], fetched_at if isinstance(fetched_at, str) else None


def _fallback_config(db: Session, memory_cfg: dict | None, reason: str) -> dict:
    if memory_cfg is not None:
        with _satellite_lock:
            fetched_at = _config_cache.get("fetched_at_iso")
        return _config_response(
            memory_cfg,
            state="fallback_cached",
            cms_configured=True,
            cms_reachable=False,
            source="cache",
            fetched_at=fetched_at,
            cached=True,
            stale=True,
            note=reason,
        )
    persisted = _read_persisted_config(db)
    if persisted is not None:
        cfg, fetched_at = persisted
        return _config_response(
            cfg,
            state="fallback_cached",
            cms_configured=True,
            cms_reachable=False,
            source="db_cache",
            fetched_at=fetched_at,
            cached=True,
            stale=True,
            note=reason,
        )
    return _config_response(
        _local_default_config(),
        state="not_connected",
        cms_configured=True,
        cms_reachable=False,
        source="local_defaults",
        fetched_at=None,
        cached=False,
        stale=False,
        note=reason,
    )


def _fetch_cms_config_payload() -> object:
    if config.HLCP_HMAC_SECRET:
        path = f"/api/v1/config/{config.SERVICE_KEY}"
        try:
            _, payload = cms_client.cms_request_json(
                "GET",
                path,
                headers=hlcp.signed_headers("GET", path),
            )
            return payload
        except CMSError as exc:
            if not (exc.kind == "http" and exc.status in (404, 405)):
                raise
    _, legacy_payload = cms_client.cms_request_json(
        "GET", f"/api/public/satellites/{config.SERVICE_KEY}/config"
    )
    return cms_client.unwrap(legacy_payload)


def get_public_config(db: Session, *, force_refresh: bool = False) -> dict:
    if not cms_client.is_configured():
        return _config_response(
            _local_default_config(),
            state="not_connected",
            cms_configured=False,
            cms_reachable=False,
            source="local_defaults",
            fetched_at=None,
            cached=False,
            stale=False,
            note="cms_not_configured",
        )

    now = time.time()
    with _satellite_lock:
        cached_cfg = _config_cache.get("result")
        fetched_at = _config_cache.get("fetched_at", 0.0)
        fetched_at_iso = _config_cache.get("fetched_at_iso")
        last_failure_at = _config_cache.get("last_failure_at", 0.0)

    if (
        cached_cfg is not None
        and not force_refresh
        and now - fetched_at < config.CMS_CACHE_TTL_SECONDS
    ):
        return _config_response(
            cached_cfg,
            state="connected",
            cms_configured=True,
            cms_reachable=True,
            source="cms_cache",
            fetched_at=fetched_at_iso,
            cached=True,
            stale=False,
            note=None,
        )

    if not force_refresh and last_failure_at and now - last_failure_at < 5.0:
        return _fallback_config(db, cached_cfg, "cms_recent_failure")

    try:
        raw = _fetch_cms_config_payload()
        if not isinstance(raw, dict):
            raise CMSError("invalid_response", "CMS config payload is not an object")
        cfg = _normalize_cms_config(raw)
        fetched_iso = _now_iso()
        with _satellite_lock:
            _config_cache.update(
                {
                    "result": cfg,
                    "fetched_at": time.time(),
                    "fetched_at_iso": fetched_iso,
                    "last_failure_at": 0.0,
                    "failure_kind": None,
                }
            )
        _save_persisted_config(db, cfg, fetched_iso)
        return _config_response(
            cfg,
            state="connected",
            cms_configured=True,
            cms_reachable=True,
            source="cms",
            fetched_at=fetched_iso,
            cached=False,
            stale=False,
            note=None,
        )
    except CMSError as exc:
        reason = f"cms_{exc.kind}" if exc.kind != "http" else f"cms_http_{exc.status}"
        with _satellite_lock:
            _config_cache["last_failure_at"] = time.time()
            _config_cache["failure_kind"] = reason
        return _fallback_config(db, cached_cfg, reason)


def apply_cms_config(db: Session, raw: object) -> dict:
    if not isinstance(raw, dict):
        raise HTTPException(status_code=400, detail="Dữ liệu cấu hình CMS không hợp lệ")
    if raw.get("status") == "success" and isinstance(raw.get("data"), dict):
        raw = raw["data"]
    if isinstance(raw.get("config"), dict):
        raw = raw["config"]
    service_key = raw.get("serviceKey") or raw.get("service_key")
    if service_key is not None and str(service_key).strip() != config.SERVICE_KEY:
        raise HTTPException(
            status_code=400,
            detail=f"serviceKey không khớp với dịch vụ {config.SERVICE_KEY}",
        )
    with _satellite_lock:
        current = copy.deepcopy(_config_cache.get("result")) or _local_default_config()
        if not _config_cache.get("result"):
            persisted = _read_persisted_config(db)
            if persisted is not None:
                current = persisted[0]
    merged = _merge_config(current, raw)
    cfg = _normalize_cms_config(merged)
    fetched_iso = _now_iso()
    with _satellite_lock:
        _config_cache.update(
            {
                "result": cfg,
                "fetched_at": time.time(),
                "fetched_at_iso": fetched_iso,
                "last_failure_at": 0.0,
                "failure_kind": None,
            }
        )
    _save_persisted_config(db, cfg, fetched_iso)
    return _config_response(
        cfg,
        state="connected",
        cms_configured=cms_client.is_configured(),
        cms_reachable=True,
        source="cms_callback",
        fetched_at=fetched_iso,
        cached=False,
        stale=False,
        note=None,
    )


# ---------------------------------------------------------------------------
# Affiliate placements
# ---------------------------------------------------------------------------


def _empty_public(code: str, state: str, data_state: str, *, cached: bool) -> dict:
    return {
        "serviceKey": config.SERVICE_KEY,
        "placementCode": code,
        "state": state,
        "dataState": data_state,
        "items": [],
        "source": None,
        "filtered": {"expired": 0, "outOfStock": 0, "inactive": 0, "invalid": 0, "demo": 0},
        "fetchedAt": _now_iso(),
        "cached": cached,
    }


def _resolve_click_base(raw: dict, product: dict) -> str:
    for key in ("clickUrl", "click_url", "clickEndpoint", "click_endpoint"):
        value = raw.get(key)
        if isinstance(value, str) and value.strip():
            resolved = cms_client.resolve_cms_url(value.strip())
            if resolved:
                return resolved
        value = product.get(key)
        if isinstance(value, str) and value.strip():
            resolved = cms_client.resolve_cms_url(value.strip())
            if resolved:
                return resolved
    slug = raw.get("slug")
    if slug:
        return cms_client.cms_url(f"/a/{quote(str(slug).strip().lower(), safe='')}")
    return ""


def _build_placement_result(
    code: str,
    page: str,
    raw_items: list,
    *,
    cart_id: str,
    demo_placement: bool,
    source_name: str | None,
    updated_at: str | None,
    disclosure: str | None,
) -> tuple[dict, dict]:
    now = datetime.now(timezone.utc)
    filtered = {"expired": 0, "outOfStock": 0, "inactive": 0, "invalid": 0, "demo": 0}
    items: list[dict] = []
    click_targets: dict[str, dict] = {}
    hide_demo = config.APP_ENV in ("production", "prod")

    for raw in raw_items:
        if not isinstance(raw, dict):
            filtered["invalid"] += 1
            continue
        product = raw.get("product") if isinstance(raw.get("product"), dict) else {}
        name = _clean(raw.get("name") or product.get("name"), 200)
        product_id = _clean(
            raw.get("productId")
            or raw.get("product_id")
            or product.get("id")
            or raw.get("id"),
            128,
        )
        if not name or not product_id:
            filtered["invalid"] += 1
            continue
        status = str(raw.get("status") or "active").strip().lower()
        if status not in ("active", "available", "in_stock", "instock"):
            filtered["inactive"] += 1
            continue
        in_stock = raw.get("inStock", raw.get("in_stock"))
        stock_status = str(raw.get("stockStatus") or raw.get("stock_status") or "").strip().lower()
        if in_stock is False or stock_status in (
            "out_of_stock",
            "outofstock",
            "sold_out",
            "unavailable",
        ):
            filtered["outOfStock"] += 1
            continue
        expires_raw = (
            raw.get("expiresAt")
            or raw.get("expires_at")
            or raw.get("validUntil")
            or raw.get("valid_until")
        )
        expires_dt = _parse_iso(expires_raw) if expires_raw else None
        if expires_raw and expires_dt is None:
            filtered["invalid"] += 1
            continue
        if expires_dt is not None and expires_dt <= now:
            filtered["expired"] += 1
            continue

        item_demo = demo_placement or bool(
            raw.get("demo") or raw.get("isDemo") or raw.get("is_demo")
        )
        if item_demo and hide_demo:
            filtered["demo"] += 1
            continue

        click_base = _resolve_click_base(raw, product)
        if not item_demo and not click_base:
            filtered["invalid"] += 1
            continue

        item_cart = _clean(raw.get("cartId") or raw.get("cart_id") or cart_id or code, 128) or code
        provider = _clean(
            raw.get("provider")
            or product.get("provider")
            or raw.get("sourceName")
            or raw.get("shop_name")
            or raw.get("shopName"),
            120,
        )
        price_label = _clean(raw.get("priceLabel") or raw.get("price_label"), 80)
        price_raw = raw.get("price")
        if price_raw is None:
            price_raw = raw.get("price_vnd")
        if isinstance(price_raw, (int, float)) and not isinstance(price_raw, bool):
            price_val: int | float | str | None = price_raw
        elif isinstance(price_raw, str) and price_raw.strip():
            price_val = price_raw.strip()[:40]
        else:
            price_val = None
        currency = _clean(raw.get("currency"), 8) or ("VND" if raw.get("price_vnd") is not None else None)
        item_updated = _clean(raw.get("updatedAt") or raw.get("updated_at"), 40) or updated_at
        item_disclosure = _clean(raw.get("disclosure"), 300) or disclosure

        href = None
        if not item_demo and click_base:
            params = {"placement": code, "cart": item_cart, "product": product_id}
            if page:
                params["page"] = page[:512]
            href = f"/api/v1/affiliate/click?{urlencode(params)}"
            click_targets[f"{item_cart}::{product_id}"] = {
                "url": click_base,
                "expires_at": _iso(expires_dt) if expires_dt else None,
                "demo": False,
            }
        items.append(
            {
                "id": product_id,
                "cartId": item_cart,
                "productId": product_id,
                "name": name,
                "provider": provider,
                "href": href,
                "price": price_val,
                "priceLabel": price_label,
                "currency": currency,
                "expiresAt": _iso(expires_dt) if expires_dt else None,
                "updatedAt": item_updated,
                "disclosure": item_disclosure,
                "demo": item_demo,
            }
        )

    real_items = [item for item in items if not item["demo"]]
    demo_items = [item for item in items if item["demo"]]
    if real_items:
        shown_items = real_items
        state = "connected"
        data_state = "real"
        click_targets = {
            key: value for key, value in click_targets.items()
            if all(f"{item['cartId']}::{item['productId']}" != key for item in demo_items)
        }
    elif demo_items:
        shown_items = demo_items
        state = "demo"
        data_state = "demo"
        click_targets = {}
    else:
        shown_items = []
        state = "empty"
        data_state = "empty"
        click_targets = {}

    fetched_iso = _iso(now) or _now_iso()
    source = {
        "name": source_name or "CMS",
        "updatedAt": updated_at,
        "fetchedAt": fetched_iso,
    }
    result = {
        "serviceKey": config.SERVICE_KEY,
        "placementCode": code,
        "state": state,
        "dataState": data_state,
        "items": shown_items,
        "source": source if (shown_items or source_name) else None,
        "filtered": filtered,
        "fetchedAt": fetched_iso,
        "cached": False,
    }
    if disclosure:
        result["disclosure"] = disclosure
    return result, click_targets


def _normalize_cms_placement(data: dict, code: str, page: str) -> tuple[dict, dict]:
    cart_obj = data.get("cart") if isinstance(data.get("cart"), dict) else {}
    raw_items = data.get("items")
    if raw_items is None and cart_obj:
        raw_items = cart_obj.get("items")
    if not isinstance(raw_items, list):
        raw_items = []
    data_state = str(data.get("dataState") or data.get("data_state") or "real").strip().lower()
    demo_placement = data_state in ("demo", "demo_data", "sample")
    cart_id = str(
        data.get("cartId") or data.get("cart_id") or cart_obj.get("id") or code
    ).strip()
    source_raw = data.get("source")
    source_name = (
        _clean(source_raw, 120)
        if isinstance(source_raw, str)
        else _clean(data.get("sourceName") or data.get("provider") or "CMS", 120)
    )
    updated_at = _clean(
        data.get("updatedAt") or data.get("updated_at") or cart_obj.get("updatedAt"),
        40,
    )
    disclosure = _clean(data.get("disclosure"), 300)
    return _build_placement_result(
        code,
        page,
        raw_items,
        cart_id=cart_id,
        demo_placement=demo_placement,
        source_name=source_name,
        updated_at=updated_at,
        disclosure=disclosure,
    )


def _normalize_legacy_links(links: list, code: str, page: str) -> tuple[dict, dict]:
    raw_items: list[dict] = []
    for link in links:
        if not isinstance(link, dict):
            continue
        product = link.get("product") if isinstance(link.get("product"), dict) else {}
        raw_items.append(
            {
                "productId": link.get("product_id") or product.get("id") or link.get("id"),
                "name": product.get("name") or link.get("name"),
                "provider": product.get("provider"),
                "status": link.get("status"),
                "slug": link.get("slug"),
                "clickUrl": link.get("click_url"),
                "expiresAt": link.get("expires_at"),
                "inStock": link.get("in_stock"),
                "updatedAt": link.get("updated_at") or link.get("created_at"),
            }
        )
    return _build_placement_result(
        code,
        page,
        raw_items,
        cart_id=code,
        demo_placement=False,
        source_name="CMS",
        updated_at=None,
        disclosure=None,
    )


def _fetch_cms_placement(code: str, page: str) -> tuple[dict, dict]:
    canonical_code = CANONICAL_PLACEMENT_CODES.get(code, code)
    if config.HLCP_HMAC_SECRET:
        path = f"/api/v1/affiliate/placements/{quote(canonical_code, safe=':')}"
        query = f"?page={quote(page, safe='')}" if page else ""
        try:
            _, payload = cms_client.cms_request_json(
                "GET",
                path + query,
                headers=hlcp.signed_headers("GET", path),
            )
            data = cms_client.unwrap(payload)
            if isinstance(data, dict):
                return _normalize_cms_placement(data, canonical_code, page)
            raise CMSError("invalid_response", "Unexpected placement payload")
        except CMSError as exc:
            if not (exc.kind == "http" and exc.status in (404, 405)):
                raise
    params = urlencode({"service_key": config.SERVICE_KEY, "page": page or ""})
    path = f"/api/public/affiliate/placements/{quote(code, safe=':')}?{params}"
    try:
        _, payload = cms_client.cms_request_json("GET", path)
        data = cms_client.unwrap(payload)
        if isinstance(data, dict):
            return _normalize_cms_placement(data, code, page)
        if isinstance(data, list):
            return _normalize_legacy_links(data, code, page)
        raise CMSError("invalid_response", "Unexpected placement payload")
    except CMSError as exc:
        if exc.kind == "http" and exc.status in (404, 405):
            _, legacy_payload = cms_client.cms_request_json(
                "GET",
                f"/api/public/affiliate?context_key={quote(code, safe='')}",
            )
            legacy_data = cms_client.unwrap(legacy_payload)
            if isinstance(legacy_data, list):
                return _normalize_legacy_links(legacy_data, code, page)
        raise


def _serve_cached(entry: dict, *, cached: bool) -> dict:
    result = copy.deepcopy(entry["result"])
    now = datetime.now(timezone.utc)
    kept: list[dict] = []
    removed_expired = 0
    for item in result.get("items", []):
        exp = _parse_iso(item.get("expiresAt"))
        if exp is not None and exp <= now:
            removed_expired += 1
            continue
        kept.append(item)
    result["items"] = kept
    if removed_expired:
        filtered = result.setdefault(
            "filtered",
            {"expired": 0, "outOfStock": 0, "inactive": 0, "invalid": 0, "demo": 0},
        )
        filtered["expired"] = int(filtered.get("expired", 0)) + removed_expired
        if result.get("state") == "connected" and not kept:
            result["state"] = "empty"
            result["dataState"] = "empty"
    result["cached"] = cached
    return result


def get_placement(
    db: Session,
    code: str,
    page: str = "",
    *,
    force_refresh: bool = False,
) -> dict:
    requested_code = str(code or "").strip()
    internal_code = resolve_placement_code(requested_code)
    if internal_code is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy vị trí hiển thị")
    cfg_response = get_public_config(db)
    connection_state = cfg_response["connection"]["state"]
    if connection_state == "not_connected":
        return _empty_public(requested_code, "not_connected", "not_connected", cached=False)
    placement_cfg = cfg_response.get("affiliatePlacements", {}).get(internal_code, {})
    if (
        cfg_response.get("serviceStatus") != "active"
        or not placement_cfg.get("enabled")
        or not cfg_response.get("featureFlags", {}).get("affiliatePlacements", True)
    ):
        return _empty_public(requested_code, "disabled", "disabled", cached=False)

    now_epoch = time.time()
    with _satellite_lock:
        entry = _placement_cache.get(internal_code)
    if (
        entry is not None
        and not force_refresh
        and now_epoch - entry["fetched_at"] < config.CMS_CACHE_TTL_SECONDS
    ):
        return _serve_cached(entry, cached=True)

    try:
        public_result, click_targets = _fetch_cms_placement(internal_code, page)
    except CMSError:
        return _empty_public(requested_code, "not_connected", "not_connected", cached=False)

    entry = {
        "result": public_result,
        "click_targets": click_targets,
        "fetched_at": time.time(),
    }
    with _satellite_lock:
        _placement_cache[internal_code] = entry
    return _serve_cached(entry, cached=False)


def lookup_click_target(
    db: Session,
    *,
    placement: str,
    cart: str,
    product: str,
    page: str,
) -> tuple[dict | None, str | None]:
    internal_code = resolve_placement_code(placement)
    if internal_code is None:
        return None, "unknown_placement"
    key = f"{cart}::{product}"

    def _lookup() -> tuple[dict | None, dict | None]:
        with _satellite_lock:
            entry = _placement_cache.get(internal_code)
        if not entry:
            return None, None
        target = entry.get("click_targets", {}).get(key)
        return target, entry

    target, entry = _lookup()
    if target is None:
        get_placement(db, internal_code, page=page, force_refresh=True)
        target, entry = _lookup()
    if target is None:
        if entry is not None and entry.get("result", {}).get("state") == "demo":
            return None, "demo"
        return None, "not_found"
    if target.get("demo"):
        return None, "demo"
    expires_at = _parse_iso(target.get("expires_at"))
    if expires_at is not None and expires_at <= datetime.now(timezone.utc):
        return None, "expired"
    if not cms_client.is_cms_host_url(target.get("url") or ""):
        return None, "invalid_target"
    return target, None


def build_cms_click_redirect(
    target_url: str,
    *,
    placement: str,
    cart: str,
    product: str,
    page: str,
) -> str:
    parts = urlsplit(target_url)
    query = dict(parse_qsl(parts.query, keep_blank_values=True))
    redirect_placement = (
        CANONICAL_PLACEMENT_CODES.get(placement, placement)
        if config.HLCP_HMAC_SECRET
        else placement
    )
    query.update(
        {
            "service_key": config.SERVICE_KEY,
            "placement": redirect_placement,
            "cart": cart,
            "product": product,
        }
    )
    if page:
        query["page"] = page
    encoded = urlencode({key: value for key, value in query.items() if value not in (None, "")})
    return urlunsplit((parts.scheme, parts.netloc, parts.path, encoded, ""))


# ---------------------------------------------------------------------------
# Read-only CMS summary
# ---------------------------------------------------------------------------


def _classify_club(club: Club) -> str:
    data_class = (club.data_class or "real").strip().lower()
    slug = (club.slug or "").strip().lower()
    if data_class in ("smoke", "staging", "internal_test", "test"):
        return "test"
    if data_class == "demo":
        return "demo"
    if slug.startswith(("qa-", "qa_", "test-", "test_", "smoke-", "smoke_", "e2e-")):
        return "test"
    return "real"


def classify_club(club: Club) -> str:
    return _classify_club(club)


def _empty_bucket() -> dict:
    return {
        "clubs": {"total": 0, "inRange": 0},
        "members": {"total": 0, "inRange": 0},
        "matches": {"total": 0, "inRange": 0},
        "tournaments": {"total": 0, "inRange": 0},
        "transactions": {"total": 0, "inRange": 0},
    }


def _standard_totals(bucket: dict) -> dict:
    return {
        "users": {
            "value": bucket["clubs"]["total"],
            "inRange": bucket["clubs"]["inRange"],
            "supported": True,
            "note": "Club admin accounts (one admin account per club)",
        },
        "sessions": {
            "value": None,
            "inRange": None,
            "supported": False,
            "note": "V-ARENA does not track login sessions",
        },
        "content": {
            "value": bucket["tournaments"]["total"],
            "inRange": bucket["tournaments"]["inRange"],
            "supported": True,
            "note": "Tournaments",
        },
        "orders": {
            "value": None,
            "inRange": None,
            "supported": False,
            "note": "No order flow in V-ARENA",
        },
        "plays": {
            "value": bucket["matches"]["total"],
            "inRange": bucket["matches"]["inRange"],
            "supported": True,
            "note": "Recorded matches",
        },
        "leads": {
            "value": None,
            "inRange": None,
            "supported": False,
            "note": "No lead capture form in V-ARENA",
        },
    }


def _parse_date_param(value: str | None, *, default: date) -> date:
    if not value:
        return default
    try:
        return datetime.strptime(value.strip(), "%Y-%m-%d").date()
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail="Định dạng ngày không hợp lệ, cần YYYY-MM-DD",
        ) from exc


def _grouped_counts(db: Session, model, column, *, start=None, end=None, date_column=None):
    query = select(model.club_id, func.count(model.id)).group_by(model.club_id)
    if start is not None and end is not None:
        target = date_column if date_column is not None else column
        query = query.where(target >= start, target < end)
    return {int(club_id): int(count) for club_id, count in db.execute(query).all()}


def build_summary(
    db: Session,
    *,
    from_param: str | None,
    to_param: str | None,
) -> dict:
    today = datetime.now(timezone.utc).date()
    to_date = _parse_date_param(to_param, default=today)
    from_date = _parse_date_param(from_param, default=to_date - timedelta(days=29))
    if from_date > to_date:
        raise HTTPException(status_code=400, detail="Ngày bắt đầu phải trước hoặc bằng ngày kết thúc")

    start_dt = datetime(from_date.year, from_date.month, from_date.day, tzinfo=timezone.utc)
    end_dt = datetime(to_date.year, to_date.month, to_date.day, tzinfo=timezone.utc) + timedelta(days=1)
    from_str = from_date.isoformat()
    to_str = to_date.isoformat()

    buckets = {"real": _empty_bucket(), "demo": _empty_bucket(), "test": _empty_bucket()}
    clubs = db.scalars(select(Club)).all()
    for club in clubs:
        bucket = buckets[_classify_club(club)]
        bucket["clubs"]["total"] += 1
        created = club.created_at
        if created is not None:
            if created.tzinfo is None:
                created = created.replace(tzinfo=timezone.utc)
            if start_dt <= created < end_dt:
                bucket["clubs"]["inRange"] += 1

    def _merge_counts(bucket_name_key: str, counts_total: dict[int, int], counts_range: dict[int, int]):
        for club in clubs:
            bucket = buckets[_classify_club(club)]
            bucket[bucket_name_key]["total"] += counts_total.get(club.id, 0)
            bucket[bucket_name_key]["inRange"] += counts_range.get(club.id, 0)

    _merge_counts(
        "members",
        _grouped_counts(db, Member, Member.created_at),
        _grouped_counts(db, Member, Member.created_at, start=start_dt, end=end_dt, date_column=Member.created_at),
    )
    _merge_counts(
        "matches",
        _grouped_counts(db, Match, Match.played_at),
        _grouped_counts(db, Match, Match.played_at, start=start_dt, end=end_dt, date_column=Match.played_at),
    )
    _merge_counts(
        "tournaments",
        _grouped_counts(db, Tournament, Tournament.created_at),
        _grouped_counts(db, Tournament, Tournament.created_at, start=start_dt, end=end_dt, date_column=Tournament.created_at),
    )
    _merge_counts(
        "transactions",
        _grouped_counts(db, Transaction, Transaction.date),
        _grouped_counts(db, Transaction, Transaction.date, start=from_str, end=to_str, date_column=Transaction.date),
    )

    analytics = analytics_totals(db, start_dt, end_dt)
    real_total = sum(
        buckets["real"][key]["total"]
        for key in ("clubs", "members", "matches", "tournaments", "transactions")
    )
    demo_total = sum(
        buckets["demo"][key]["total"]
        for key in ("clubs", "members", "matches", "tournaments", "transactions")
    )
    if real_total > 0 or analytics["real"]["total"] > 0:
        data_state = "real"
    elif demo_total > 0 or analytics["test"]["total"] > 0:
        data_state = "demo"
    else:
        data_state = "empty"
    if demo_total > 0 and real_total == 0:
        data_state = "demo"

    return {
        "serviceKey": config.SERVICE_KEY,
        "generatedAt": _now_iso(),
        "timeRange": {
            "from": from_str,
            "to": to_str,
            "timezone": "UTC",
        },
        "dataState": data_state,
        "serviceTotals": buckets,
        "totals": {
            "real": _standard_totals(buckets["real"]),
            "demo": _standard_totals(buckets["demo"]),
            "test": _standard_totals(buckets["test"]),
        },
        "analytics": analytics,
        "notes": [
            "Real totals exclude demo seed data and test/smoke/staging records by default.",
            "Seeded clubs are marked data_class=demo; records from slugs starting with qa-/test-/smoke-/e2e- are counted as test.",
            "Test analytics events are stored and reported separately and are not forwarded to CMS real metrics.",
        ],
    }


HLCP_TIMEZONE_NAME = "Asia/Ho_Chi_Minh"
HLCP_TIMEZONE = timezone(timedelta(hours=7))
HLCP_MAX_RANGE_DAYS = 366


def _parse_required_summary_date(value: str | None, label: str) -> date:
    raw = str(value or "").strip()
    if not raw:
        raise HTTPException(
            status_code=400,
            detail=f"Thiếu tham số {label} (định dạng YYYY-MM-DD)",
        )
    try:
        return datetime.strptime(raw, "%Y-%m-%d").date()
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Định dạng {label} không hợp lệ, cần YYYY-MM-DD",
        ) from exc


def _aware_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def build_hlcp_summary(
    db: Session,
    *,
    from_param: str | None,
    to_param: str | None,
) -> dict:
    from_date = _parse_required_summary_date(from_param, "from")
    to_date = _parse_required_summary_date(to_param, "to")
    if from_date > to_date:
        raise HTTPException(
            status_code=400,
            detail="Ngày bắt đầu phải trước hoặc bằng ngày kết thúc",
        )
    if (to_date - from_date).days + 1 > HLCP_MAX_RANGE_DAYS:
        raise HTTPException(
            status_code=400,
            detail=f"Khoảng thời gian tối đa {HLCP_MAX_RANGE_DAYS} ngày",
        )

    start_utc = datetime(
        from_date.year, from_date.month, from_date.day, tzinfo=HLCP_TIMEZONE
    ).astimezone(timezone.utc)
    end_utc = (
        datetime(to_date.year, to_date.month, to_date.day, tzinfo=HLCP_TIMEZONE)
        + timedelta(days=1)
    ).astimezone(timezone.utc)

    clubs = db.scalars(select(Club)).all()
    real_club_ids: set[int] = set()
    signups = 0
    has_non_real_club = False
    for club in clubs:
        if _classify_club(club) != "real":
            has_non_real_club = True
            continue
        real_club_ids.add(club.id)
        created = _aware_utc(club.created_at)
        if created is not None and start_utc <= created < end_utc:
            signups += 1

    matches_recorded = 0
    tournaments_created = 0
    if real_club_ids:
        matches_recorded = int(
            db.scalar(
                select(func.count(Match.id)).where(
                    Match.club_id.in_(real_club_ids),
                    Match.played_at >= start_utc,
                    Match.played_at < end_utc,
                )
            )
            or 0
        )
        tournaments_created = int(
            db.scalar(
                select(func.count(Tournament.id)).where(
                    Tournament.club_id.in_(real_club_ids),
                    Tournament.created_at >= start_utc,
                    Tournament.created_at < end_utc,
                )
            )
            or 0
        )

    affiliate_clicks = int(
        db.scalar(
            select(func.count(SatelliteEvent.id)).where(
                SatelliteEvent.event_name == "affiliate_click",
                SatelliteEvent.is_test.is_(False),
                SatelliteEvent.received_at >= start_utc,
                SatelliteEvent.received_at < end_utc,
            )
        )
        or 0
    )

    has_test_events = bool(
        db.scalar(
            select(func.count(SatelliteEvent.id))
            .where(SatelliteEvent.is_test.is_(True))
            .limit(1)
        )
    )
    is_prod_env = (config.APP_ENV or "").strip().lower() in ("production", "prod")
    data_state = (
        "real"
        if is_prod_env and not has_non_real_club and not has_test_events
        else "partial"
    )

    return {
        "protocol": hlcp.PROTOCOL,
        "service_key": config.SERVICE_KEY,
        "period_from": from_date.isoformat(),
        "period_to": to_date.isoformat(),
        "timezone": HLCP_TIMEZONE_NAME,
        "data_state": data_state,
        "updated_at": hlcp.now_iso(),
        "metrics": {
            "visits": None,
            "page_views": None,
            "signups": signups,
            "active_users": None,
            "conversions": matches_recorded,
            "affiliate_clicks": affiliate_clicks,
            "clubs_created": signups,
            "matches_recorded": matches_recorded,
            "tournaments_created": tournaments_created,
        },
    }
