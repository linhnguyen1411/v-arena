export const HLCP_PROTOCOL = "hlcp/1";

export const HLCP_SERVICE_KEYS = Object.freeze([
  "houseandlife",
  "bds",
  "varena",
  "iqkids",
  "nongsan",
  "giaitri",
]);

export const HLCP_SERVER_ONLY_EVENTS = Object.freeze([
  "signup",
  "lead_submit",
  "club_create",
  "match_record",
  "tournament_create",
  "order_submit",
  "affiliate_click",
]);

const ENVIRONMENTS = new Set(["production", "staging", "development", "test"]);
const ATTRIBUTION_FIELDS = Object.freeze([
  ["source", "utm_source", 120],
  ["medium", "utm_medium", 120],
  ["campaign", "utm_campaign", 200],
  ["content", "utm_content", 200],
  ["term", "utm_term", 200],
]);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^(?:\+?84|0)(?:[ .-]?\d){8,10}$/;
const METADATA_KEY_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const EVENT_NAME_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;
const OBJECT_TYPE_PATTERN = /^[a-z][a-z0-9_]{1,31}$/;

function noopClient() {
  return {
    enabled: false,
    setAttribution() {
      return {};
    },
    pageView() {
      return false;
    },
    track() {
      return false;
    },
    flush() {
      return Promise.resolve({ sent: 0, failed: 0 });
    },
    destroy() {},
  };
}

function uuidV4(cryptoImpl) {
  const c = cryptoImpl || (typeof globalThis !== "undefined" ? globalThis.crypto : null);
  if (c && typeof c.randomUUID === "function") {
    try {
      return c.randomUUID();
    } catch {
      // fall through to manual generation
    }
  }
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") {
    c.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function readStorage(kind, key) {
  try {
    const storage =
      typeof globalThis !== "undefined"
        ? kind === "local"
          ? globalThis.localStorage
          : globalThis.sessionStorage
        : null;
    return storage ? storage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeStorage(kind, key, value) {
  try {
    const storage =
      typeof globalThis !== "undefined"
        ? kind === "local"
          ? globalThis.localStorage
          : globalThis.sessionStorage
        : null;
    if (storage) storage.setItem(key, value);
  } catch {
    // storage can be disabled (private mode/quota); identifiers fall back to memory
  }
}

function referrerHostOf(referrer) {
  const raw = String(referrer || "").trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (!parsed.host) return null;
    return parsed.host.toLowerCase().slice(0, 255);
  } catch {
    return null;
  }
}

function detectDevice() {
  const nav = typeof navigator !== "undefined" ? navigator : null;
  const ua = String((nav && nav.userAgent) || "");
  if (!ua) return { class: "unknown", browser_family: null, os_family: null };
  let deviceClass = "other";
  if (/ipad|tablet|kindle|playbook|silk/i.test(ua) || (/android/i.test(ua) && !/mobile/i.test(ua))) {
    deviceClass = "tablet";
  } else if (/mobi|iphone|ipod|android.*mobile|windows phone/i.test(ua)) {
    deviceClass = "mobile";
  } else if (/windows|macintosh|mac os x|linux|cros|x11/i.test(ua)) {
    deviceClass = "desktop";
  }
  let browser = null;
  if (/edg(?:e|a|ios)?\//i.test(ua)) browser = "Edge";
  else if (/opr\/|opera/i.test(ua)) browser = "Opera";
  else if (/chrome\/|crios\//i.test(ua)) browser = "Chrome";
  else if (/firefox\/|fxios\//i.test(ua)) browser = "Firefox";
  else if (/safari\//i.test(ua)) browser = "Safari";
  let os = null;
  if (/windows/i.test(ua)) os = "Windows";
  else if (/iphone|ipad|ipod/i.test(ua)) os = "iOS";
  else if (/android/i.test(ua)) os = "Android";
  else if (/mac os x|macintosh/i.test(ua)) os = "macOS";
  else if (/cros/i.test(ua)) os = "ChromeOS";
  else if (/linux|x11/i.test(ua)) os = "Linux";
  return {
    class: deviceClass,
    browser_family: browser ? browser.slice(0, 64) : null,
    os_family: os ? os.slice(0, 64) : null,
  };
}

function cleanMetadata(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const cleaned = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (count >= 40) break;
    if (!METADATA_KEY_PATTERN.test(key)) continue;
    if (value === null || typeof value === "number" || typeof value === "boolean") {
      cleaned[key] = value;
      count += 1;
    } else if (typeof value === "string") {
      const text = value.trim().slice(0, 500);
      if (EMAIL_PATTERN.test(text) || PHONE_PATTERN.test(text)) continue;
      cleaned[key] = text;
      count += 1;
    }
  }
  return cleaned;
}

function cleanObject(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const result = {};
  if (typeof raw.type === "string" && OBJECT_TYPE_PATTERN.test(raw.type)) {
    result.type = raw.type;
  }
  if (typeof raw.id === "string" && raw.id.trim()) {
    result.id = raw.id.trim().slice(0, 128);
  }
  return Object.keys(result).length ? result : null;
}

export function createHlcpClient(options = {}) {
  try {
    const opts = options && typeof options === "object" ? options : {};
    const serviceKey = String(opts.serviceKey || "").trim();
    const publicKey = String(opts.publicKey || "").trim();
    const endpoint = String(opts.endpoint || "").trim();
    const enabled =
      opts.enabled !== false &&
      HLCP_SERVICE_KEYS.includes(serviceKey) &&
      Boolean(publicKey) &&
      Boolean(endpoint);
    if (!enabled) return noopClient();

    const environment = ENVIRONMENTS.has(String(opts.environment || ""))
      ? String(opts.environment)
      : "production";
    const sampleRateRaw = Number(opts.sampleRate);
    const sampleRate =
      Number.isFinite(sampleRateRaw) && sampleRateRaw >= 0 && sampleRateRaw <= 1
        ? sampleRateRaw
        : 1;
    const maxBatch = Math.max(1, Number(opts.maxBatch) || 20);
    const maxQueue = Math.max(1, Number(opts.maxQueue) || 20);
    const batchIntervalMs = Math.max(0, Number(opts.batchIntervalMs ?? 5000));
    const timeoutMs = Math.max(1, Number(opts.timeoutMs) || 3000);
    const queueTtlMs = Math.max(1000, Number(opts.queueTtlMs) || 5 * 60 * 1000);
    const retryDelays = Array.isArray(opts.retryDelays)
      ? opts.retryDelays.map((value) => Math.max(0, Number(value) || 0))
      : [2000, 4000, 8000];
    const random =
      typeof opts.random === "function"
        ? opts.random
        : () => Math.random();

    const nowDate = () => {
      if (typeof opts.now === "function") {
        const value = opts.now();
        const date = value instanceof Date ? value : new Date(value);
        if (!Number.isNaN(date.getTime())) return date;
      }
      return new Date();
    };
    const nowMs = () => nowDate().getTime();
    const nowIso = () => nowDate().toISOString();

    const storagePrefix = `hlcp_${serviceKey}`;
    const attributionKey = `${storagePrefix}_attribution`;
    const sessionKey = `${storagePrefix}_session_id`;
    const anonymousKey = `${storagePrefix}_anonymous_id`;
    const queueKey = `${storagePrefix}_queue_v1`;

    let attribution = {};
    try {
      const stored = readStorage("session", attributionKey);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          attribution = parsed;
        }
      }
    } catch {
      attribution = {};
    }

    let sessionId = readStorage("session", sessionKey);
    if (!sessionId) {
      sessionId = uuidV4();
      writeStorage("session", sessionKey, sessionId);
    }
    let anonymousId = readStorage("local", anonymousKey);
    if (!anonymousId) {
      anonymousId = uuidV4();
      writeStorage("local", anonymousKey, anonymousId);
    }
    const device = detectDevice();
    const fetchImpl =
      (typeof opts.fetch === "function" && opts.fetch) ||
      (typeof opts.transport === "function" && opts.transport) ||
      (typeof globalThis !== "undefined" && typeof globalThis.fetch === "function"
        ? globalThis.fetch.bind(globalThis)
        : null);

    function publicAttribution() {
      const result = {};
      for (const [field, , max] of ATTRIBUTION_FIELDS) {
        const value = attribution[field];
        if (typeof value === "string" && value.trim()) {
          result[field] = value.trim().slice(0, max);
        }
      }
      return result;
    }

    function setAttribution(inputUrl) {
      try {
        const loc = typeof location !== "undefined" ? location : null;
        let search = "";
        if (typeof inputUrl === "string") {
          try {
            const parsed = new URL(inputUrl, (loc && loc.href) || "https://localhost/");
            search = parsed.search || "";
          } catch {
            search = "";
          }
        } else if (loc && typeof loc.search === "string") {
          search = loc.search;
        }
        const params = new URLSearchParams(search);
        let changed = false;
        for (const [field, param, max] of ATTRIBUTION_FIELDS) {
          const value = params.get(param);
          if (value && value.trim()) {
            attribution[field] = value.trim().slice(0, max);
            changed = true;
          }
        }
        const doc = typeof document !== "undefined" ? document : null;
        const refHost = referrerHostOf((doc && doc.referrer) || "");
        if (refHost) {
          attribution.referrer_host = refHost;
          changed = true;
        }
        if (changed) {
          writeStorage("session", attributionKey, JSON.stringify(attribution));
        }
      } catch {
        // attribution parsing must never break the page
      }
      return publicAttribution();
    }

    function currentPage(override) {
      const source = override && typeof override === "object" ? override : {};
      const loc = typeof location !== "undefined" ? location : {};
      const doc = typeof document !== "undefined" ? document : {};
      let path = typeof source.path === "string" ? source.path : typeof loc.pathname === "string" ? loc.pathname : "";
      if (!path) path = "/";
      const host =
        source.host !== undefined
          ? source.host
          : typeof loc.host === "string" && loc.host
            ? loc.host
            : null;
      const title = source.title !== undefined ? source.title : typeof doc.title === "string" && doc.title ? doc.title : null;
      let referrerHost =
        source.referrer_host !== undefined
          ? source.referrer_host
          : referrerHostOf(typeof doc.referrer === "string" ? doc.referrer : "");
      if (!referrerHost) {
        referrerHost = source.referrer_host === null ? null : attribution.referrer_host || null;
      }
      return {
        path: String(path).slice(0, 500) || "/",
        host: typeof host === "string" && host ? host.slice(0, 255) : null,
        title: typeof title === "string" && title ? title.slice(0, 300) : null,
        referrer_host: typeof referrerHost === "string" && referrerHost ? referrerHost.slice(0, 255) : null,
      };
    }

    function buildEvent(eventName, payload) {
      const source = payload && typeof payload === "object" ? payload : {};
      const event = {
        protocol: HLCP_PROTOCOL,
        event_id: uuidV4(),
        service_key: serviceKey,
        environment,
        event_name: eventName,
        event_source: "browser",
        occurred_at: nowIso(),
        session_id: sessionId,
        anonymous_id: anonymousId,
        page: currentPage(source.page),
        device: { ...device },
      };
      const attr = publicAttribution();
      if (Object.keys(attr).length) event.attribution = attr;
      const object = cleanObject(source.object);
      if (object) event.object = object;
      const metadata = cleanMetadata(source.metadata);
      if (Object.keys(metadata).length) event.metadata = metadata;
      return event;
    }

    function loadQueue() {
      try {
        const stored = readStorage("session", queueKey);
        if (!stored) return [];
        const parsed = JSON.parse(stored);
        if (!Array.isArray(parsed)) return [];
        const now = nowMs();
        return parsed
          .filter(
            (item) =>
              item &&
              typeof item === "object" &&
              item.event &&
              typeof item.event === "object" &&
              typeof item.ts === "number" &&
              now - item.ts <= queueTtlMs,
          )
          .slice(-maxQueue);
      } catch {
        return [];
      }
    }

    let pending = loadQueue();
    let timer = null;
    let inFlight = null;
    let destroyed = false;
    let exitHandler = null;
    let visibilityHandler = null;

    function persistQueue() {
      try {
        writeStorage("session", queueKey, JSON.stringify(pending.slice(-maxQueue)));
      } catch {
        // ignore storage failures
      }
    }

    function pruneQueue() {
      const now = nowMs();
      const before = pending.length;
      pending = pending.filter((item) => now - item.ts <= queueTtlMs);
      if (pending.length > maxQueue) pending = pending.slice(-maxQueue);
      if (pending.length !== before) persistQueue();
    }

    function payloadFor(events) {
      return JSON.stringify({ protocol: HLCP_PROTOCOL, events });
    }

    function sendOnce(body, { keepalive = false } = {}) {
      if (!fetchImpl) return Promise.reject(new Error("fetch unavailable"));
      let timerId = null;
      let controller = null;
      const init = {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-HLCP-Public-Key": publicKey,
        },
        body,
        keepalive: Boolean(keepalive),
      };
      if (typeof AbortController === "function") {
        controller = new AbortController();
        init.signal = controller.signal;
      }
      const timeout = new Promise((_, reject) => {
        timerId = setTimeout(() => {
          if (controller) {
            try {
              controller.abort();
            } catch {
              // ignore abort errors
            }
          }
          reject(new Error("timeout"));
        }, timeoutMs);
      });
      return Promise.race([
        Promise.resolve().then(() => fetchImpl(endpoint, init)),
        timeout,
      ])
        .then((response) => {
          const status =
            typeof response === "number"
              ? response
              : response && typeof response.status === "number"
                ? response.status
                : response && response.ok
                  ? 200
                  : 0;
          const ok =
            status >= 200 && status < 300 && (!response || response.ok !== false);
          return { ok, status };
        })
        .finally(() => {
          if (timerId) clearTimeout(timerId);
        });
    }

    function wait(ms) {
      return new Promise((resolve) => {
        setTimeout(resolve, ms);
      });
    }

    async function sendBatchWithRetry(batch) {
      const body = payloadFor(batch.map((item) => item.event));
      for (let attempt = 0; ; attempt += 1) {
        try {
          const result = await sendOnce(body);
          if (result.ok) return { ok: true, status: result.status };
          const retryable = result.status === 429 || result.status >= 500 || result.status === 0;
          if (!retryable || attempt >= retryDelays.length) {
            return { ok: false, status: result.status, retryable };
          }
        } catch {
          if (attempt >= retryDelays.length) {
            return { ok: false, status: 0, retryable: true };
          }
        }
        const base = retryDelays[attempt] ?? 0;
        const jitter = base > 0 ? Math.floor(random() * 250) : 0;
        if (base + jitter > 0) await wait(base + jitter);
      }
    }

    function dropBatch(batch) {
      const ids = new Set(batch.map((item) => item.event.event_id));
      pending = pending.filter((item) => !ids.has(item.event.event_id));
      persistQueue();
    }

    function schedule() {
      if (destroyed || timer || inFlight) return;
      if (!pending.length) return;
      const delay = Math.max(0, batchIntervalMs);
      timer = setTimeout(() => {
        timer = null;
        flushInternal();
      }, delay);
      if (typeof window === "undefined" && timer && typeof timer.unref === "function") {
        timer.unref();
      }
    }

    function clearTimer() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    }

    function flushInternal() {
      if (!enabled || destroyed) {
        return Promise.resolve({ sent: 0, failed: 0 });
      }
      if (inFlight) return inFlight;
      clearTimer();
      inFlight = (async () => {
        let sent = 0;
        let failed = 0;
        try {
          while (pending.length) {
            pruneQueue();
            if (!pending.length) break;
            const batch = pending.slice(0, maxBatch);
            const result = await sendBatchWithRetry(batch);
            if (result.ok) {
              dropBatch(batch);
              sent += batch.length;
              continue;
            }
            if (!result.retryable) {
              dropBatch(batch);
              failed += batch.length;
              continue;
            }
            failed += batch.length;
            break;
          }
        } catch {
          // never surface SDK errors to the page
        }
        return { sent, failed };
      })().finally(() => {
        inFlight = null;
        if (!destroyed && pending.length) schedule();
      });
      return inFlight;
    }

    function enqueue(event) {
      pruneQueue();
      pending.push({ event, ts: nowMs() });
      if (pending.length > maxQueue) pending = pending.slice(-maxQueue);
      persistQueue();
      if (pending.length >= maxBatch) {
        clearTimer();
        flushInternal();
      } else {
        schedule();
      }
    }

    function track(eventName, payload) {
      try {
        if (destroyed) return false;
        const name = String(eventName || "").trim();
        if (!EVENT_NAME_PATTERN.test(name)) return false;
        if (HLCP_SERVER_ONLY_EVENTS.includes(name)) return false;
        if (sampleRate <= 0) return false;
        if (sampleRate < 1 && random() >= sampleRate) return false;
        const event = buildEvent(name, payload);
        if (new TextEncoder().encode(JSON.stringify(event)).length > 8192) return false;
        enqueue(event);
        return true;
      } catch {
        return false;
      }
    }

    function pageView(payload) {
      const source = payload && typeof payload === "object" ? payload : {};
      return track("page_view", { page: source.page, object: source.object });
    }

    function flush() {
      try {
        return flushInternal().catch(() => ({ sent: 0, failed: 0 }));
      } catch {
        return Promise.resolve({ sent: 0, failed: 0 });
      }
    }

    function registerExitHandlers() {
      if (typeof window === "undefined" || typeof window.addEventListener !== "function") {
        return;
      }
      // sendBeacon cannot attach X-HLCP-Public-Key, so keepalive fetch is used on exit.
      exitHandler = () => {
        try {
          if (destroyed || !pending.length || !fetchImpl) return;
          const batch = pending.slice(0, maxBatch);
          const body = payloadFor(batch.map((item) => item.event));
          Promise.resolve(
            fetchImpl(endpoint, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-HLCP-Public-Key": publicKey,
              },
              body,
              keepalive: true,
            }),
          )
            .then((response) => {
              const status =
                typeof response === "number"
                  ? response
                  : response && typeof response.status === "number"
                    ? response.status
                    : 0;
              if (status >= 200 && status < 300) dropBatch(batch);
            })
            .catch(() => {});
        } catch {
          // ignore unload errors
        }
      };
      window.addEventListener("pagehide", exitHandler);
      if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
        visibilityHandler = () => {
          if (document.visibilityState === "hidden") exitHandler();
        };
        document.addEventListener("visibilitychange", visibilityHandler);
      }
    }

    function destroy() {
      destroyed = true;
      clearTimer();
      if (exitHandler && typeof window !== "undefined" && typeof window.removeEventListener === "function") {
        window.removeEventListener("pagehide", exitHandler);
      }
      if (
        visibilityHandler &&
        typeof document !== "undefined" &&
        typeof document.removeEventListener === "function"
      ) {
        document.removeEventListener("visibilitychange", visibilityHandler);
      }
      exitHandler = null;
      visibilityHandler = null;
    }

    setAttribution();
    registerExitHandlers();

    return {
      enabled: true,
      setAttribution,
      pageView,
      track,
      flush,
      destroy,
    };
  } catch {
    return noopClient();
  }
}

export default createHlcpClient;
