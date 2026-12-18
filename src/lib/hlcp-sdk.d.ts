export type HlcpServiceKey =
  | "houseandlife"
  | "bds"
  | "varena"
  | "iqkids"
  | "nongsan"
  | "giaitri";

export type HlcpEnvironment = "production" | "staging" | "development" | "test";

export type HlcpPrimitive = string | number | boolean | null;

export interface HlcpPage {
  path?: string;
  host?: string | null;
  title?: string | null;
  referrer_host?: string | null;
}

export interface HlcpObjectRef {
  type?: string | null;
  id?: string | null;
}

export interface HlcpAttribution {
  source?: string;
  medium?: string;
  campaign?: string;
  content?: string;
  term?: string;
}

export interface HlcpTrackPayload {
  page?: HlcpPage;
  object?: HlcpObjectRef;
  metadata?: Record<string, HlcpPrimitive>;
}

export interface HlcpClientConfig {
  serviceKey: HlcpServiceKey;
  publicKey: string;
  endpoint: string;
  environment?: HlcpEnvironment;
  enabled?: boolean;
  sampleRate?: number;
  /** Optional injection points used by tests or advanced hosts. */
  fetch?: (input: string, init?: Record<string, unknown>) => Promise<unknown>;
  transport?: (input: string, init?: Record<string, unknown>) => Promise<unknown>;
  now?: () => Date | number | string;
  random?: () => number;
  timeoutMs?: number;
  retryDelays?: number[];
  batchIntervalMs?: number;
  queueTtlMs?: number;
  maxBatch?: number;
  maxQueue?: number;
}

export interface HlcpFlushResult {
  sent: number;
  failed: number;
}

export interface HlcpClient {
  readonly enabled: boolean;
  setAttribution(url?: string): HlcpAttribution;
  pageView(payload?: Pick<HlcpTrackPayload, "page" | "object">): boolean;
  track(eventName: string, payload?: HlcpTrackPayload): boolean;
  flush(): Promise<HlcpFlushResult>;
  destroy(): void;
}

export declare const HLCP_PROTOCOL: "hlcp/1";
export declare const HLCP_SERVICE_KEYS: readonly HlcpServiceKey[];
export declare const HLCP_SERVER_ONLY_EVENTS: readonly string[];

export declare function createHlcpClient(config?: Partial<HlcpClientConfig>): HlcpClient;
export default createHlcpClient;
