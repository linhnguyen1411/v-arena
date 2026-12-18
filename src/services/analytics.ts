import { IS_TEST_BUILD, SITE } from '../config/site.ts';
import { createHlcpClient } from '../lib/hlcp-sdk.js';

export type SharedAnalyticsEvent =
  | 'cta_click'
  | 'cta_impression'
  | 'tool_view'
  | 'tool_use'
  | 'call_click'
  | 'affiliate_impression';

interface TrackOptions {
  screen?: string;
  metadata?: Record<string, unknown>;
}

interface MetadataSpec {
  allowed: readonly string[];
  aliases: Record<string, string>;
  required?: readonly string[];
}

const METADATA_SPECS: Record<SharedAnalyticsEvent, MetadataSpec> = {
  cta_click: {
    allowed: ['cta_position', 'cta_label', 'target_kind'],
    aliases: { cta: 'cta_position', label: 'cta_label' },
    required: ['cta_position'],
  },
  cta_impression: {
    allowed: ['cta_position', 'cta_label'],
    aliases: { cta: 'cta_position', label: 'cta_label' },
    required: ['cta_position'],
  },
  tool_view: {
    allowed: ['tool_name'],
    aliases: { tool: 'tool_name' },
  },
  tool_use: {
    allowed: ['tool_name', 'result_kind'],
    aliases: { tool: 'tool_name' },
    required: ['tool_name'],
  },
  call_click: {
    allowed: ['action_position'],
    aliases: { position: 'action_position' },
  },
  affiliate_impression: {
    allowed: ['placement_code', 'cart_id', 'position'],
    aliases: {},
    required: ['placement_code'],
  },
};

const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;
const VISITOR_KEY = 'varena_visitor_id';
const SESSION_KEY = 'varena_session_id';
const UTM_STORE_KEY = 'varena_utm';
const ANALYTICS_ENDPOINT = '/api/v1/analytics/events';

const HLCP_CMS_URL = String(import.meta.env.VITE_HLCP_CMS_URL || '')
  .trim()
  .replace(/\/+$/, '');
const HLCP_PUBLIC_KEY = String(import.meta.env.VITE_HLCP_PUBLIC_KEY || '').trim();
const HLCP_CONFIGURED = Boolean(HLCP_CMS_URL && HLCP_PUBLIC_KEY);

const hlcpClient = createHlcpClient({
  serviceKey: SITE.serviceKey,
  publicKey: HLCP_PUBLIC_KEY,
  endpoint: HLCP_CONFIGURED
    ? `${HLCP_CMS_URL}/api/v1/analytics/events/batch`
    : ANALYTICS_ENDPOINT,
  environment: IS_TEST_BUILD ? 'test' : 'production',
  enabled: HLCP_CONFIGURED,
});

function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function readStored(storage: 'local' | 'session', key: string): string | null {
  try {
    const target = storage === 'local' ? window.localStorage : window.sessionStorage;
    return target.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(storage: 'local' | 'session', key: string, value: string): void {
  try {
    const target = storage === 'local' ? window.localStorage : window.sessionStorage;
    target.setItem(key, value);
  } catch {
    // Storage can be blocked; analytics still works without persistence.
  }
}

function stableId(storage: 'local' | 'session', key: string): string {
  const existing = readStored(storage, key);
  if (existing) return existing;
  const created = randomId();
  writeStored(storage, key, created);
  return created;
}

function captureUtm(): Partial<Record<(typeof UTM_KEYS)[number], string>> {
  const params = new URLSearchParams(window.location.search);
  let stored: Record<string, string> = {};
  const rawStored = readStored('session', UTM_STORE_KEY);
  if (rawStored) {
    try {
      const parsed = JSON.parse(rawStored);
      if (parsed && typeof parsed === 'object') stored = parsed;
    } catch {
      stored = {};
    }
  }
  let changed = false;
  for (const key of UTM_KEYS) {
    const value = params.get(key);
    if (value) {
      stored[key] = value.slice(0, 128);
      changed = true;
    }
  }
  if (changed) {
    writeStored('session', UTM_STORE_KEY, JSON.stringify(stored));
  }
  return stored;
}

function deviceClass(): 'desktop' | 'mobile' | 'tablet' | 'unknown' {
  if (typeof window === 'undefined') return 'unknown';
  const width = window.innerWidth;
  if (!width) return 'unknown';
  if (width < 768) return 'mobile';
  if (width < 1024) return 'tablet';
  return 'desktop';
}

function cleanMetadata(
  eventName: SharedAnalyticsEvent,
  raw: Record<string, unknown> | undefined,
): Record<string, string | number | boolean> | null {
  const spec = METADATA_SPECS[eventName];
  const cleaned: Record<string, string | number | boolean> = {};
  if (raw && typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw)) {
      const mapped = spec.aliases[key] || key;
      if (!spec.allowed.includes(mapped)) continue;
      if (typeof value === 'string') {
        const text = value.trim().slice(0, 500);
        if (text) cleaned[mapped] = text;
      } else if (typeof value === 'number' && Number.isFinite(value)) {
        cleaned[mapped] = value;
      } else if (typeof value === 'boolean') {
        cleaned[mapped] = value;
      }
    }
  }
  if (spec.required) {
    for (const key of spec.required) {
      if (cleaned[key] === undefined || cleaned[key] === '') return null;
    }
  }
  return cleaned;
}

function currentPagePayload() {
  return {
    path: window.location.pathname || '/',
    host: window.location.host || null,
    title: typeof document !== 'undefined' && document.title ? document.title : null,
  };
}

let lastPageViewKey = '';

export function trackPageView(screen: string): void {
  if (typeof window === 'undefined') return;
  const page = window.location.pathname || '/';
  const key = `${page}|${screen}`;
  if (lastPageViewKey === key) return;
  lastPageViewKey = key;
  if (hlcpClient.enabled) {
    hlcpClient.setAttribution();
    hlcpClient.track('page_view', { page: currentPagePayload() });
    return;
  }
  sendLegacyEvent('page_view', { screen });
}

export function trackEvent(eventName: SharedAnalyticsEvent, options: TrackOptions = {}): void {
  if (typeof window === 'undefined') return;
  const metadata = cleanMetadata(eventName, options.metadata);
  if (metadata === null) return;
  if (hlcpClient.enabled) {
    hlcpClient.setAttribution();
    hlcpClient.track(eventName, {
      page: currentPagePayload(),
      metadata: Object.keys(metadata).length ? metadata : undefined,
    });
    return;
  }
  sendLegacyEvent(eventName, {
    screen: options.screen,
    metadata: Object.keys(metadata).length ? metadata : undefined,
  });
}

function sendLegacyEvent(
  eventName: string,
  options: { screen?: string; metadata?: Record<string, unknown> } = {},
): void {
  const eventId = randomId();
  const utm = captureUtm();
  const payload: Record<string, unknown> = {
    eventId,
    eventName,
    serviceKey: SITE.serviceKey,
    page: window.location.pathname || '/',
    screen: options.screen,
    source: 'web',
    channel: 'web',
    deviceClass: deviceClass(),
    timestamp: new Date().toISOString(),
    sessionId: stableId('session', SESSION_KEY),
    visitorId: stableId('local', VISITOR_KEY),
    metadata: options.metadata,
    ...utm,
  };
  if (IS_TEST_BUILD) payload.test = true;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Idempotency-Key': eventId,
  };
  if (IS_TEST_BUILD) headers['X-Varena-Test'] = '1';

  void fetch(ANALYTICS_ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => {
    // Analytics is best-effort and must never break the user flow.
  });
}
