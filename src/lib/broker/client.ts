import { createHmac } from "node:crypto";

export type FuturesMode = "demo" | "live";

export class BrokerError extends Error {
  constructor(
    message: string,
    public status = 400,
    public code?: number,
  ) {
    super(message);
    this.name = "BrokerError";
  }
}

export type BrokerConfig = {
  mode: FuturesMode;
  configured: boolean;
  key: string;
  secret: string;
  bases: string[];
};

const DEMO_BASES = ["https://demo-fapi.binance.com"];
const LIVE_BASES = ["https://fapi.binance.com", "https://www.binance.com"];

let timeOffset = 0;
let offsetReady = false;

export function brokerConfig(): BrokerConfig {
  const mode: FuturesMode = process.env.BINANCE_FUTURES_MODE === "live" ? "live" : "demo";
  const key = (process.env.BINANCE_API_KEY ?? "").trim();
  const secret = (process.env.BINANCE_API_SECRET ?? "").trim();
  return {
    mode,
    configured: Boolean(key && secret),
    key,
    secret,
    bases: mode === "live" ? LIVE_BASES : DEMO_BASES,
  };
}

function query(params: Record<string, string | number | boolean | undefined>) {
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) continue;
    usp.set(k, String(v));
  }
  return usp.toString();
}

async function signedFetch<T>(method: "GET" | "POST" | "DELETE", path: string, params: Record<string, string | number | boolean | undefined> = {}): Promise<T> {
  const cfg = brokerConfig();
  if (!cfg.configured) {
    throw new BrokerError("Binance API keys are not configured. Set BINANCE_API_KEY and BINANCE_API_SECRET in .env.local.", 503);
  }

  if (!offsetReady) {
    await syncTime(cfg);
  }

  const withTs = {
    ...params,
    timestamp: Date.now() + timeOffset,
    recvWindow: 10_000,
  };
  const qs = query(withTs);
  const signature = createHmac("sha256", cfg.secret).update(qs).digest("hex");
  const full = `${qs}&signature=${signature}`;

  let lastError: Error | null = null;
  for (const base of cfg.bases) {
    try {
      const url = method === "GET" || method === "DELETE" ? `${base}${path}?${full}` : `${base}${path}?${full}`;
      const res = await fetch(url, {
        method,
        headers: {
          "X-MBX-APIKEY": cfg.key,
          Accept: "application/json",
          "User-Agent": "Mozilla/5.0 (compatible; alt-oracle/2.1)",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      const text = await res.text();
      let body: unknown = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = { msg: text };
      }
      if (!res.ok) {
        const msg = typeof body === "object" && body && "msg" in body ? String((body as { msg: unknown }).msg) : `${res.status}`;
        const code = typeof body === "object" && body && "code" in body ? Number((body as { code: unknown }).code) : undefined;
        lastError = new BrokerError(msg, res.status, code);
        if (res.status === 401 || res.status === 403 || code === -2014 || code === -2015) break;
        continue;
      }
      return body as T;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }
  throw lastError ?? new BrokerError(`Binance ${method} ${path} failed`, 502);
}

async function syncTime(cfg: BrokerConfig) {
  for (const base of cfg.bases) {
    try {
      const res = await fetch(`${base}/fapi/v1/time`, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
      if (!res.ok) continue;
      const json = (await res.json()) as { serverTime: number };
      if (json.serverTime) {
        timeOffset = json.serverTime - Date.now();
        offsetReady = true;
        return;
      }
    } catch {
      // try next host
    }
  }
  offsetReady = true;
}

export const signedGet = <T>(path: string, params?: Record<string, string | number | boolean | undefined>) =>
  signedFetch<T>("GET", path, params);
export const signedPost = <T>(path: string, params?: Record<string, string | number | boolean | undefined>) =>
  signedFetch<T>("POST", path, params);
export const signedDelete = <T>(path: string, params?: Record<string, string | number | boolean | undefined>) =>
  signedFetch<T>("DELETE", path, params);
