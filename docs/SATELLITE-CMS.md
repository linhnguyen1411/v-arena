# Satellite CMS & Affiliate Hooks — V-ARENA (`varena`)

V-ARENA is a satellite service of the main CMS. Stable service key: **`varena`** (used in config, analytics, placements, logs and CMS registry).

- API contract version: `2026-12-satellite-v1` (`apiVersion: v1`, base path `/api/v1`)
- Manifest: `GET /api/v1/manifest`
- Health: `GET /api/v1/health`
- Admin URL (default): `https://v-arena.houseandlife.vn/super-admin`
- Placement codes: `varena:home`, `varena:tool-result`
- Implementation lives in `backend/app/cms_client.py`, `backend/app/analytics_adapter.py`, `backend/app/satellite.py`, `backend/app/routers/satellite.py`, `src/services/satellite.ts`, `src/services/analytics.ts`, `src/components/AffiliateSlot.tsx`.

Everything below is implemented with **safe behavior when the CMS is online, offline, empty, or disabled**. Production deployment/cutover to `https://v-arena.houseandlife.vn` is handled separately from this code change.

## 1. Configuration (environment only)

Brand, domain, hotline, public/admin URL and CMS credentials are configured via environment variables — never hardcoded in frontend components.

### Backend

| Variable | Default | Purpose |
| --- | --- | --- |
| `VARENA_SERVICE_KEY` | `varena` | Stable service key |
| `VARENA_VERSION` | `1.0.0` | Service version reported in manifest/health |
| `VARENA_ENV` | `production` | `production`/`prod` hides demo placement data; any other value marks events as test |
| `VARENA_PUBLIC_URL` | `https://v-arena.houseandlife.vn` | Public base URL |
| `VARENA_ADMIN_URL` | `{VARENA_PUBLIC_URL}/super-admin` | Admin URL |
| `VARENA_BRAND_NAME` | `V-ARENA` | Display name |
| `VARENA_BRAND_OWNER` | `House & Life` | Brand owner |
| `VARENA_HOTLINE` | `0947 92 43 43` | Hotline shown in footer |
| `CMS_BASE_URL` | empty | Main CMS base URL (server-side only) |
| `CMS_SATELLITE_TOKEN` | empty | Bearer token for V-ARENA → CMS requests (`Authorization: Bearer ...`) |
| `CMS_CALLBACK_SECRET` | empty | Shared secret for CMS → V-ARENA protected endpoints (`X-CMS-Token` or `Authorization: Bearer`) |
| `CMS_TIMEOUT_SECONDS` | `2.5` | Outbound CMS timeout |
| `CMS_CACHE_TTL_SECONDS` | `300` | Config and placement cache TTL |

Secrets (`CMS_SATELLITE_TOKEN`, `CMS_CALLBACK_SECRET`) are read only on the server, are never returned in any API response, and are not present in the frontend bundle. `GET /api/v1/config?refresh=1` only forces a refresh when a valid callback credential is supplied; without it the request behaves like a normal cached read.

### Frontend (Vite build-time)

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_PUBLIC_URL` | `https://v-arena.houseandlife.vn` | Public URL |
| `VITE_ADMIN_URL` | `{VITE_PUBLIC_URL}/super-admin` | Admin URL |
| `VITE_BRAND_NAME` | `V-ARENA` | Brand name |
| `VITE_BRAND_OWNER` | `House & Life` | Brand owner |
| `VITE_BRAND_OWNER_URL` | `https://houseandlife.vn` | Owner site links |
| `VITE_HOTLINE` | `0947 92 43 43` | Footer hotline |
| `VITE_VARENA_TEST` | unset | `1` marks all frontend events as test |

## 2. API endpoints (`/api/v1`)

All errors use a predictable shape: `{"error": "<message>"}` (HTTP exception and validation errors). Unknown `/api/*` routes return `404 {"error": "Không tìm thấy API"}`.

### `GET /api/v1/manifest` (public)

Machine-readable service manifest: `serviceKey`, `displayName`, `version`, `apiVersion`, `contractVersion`, `publicUrl`, `adminUrl`, `healthUrl`, `manifestUrl`, `endpoints`, `capabilities`, `contentTypes`, `analytics` (contract fields, shared/service events, test separation note), `analyticsEvents` (name/scope/description), `affiliatePlacementCodes`, `affiliatePlacements`, `dataStates`, `cms.configured`.

### `GET /api/v1/health` (public)

Returns `200` when DB is healthy (`degraded` if CMS configured but unreachable), `503` if DB fails.

```json
{
  "serviceKey": "varena",
  "status": "ok | degraded | error",
  "version": "1.0.0",
  "checkedAt": "2026-12-16T08:00:00Z",
  "dependencies": {
    "database": {"status": "ok"},
    "cms": {"status": "connected | not_configured | not_connected | unreachable | error", "configured": true, "latencyMs": 12}
  }
}
```

No secrets or personal data are included.

### `GET /api/v1/config` (public, optional authenticated `refresh=1`)

Returns runtime config controlled by the CMS (service status, brand, public/admin URL, feature flags, content plan state, affiliate placement enablement, `updatedAt`) plus a `connection` block:

- `state`: `connected` (live CMS), `fallback_cached` (CMS unreachable, memory/DB cache served), `not_connected` (no CMS config cache / CMS not configured, local defaults used)
- `cmsConfigured`, `cmsReachable`, `source` (`cms` | `cms_cache` | `cms_callback` | `cache` | `db_cache` | `local_defaults`), `fetchedAt`, `cached`, `stale`, `note`

On CMS failure a short 5-second failure cooldown avoids hammering the CMS; the last cached config (memory, then DB) is served safely.

### `GET /api/v1/summary?from=YYYY-MM-DD&to=YYYY-MM-DD` (protected)

Header: `X-CMS-Token: <CMS_CALLBACK_SECRET>` (or `Authorization: Bearer ...`).
- `503` if `CMS_CALLBACK_SECRET` is not configured on the server
- `401` if credential missing/invalid
- `400` invalid date format or `from > to` (timezone UTC, inclusive dates; default last 30 days)

Response: `serviceKey`, `generatedAt`, `timeRange {from, to, timezone: "UTC"}`, `dataState` (`real` | `demo` | `empty`), `serviceTotals` split into `real`/`demo`/`test` buckets (clubs, members, matches, tournaments, transactions with `total`/`inRange`), standard `totals` (`users`, `sessions` unsupported, `content`, `orders` unsupported, `plays`, `leads` unsupported) per bucket, `analytics` (`real`/`test` totals and `byEvent`, `excludedFromReal`), and `notes`.

Classification:
- `demo`: seeded clubs (`clubs.data_class = 'demo'`)
- `test`: `data_class` in `smoke`/`staging`/`internal_test`/`test`, or slug starting `qa-`/`test-`/`smoke-`/`e2e-`
- `real`: everything else; `dataState` is `real` if any real records or real analytics exist, otherwise `demo` if demo/test data exists, otherwise `empty`

### `POST /api/v1/analytics/events` (public ingest, idempotent)

Contract fields (camelCase accepted, snake_case stored):

`eventId`, `eventName`, `serviceKey`, `page`, `screen`, `source`, `channel`, `utmSource`, `utmMedium`, `utmCampaign`, `utmContent`, `utmTerm`, `deviceClass` (`desktop|mobile|tablet|unknown`), `timestamp`, `sessionId`, `visitorId`, `metadata`.

Shared event vocabulary: `page_view`, `cta_click`, `tool_use`, `game_start`, `game_complete`, `signup`, `lead_submit`, `affiliate_click`.
Service-specific events (declared in manifest): `member_added`, `match_created`, `tournament_created`, `fund_transaction_created`.

- Unknown `eventName` or mismatched `serviceKey` → `400 {"error": "..."}`; payload validation → `422 {"error": "..."}`
- Idempotency by `eventId` or `Idempotency-Key` header; duplicates return `200` with `status: "duplicate"`
- New event returns `202` with `status: "accepted"`, `is_test`, `test_reasons`, `delivery {state, forwarded, note}`, `received_at`

Test events are detected and stored separately, never forwarded to CMS real metrics (`delivery.state = "skipped_test"`). Rules: payload/metadata `test`/`smoke`/`seed`/`internal`/`internal_test` flags, `X-Varena-Test` header, localhost/test/staging `Origin`/`Referer`/page host, `source`/`channel` in `smoke/seed/staging/internal/internal_test/test/qa`, test tokens in UTM, event id prefix `smoke-/test-/seed-`, or `VARENA_ENV` not production/prod.

Forwarding: real events are posted to CMS `POST /api/public/events` with mapped `event_type`, `site_key`, `page_path`, `utm_*`, `device`, `session_id`, `visitor_id`, and `metadata` (`service_key`, `source`, `channel`, `timestamp`, `utm_content`, `utm_term`). Delivery failures are recorded as `delivery.state = "failed"` with a `cms_*` note; the event is still stored locally. If CMS is not configured, delivery state is `not_connected`.

### `GET /api/v1/affiliate/placements/{placementCode}?page=...` (public)

Placement codes: `varena:home`, `varena:tool-result`. Unknown code → `404 {"error": "Không tìm thấy vị trí hiển thị"}`.

Response: `serviceKey`, `placementCode`, `state`, `dataState`, `items[]` (`id`, `cartId`, `productId`, `name`, `provider`, `href`, `price`, `priceLabel`, `currency`, `expiresAt`, `updatedAt`, `disclosure`, `demo`), `source {name, updatedAt, fetchedAt}`, `filtered {expired, outOfStock, inactive, invalid, demo}`, `fetchedAt`, `cached`, optional `disclosure`.

States: `connected` (real eligible deals), `demo` (demo-flagged data; labeled, not clickable, hidden in production), `empty`, `not_connected`, `disabled`.
Expired, out-of-stock, inactive, invalid items are filtered out and counted. Real items require a CMS-host-validated click target; merchant/CMS URLs are never exposed to frontend JSON — item `href` is always `/api/v1/affiliate/click?...`.

### `GET /api/v1/affiliate/click?placement=&cart=&product=&page=` (public redirect)

- Looks up the click target from the server-side placement cache (refreshing if needed), validates it is on the CMS host (`http/https`), rejects expired/demo.
- Records a local `affiliate_click` event (`delivery.state = "handled_by_cms_click"`, not forwarded to CMS to avoid double counting — the CMS click endpoint records the click).
- Returns `302` to the CMS click endpoint (`clickUrl` or `/a/{slug}`) with `service_key=varena`, `placement`, `cart`, `product`, `page` appended, plus `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.
- Errors: `404` unknown placement / not found / expired / invalid target; `409` demo item.

### `POST /api/v1/cms/config` (protected callback)

Header: `X-CMS-Token: <CMS_CALLBACK_SECRET>` (or Bearer). `503` if secret unconfigured, `401` invalid credential, `400` invalid payload or `serviceKey` mismatch. Accepts raw config or `{status:"success", data:{...}}` or `{config:{...}}`, merges and normalizes, updates memory + DB cache, returns `{"status":"success","data": <config response>}`.

## 3. Main CMS contract expected by V-ARENA

1. `GET /api/public/satellites/warena/config` — returns (optionally wrapped in `{status:"success", data:{...}}`) `serviceKey`, `serviceStatus` (`active|paused|disabled`), `featureFlags.affiliatePlacements`, `contentPlanState`, `affiliatePlacements` (map or list with `placementCode`/`enabled`), `brand`, `publicUrl`, `adminUrl`, `updatedAt`.
2. `GET /api/public/affiliate/placements/{placement_code}?service_key=varena&page=...` — returns placement payload (`cartId`, `source`, `updatedAt`, `disclosure`, `dataState`, `items[]`). On `404`/`405`, V-ARENA falls back to the existing legacy `GET /api/public/affiliate?context_key={placement_code}` returning a list.
3. `POST /api/public/events` — existing public analytics endpoint; receives mapped payload with `Authorization: Bearer <CMS_SATELLITE_TOKEN>`.
4. CMS click endpoint — item `clickUrl` on the CMS host or `/a/{slug}`; must accept/record `service_key`, `placement`, `cart`, `product`, `page` query params.

All CMS requests include `Authorization: Bearer <CMS_SATELLITE_TOKEN>` (when configured) and `User-Agent: varena-satellite/<version>`.

## 4. Frontend placement component

`src/components/AffiliateSlot.tsx` is used in:
- Homepage between `#features` and `#pricing` (`varena:home`, distinct bounded section)
- Club workspace bottom of `<main>` (`varena:tool-result`), only when club view is unlocked

Behavior: 60s client cache, in-flight dedupe, 4s abort timeout, reserved min-height for loading/connected/empty/not_connected (44px only for disabled so layout does not jump), skeleton loading state, plain state labels (badge `Dữ liệu thật` vs `Dữ liệu demo`, demo banner, empty/not-connected text), visible affiliate disclosure, `target="_blank" rel="sponsored nofollow noopener noreferrer"`, demo cards rendered as non-clickable `<div>`, no frontend click analytics (backend click redirect records it).

## 5. Verification

Backend contract tests (stdlib `unittest`, mock CMS + temporary uvicorn subprocesses):

```bash
cd backend && .venv/Scripts/python.exe -m unittest tests.test_satellite
```

Covers 15 tests: manifest/no secrets, health connected/not configured/offline, config + protected callback, placement filtering/expiry/demo/disabled/offline fallback/legacy fallback, click redirect + identifiers + local event, analytics validation/idempotency/test separation/forwarding, summary auth/date/buckets, unknown route error.

Browser check (headless Chrome + local mock CMS, desktop 1440×900 and mobile 390×844) verified:
- real: `connected`, 2 links to `/api/v1/affiliate/click?...`, `rel="sponsored nofollow noopener noreferrer"`, disclosure, no CMS host URL in DOM, no horizontal overflow, slot between `#features` and `#pricing`, works on `/` and club workspace `/cau-long-thu-duc` (`varena:tool-result`)
- demo (staging): labeled `Dữ liệu demo`, non-clickable cards, banner, 0 links
- empty: `Chưa có ưu đãi đối tác còn hiệu lực.` reserved space
- disabled: compact disabled label
- CMS offline: `not_connected` label with safe reserved empty state, no broken layout
- click: opens CMS click endpoint with `service_key=varena&placement=varena%3Ahome&cart=...&product=...&page=%2F`; local DB recorded one `affiliate_click` event; test events classified `is_test=1` (staging/localhost) and `skipped_test`; no console errors

## 6. Handoff report

| Item | Value |
| --- | --- |
| Service key | `varena` |
| Manifest | `GET /api/v1/manifest` (public URL: `https://v-arena.houseandlife.vn/api/v1/manifest`) |
| Health URL | `https://v-arena.houseandlife.vn/api/v1/health` |
| Admin URL | `https://v-arena.houseandlife.vn/super-admin` |
| Summary URL | `https://v-arena.houseandlife.vn/api/v1/summary` (protected by `CMS_CALLBACK_SECRET`) |
| Analytics events | shared: `page_view`, `cta_click`, `tool_use`, `game_start`, `game_complete`, `signup`, `lead_submit`, `affiliate_click`; service: `member_added`, `match_created`, `tournament_created`, `fund_transaction_created` |
| Placement codes | `varena:home`, `varena:tool-result` |
| Current data state | With CMS credentials absent: config `not_connected` (local defaults), placements `not_connected`. Seed data is marked `data_class=demo`, so summary reports it under `demo`, not `real`. Existing non-seeded clubs default to `real` after migration. |
| Missing permissions / dependencies | Main CMS does not yet expose `/api/public/satellites/varena/config` or `/api/public/affiliate/placements/{code}` (legacy `/api/public/affiliate?context_key=` fallback is supported when present). Production server has no `CMS_BASE_URL`, `CMS_SATELLITE_TOKEN`, `CMS_CALLBACK_SECRET` configured yet; CMS must issue a satellite token and callback secret and register `varena` (public URL, admin URL, health URL, placement codes). No approved affiliate account/products exist yet, so no real deals are shown. |
| Deployment | Production runs at `https://v-arena.houseandlife.vn`; `v-arena.zukatek.com` 301-redirects to the new domain. Real data and passwords were not modified. |
