import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";

export const EVENTS = new EventEmitter();
EVENTS.setMaxListeners(100);
export function emitUpdate(reason: string): void {
  EVENTS.emit("update", { reason, ts: Date.now() });
}

export const BUILD = "version 4";

export const TELEGRAM_BOT_TOKEN = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
export const TELEGRAM_ADMIN_ID = (process.env.TELEGRAM_ADMIN_ID || "").trim();
export const WEBAPP_URL = (process.env.WEBAPP_URL || process.env.RENDER_EXTERNAL_URL || "").trim();
export const PORT = Number(process.env.PORT || "3000") || 3000;

const BINANCE_API_KEY = (process.env.BINANCE_API_KEY || "").trim();
const BINANCE_API_SECRET = (process.env.BINANCE_API_SECRET || "").trim();
const BINANCE_TESTNET_API_KEY = (process.env.BINANCE_TESTNET_API_KEY || "").trim();
const BINANCE_TESTNET_API_SECRET = (process.env.BINANCE_TESTNET_API_SECRET || "").trim();

export const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), "/data");
try {
  fs.mkdirSync(DATA_DIR, { recursive: true });
} catch {
  // Ignore if ephemeral/read-only; in-memory state still works
}

const F_SETTINGS = path.join(DATA_DIR, "settings.json");
const F_SIGNALS = path.join(DATA_DIR, "signals.json");
const F_USERS = path.join(DATA_DIR, "users.json");
const F_DISCOVERY = path.join(DATA_DIR, "discovery.json");
const F_WATCHLIST = path.join(DATA_DIR, "watchlist.json");

const LOG_LEVEL = (process.env.LOG_LEVEL || "INFO").toUpperCase();
const LEVEL_ORDER: Record<string, number> = { DEBUG: 10, INFO: 20, WARNING: 30, WARN: 30, ERROR: 40, CRITICAL: 50 };
const CUR_LEVEL = LEVEL_ORDER[LOG_LEVEL] ?? 20;

export const log = {
  debug: (...args: unknown[]) => { if (CUR_LEVEL <= 10) console.debug("[barax DEBUG]", ...args); },
  info: (...args: unknown[]) => { if (CUR_LEVEL <= 20) console.info("[barax INFO]", ...args); },
  warning: (...args: unknown[]) => { if (CUR_LEVEL <= 30) console.warn("[barax WARN]", ...args); },
  error: (...args: unknown[]) => { if (CUR_LEVEL <= 40) console.error("[barax ERROR]", ...args); },
  critical: (...args: unknown[]) => { console.error("[barax CRITICAL]", ...args); },
};

log.info(`[BOOT] DATA_DIR=${DATA_DIR}`);
if (process.env.RENDER && !process.env.DATA_DIR) {
  log.warning("[BOOT] DATA_DIR is not set: signals and settings are lost on every Render restart/deploy. Attach a persistent disk and set DATA_DIR to its mount path.");
}

export function nowMs(): number {
  return Date.now();
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function loadJson<T>(filePath: string, fallback: T): T {
  try {
    const raw = fs.readFileSync(filePath, "utf-8");
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function saveJson(filePath: string, data: unknown): void {
  try {
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf-8");
    fs.renameSync(tmp, filePath);
  } catch (err) {
    log.debug("saveJson skipped:", filePath, err);
  }
}

// ---------------------------------------------------------------------------
// Diagnostics & Error Tracking
// ---------------------------------------------------------------------------
export interface DiagEvent {
  ts: number;
  category: "scanner" | "telegram" | "binance" | "system";
  level: "warn" | "error";
  symbol?: string;
  message: string;
}

export interface ScanFunnelStats {
  ts: number;
  duration_ms: number;
  universe_count: number;
  watchlist_count: number;
  candidates_found: number;
  signals_opened: number;
  rejected: {
    cooldown_or_open: number;
    trend_15m: number;
    volatility: number;
    funding: number;
    structure: number;
    pullback: number;
    confirm_5m: number;
    volume: number;
    rr_or_sl: number;
    low_score: number;
    duplicate: number;
    data: number;
    error: number;
  };
}

export function newRejected(): ScanFunnelStats["rejected"] {
  return {
    cooldown_or_open: 0, trend_15m: 0, volatility: 0, funding: 0, structure: 0,
    pullback: 0, confirm_5m: 0, volume: 0, rr_or_sl: 0, low_score: 0, duplicate: 0, data: 0, error: 0,
  };
}

export const DIAG = {
  events: [] as DiagEvent[],
  last_scan_stats: null as ScanFunnelStats | null,
  telegram: {
    sent_count: 0,
    fail_count: 0,
    last_ok_ts: 0,
    last_error_ts: 0,
    last_error: "",
  },
  trade: {
    attempts: 0,
    successes: 0,
    failures: 0,
    last_exec_ts: 0,
    last_error: "",
    last_reconcile_ts: 0,
  },
};

export function recordDiagnostic(
  category: DiagEvent["category"],
  level: DiagEvent["level"],
  message: string,
  symbol?: string
): void {
  DIAG.events.unshift({
    ts: nowMs(),
    category,
    level,
    symbol,
    message: String(message).slice(0, 300),
  });
  if (DIAG.events.length > 80) {
    DIAG.events.length = 80;
  }
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
export const SETTINGS_VER = 11;

export interface Settings {
  settings_ver: number;

  // Scanner (top 100 active coins -> best 30 shortlist)
  discovery_interval_hours: number;
  discovery_pool_size: number;
  priority_watchlist_size: number;
  reeval_interval_min: number;
  opportunity_ttl_min: number;
  enable_major: boolean;
  enable_altcoin: boolean;
  enable_meme: boolean;
  enable_ai: boolean;
  min_volume_usdt: number;
  max_spread_pct: number;
  max_active_signals: number;
  scan_interval_s: number;
  cooldown_minutes: number;
  breakeven_at_pct: number; // move SL to entry once price covered this % of the way to TP (0 = off)

  // EMA 9/15/200 strategy: 15M trend -> 5M pullback + rejection + break of structure
  min_score: number;
  min_rr: number;
  sl_atr_mult: number;
  max_sl_pct: number;
  min_atr_pct_15m: number;
  max_atr_pct_15m: number;
  max_funding_rate_pct: number;
  volume_mult_min: number;
  pullback_lookback: number;
  pullback_tol_atr: number;

  // Auto-trade
  auto_trade_enabled: boolean;
  users_auto_trade_enabled: boolean;
  testnet: boolean;
  leverage: number;
  sizing_by_margin: boolean;
  margin_usdt: number;
  risk_usdt: number;
  max_open_positions: number;
  daily_loss_limit_usdt: number;
  trigger_on_last_price: boolean;

  require_approval: boolean;
  [key: string]: unknown;
}

export const DEFAULTS: Settings = {
  settings_ver: SETTINGS_VER,

  discovery_interval_hours: 0.5,
  discovery_pool_size: 100,
  priority_watchlist_size: 30,
  reeval_interval_min: 15,
  opportunity_ttl_min: 120,
  enable_major: true,
  enable_altcoin: true,
  enable_meme: true,
  enable_ai: true,
  min_volume_usdt: 5_000_000,
  max_spread_pct: 0.08,
  max_active_signals: 3,
  scan_interval_s: 30,
  cooldown_minutes: 20,
  breakeven_at_pct: 70,

  min_score: 80,
  min_rr: 2.0,
  sl_atr_mult: 0.2,
  max_sl_pct: 2.0,
  min_atr_pct_15m: 0.20,
  max_atr_pct_15m: 3.0,
  max_funding_rate_pct: 0.05,
  volume_mult_min: 1.0,
  pullback_lookback: 6,
  pullback_tol_atr: 0.25,

  auto_trade_enabled: false,
  users_auto_trade_enabled: true,
  testnet: true,
  leverage: 5,
  sizing_by_margin: false,
  margin_usdt: 10.0,
  risk_usdt: 10.0,
  max_open_positions: 3,
  daily_loss_limit_usdt: 0.0,
  trigger_on_last_price: true,

  require_approval: true,
};

let cachedSettings: Settings | null = null;

export function getSettings(): Settings {
  if (cachedSettings) return { ...cachedSettings };
  const s: Settings = { ...DEFAULTS };
  const raw = loadJson<Record<string, unknown> | null>(F_SETTINGS, null);
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    // Only keys that still exist in DEFAULTS survive: settings of removed strategies are dropped.
    for (const k of Object.keys(DEFAULTS)) {
      if (k in raw) {
        s[k] = raw[k];
      }
    }
    const oldVer = Number(raw.settings_ver || 0);
    if (oldVer < SETTINGS_VER) {
      if (oldVer < 7) {
        // Single-strategy migration: move legacy strategy values to EMA Pullback defaults.
        Object.assign(s, {
          discovery_pool_size: DEFAULTS.discovery_pool_size,
          priority_watchlist_size: DEFAULTS.priority_watchlist_size,
          max_active_signals: DEFAULTS.max_active_signals,
          min_score: DEFAULTS.min_score,
          min_rr: DEFAULTS.min_rr,
          sl_atr_mult: DEFAULTS.sl_atr_mult,
          max_sl_pct: DEFAULTS.max_sl_pct,
          min_atr_pct_15m: DEFAULTS.min_atr_pct_15m,
          max_atr_pct_15m: DEFAULTS.max_atr_pct_15m,
          volume_mult_min: DEFAULTS.volume_mult_min,
        });
      } else if (oldVer < 8) {
        // Refine only values that still equal the old defaults; preserve admin customizations.
        if (Number(raw.max_sl_pct) === 3.0) s.max_sl_pct = DEFAULTS.max_sl_pct;
        if (Number(raw.min_score) === 75) s.min_score = DEFAULTS.min_score;
        if (Number(raw.max_active_signals) === 4) s.max_active_signals = DEFAULTS.max_active_signals;
        if (Number(raw.min_atr_pct_15m) === 0.15) s.min_atr_pct_15m = DEFAULTS.min_atr_pct_15m;
        if (Number(raw.pullback_tol_atr) === 0.35) s.pullback_tol_atr = DEFAULTS.pullback_tol_atr;
        if (Number(raw.discovery_interval_hours) === 4) s.discovery_interval_hours = DEFAULTS.discovery_interval_hours;
        // The previous default sized by fixed margin, which made wider stops risk more USDT.
        if (raw.sizing_by_margin === true) s.sizing_by_margin = false;
      }
      // Refresh the market universe twice as often, but preserve a non-default admin interval.
      // This migration runs for every older settings version, including versions that also
      // require the broader legacy migration above.
      if (oldVer < 9 && Number(raw.discovery_interval_hours) === 1) {
        s.discovery_interval_hours = DEFAULTS.discovery_interval_hours;
      }
      // EMA 9/15/200: pullback window, zone, SL buffer and volume now use the 5M timeframe.
      if (oldVer < 11) {
        Object.assign(s, {
          pullback_lookback: DEFAULTS.pullback_lookback,
          pullback_tol_atr: DEFAULTS.pullback_tol_atr,
          sl_atr_mult: DEFAULTS.sl_atr_mult,
          volume_mult_min: DEFAULTS.volume_mult_min,
        });
      }
      s.settings_ver = SETTINGS_VER;
      saveJson(F_SETTINGS, s);
    }
  }
  cachedSettings = { ...s };
  return { ...s };
}

const _VALIDATORS: Record<string, ["int" | "float", number, number]> = {
  discovery_interval_hours: ["float", 0.25, 24],
  discovery_pool_size: ["int", 10, 150],
  priority_watchlist_size: ["int", 3, 50],
  reeval_interval_min: ["int", 5, 120],
  opportunity_ttl_min: ["int", 15, 720],
  min_volume_usdt: ["float", 0, 1_000_000_000],
  max_spread_pct: ["float", 0.01, 1.0],
  max_active_signals: ["int", 1, 10],
  scan_interval_s: ["int", 10, 600],
  cooldown_minutes: ["int", 0, 240],
  breakeven_at_pct: ["float", 0, 95],
  min_score: ["float", 0, 100],
  min_rr: ["float", 1, 10],
  sl_atr_mult: ["float", 0.05, 3],
  max_sl_pct: ["float", 0.2, 20],
  min_atr_pct_15m: ["float", 0, 5],
  max_atr_pct_15m: ["float", 0.1, 20],
  max_funding_rate_pct: ["float", 0.01, 1.0],
  volume_mult_min: ["float", 0, 10],
  pullback_lookback: ["int", 2, 12],
  pullback_tol_atr: ["float", 0.05, 2],
  leverage: ["int", 1, 50],
  risk_usdt: ["float", 1, 100_000],
  margin_usdt: ["float", 1, 1_000_000],
  max_open_positions: ["int", 1, 10],
  daily_loss_limit_usdt: ["float", 0, 1_000_000],
};

const _BOOL_KEYS = new Set([
  "auto_trade_enabled",
  "users_auto_trade_enabled",
  "testnet",
  "require_approval",
  "enable_major",
  "enable_altcoin",
  "enable_meme",
  "enable_ai",
  "sizing_by_margin",
  "trigger_on_last_price",
]);

export function setSettings(patch: unknown): [Settings, string[]] {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    return [getSettings(), ["invalid payload"]];
  }
  const errors: string[] = [];
  const s = getSettings();
  for (const [k, rawVal] of Object.entries(patch as Record<string, unknown>)) {
    if (!(k in DEFAULTS)) continue;
    const rule = _VALIDATORS[k];
    if (rule) {
      const [typ, lo, hi] = rule;
      const num = typeof rawVal === "boolean" ? NaN : Number(rawVal);
      if (!Number.isFinite(num)) {
        errors.push(`${k}: invalid number`);
        continue;
      }
      const v = typ === "int" ? Math.trunc(num) : num;
      if (v < lo || v > hi) {
        errors.push(`${k}: must be between ${lo} and ${hi}`);
        continue;
      }
      s[k] = v;
    } else if (_BOOL_KEYS.has(k)) {
      s[k] = Boolean(rawVal);
    } else {
      s[k] = rawVal;
    }
  }
  if (Number(s.priority_watchlist_size) > Number(s.discovery_pool_size)) {
    errors.push("priority_watchlist_size must not exceed discovery_pool_size");
  }
  if (Number(s.min_atr_pct_15m) >= Number(s.max_atr_pct_15m)) {
    errors.push("min_atr_pct_15m must be below max_atr_pct_15m");
  }
  if (!errors.length) {
    cachedSettings = { ...s };
    saveJson(F_SETTINGS, s);
    emitUpdate("settings");
  }
  return [getSettings(), errors];
}
// ---------------------------------------------------------------------------
// Binance Futures Client
// ---------------------------------------------------------------------------
export class BinanceError extends Error {
  code: number | null;
  msg: string;
  status: number;
  ambiguous: boolean;

  constructor(
    method: string,
    reqPath: string,
    opts: { code?: number | null; msg?: string; status?: number; ambiguous?: boolean } = {}
  ) {
    const code = opts.code ?? null;
    const msg = opts.msg ?? "";
    const status = opts.status ?? 0;
    super(`Binance ${method} ${reqPath} -> ${code !== null ? code : status}: ${msg}`);
    this.name = "BinanceError";
    this.code = code;
    this.msg = msg;
    this.status = status;
    this.ambiguous = Boolean(opts.ambiguous);
  }
}

const WEIGHT_SOFT_LIMIT = 2000; // Binance futures IP limit is 2400 request weight per minute

export class BinanceFuturesClient {
  static MAINNET = "https://fapi.binance.com";
  static TESTNET = "https://testnet.binancefuture.com";

  testnet: boolean;
  base: string;
  apiKey: string;
  apiSecret: string;
  private _timeOff = 0;
  private _timeSynced = false;

  constructor(testnet = true, creds?: { key: string; secret: string }) {
    this.testnet = testnet;
    this.base = testnet ? BinanceFuturesClient.TESTNET : BinanceFuturesClient.MAINNET;
    if (creds) {
      this.apiKey = creds.key;
      this.apiSecret = creds.secret;
    } else {
      this.apiKey = testnet ? BINANCE_TESTNET_API_KEY : BINANCE_API_KEY;
      this.apiSecret = testnet ? BINANCE_TESTNET_API_SECRET : BINANCE_API_SECRET;
    }
  }

  hasKeys(): boolean {
    return Boolean(this.apiKey && this.apiSecret);
  }

  private _sign(params: Record<string, unknown>): string {
    const query = Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
      .join("&");
    const sig = crypto.createHmac("sha256", this.apiSecret).update(query).digest("hex");
    return `${query}&signature=${sig}`;
  }

  private async _syncTime(): Promise<void> {
    const res = await fetch(`${this.base}/fapi/v1/time`, {
      headers: { "User-Agent": "BaraxBot/2.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = await res.text();
    let data: { serverTime?: number };
    try {
      data = JSON.parse(raw) as { serverTime?: number };
    } catch {
      throw new Error("Non-JSON response from /fapi/v1/time");
    }
    this._timeOff = Number(data.serverTime) - nowMs();
    this._timeSynced = true;
  }

  /** Per-host block after a 418/429: no request is sent until it expires (retrying extends an IP ban). */
  static readonly _blockedUntil = new Map<string, number>();
  static _blockNoticeTs = 0;

  static rateLimitedUntil(testnet = false): number {
    const host = new URL(testnet ? BinanceFuturesClient.TESTNET : BinanceFuturesClient.MAINNET).host;
    return BinanceFuturesClient._blockedUntil.get(host) ?? 0;
  }

  private _block(untilMs: number, why: string): void {
    const host = new URL(this.base).host;
    const prev = BinanceFuturesClient._blockedUntil.get(host) ?? 0;
    if (untilMs <= prev) return;
    BinanceFuturesClient._blockedUntil.set(host, untilMs);
    const secs = Math.round((untilMs - Date.now()) / 1000);
    log.warning(`Binance ${why} on ${host}: pausing all requests for ${secs}s`);
    recordDiagnostic("binance", "error", `${why}: requests paused ${secs}s`);
  }

  async request<T = any>(
    method: string,
    reqPath: string,
    params: Record<string, unknown> = {},
    opts: { signed?: boolean; timeout?: number; retries?: number } = {}
  ): Promise<T> {
    const signed = Boolean(opts.signed);
    const timeout = (opts.timeout ?? 10) * 1000;
    const retries = opts.retries ?? 2;

    const cleanParams: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) cleanParams[k] = v;
    }

    const headers: Record<string, string> = { "User-Agent": "BaraxBot/2.0" };
    if (this.apiKey) headers["X-MBX-APIKEY"] = this.apiKey;
    const baseUrl = this.base + reqPath;
    const host = new URL(this.base).host;
    const blockedUntil = BinanceFuturesClient._blockedUntil.get(host) ?? 0;
    if (Date.now() < blockedUntil) {
      throw new BinanceError(method, reqPath, {
        status: 429,
        msg: `rate limited, paused until ${new Date(blockedUntil).toISOString()}`,
      });
    }

    if (signed) {
      if (!this.hasKeys()) {
        throw new BinanceError(method, reqPath, { msg: "API key/secret missing" });
      }
      if (!this._timeSynced) {
        try {
          await this._syncTime();
        } catch {
          // Best-effort initial sync
        }
      }
    }

    let lastExc: BinanceError | null = null;
    let resynced = false;
    let attempt = 0;

    while (attempt <= retries) {
      let resp: Response;
      try {
        let fullUrl = baseUrl;
        if (signed) {
          const p = { ...cleanParams, timestamp: nowMs() + this._timeOff, recvWindow: 10000 };
          fullUrl = `${baseUrl}?${this._sign(p)}`;
        } else {
          const qs = Object.entries(cleanParams)
            .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
            .join("&");
          if (qs) fullUrl = `${baseUrl}?${qs}`;
        }
        resp = await fetch(fullUrl, {
          method,
          headers,
          signal: AbortSignal.timeout(timeout),
        });
      } catch (e: unknown) {
        const name = e instanceof Error ? e.name : "Error";
        lastExc = new BinanceError(method, reqPath, {
          msg: `network error (${name})`,
          ambiguous: true,
        });
        attempt += 1;
        await sleep(500 * attempt);
        continue;
      }

      const text = await resp.text();
      const used = Number(resp.headers.get("x-mbx-used-weight-1m") || "0");
      if (used >= WEIGHT_SOFT_LIMIT) {
        // Close to the 2400/min IP limit: wait for the next minute window instead of getting banned
        this._block(Math.ceil((Date.now() + 1) / 60_000) * 60_000 + 1000, `request weight ${used}/min`);
      }
      if (resp.status === 200) {
        try {
          return JSON.parse(text) as T;
        } catch {
          throw new BinanceError(method, reqPath, {
            status: 200,
            msg: "invalid JSON response",
            ambiguous: true,
          });
        }
      }

      let j: Record<string, unknown> | null = null;
      try {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          j = parsed as Record<string, unknown>;
        }
      } catch {
        j = null;
      }

      const code = j && typeof j.code === "number" ? j.code : null;
      const msg = (j && typeof j.msg === "string" ? j.msg : null) || text.slice(0, 160);
      const isRateLimit = resp.status === 429 || resp.status === 418 || code === -1003;
      const transient = isRateLimit || resp.status >= 500;
      const err = new BinanceError(method, reqPath, {
        code,
        msg,
        status: resp.status,
        ambiguous: resp.status >= 500,
      });

      if (code === -1021 && signed && !resynced) {
        resynced = true;
        try {
          await this._syncTime();
        } catch {
          throw err;
        }
        continue;
      }

      if (isRateLimit) {
        // Never retry a rate limit: block the whole host until Binance allows requests again
        const banMatch = /banned until (\d{12,})/i.exec(msg);
        const retryAfterSec = Number(resp.headers.get("retry-after") || "0");
        const until = banMatch
          ? Number(banMatch[1]) + 5_000
          : Date.now() + (retryAfterSec > 0 ? retryAfterSec * 1000 : resp.status === 418 ? 120_000 : 30_000);
        this._block(until, resp.status === 418 || banMatch ? "IP banned (418)" : `rate limit (${resp.status})`);
        throw err;
      }
      if (transient) {
        lastExc = err;
        attempt += 1;
        await sleep(1500 * attempt);
        continue;
      }

      throw err;
    }

    throw lastExc || new BinanceError(method, reqPath, { msg: "request failed" });
  }

  exchangeInfo() {
    return this.request<any>("GET", "/fapi/v1/exchangeInfo");
  }

  klines(symbol: string, interval: string, limit = 150) {
    return this.request<any[]>("GET", "/fapi/v1/klines", { symbol, interval, limit });
  }

  ticker24hr(symbol?: string) {
    return this.request<any>("GET", "/fapi/v1/ticker/24hr", symbol ? { symbol } : {});
  }

  bookTickers() {
    return this.request<any[]>("GET", "/fapi/v1/ticker/bookTicker");
  }

  markPrice(symbol?: string) {
    return this.request<any>("GET", "/fapi/v1/premiumIndex", symbol ? { symbol } : {});
  }

  accountBalance() {
    return this.request<any[]>("GET", "/fapi/v2/balance", {}, { signed: true });
  }

  setLeverage(symbol: string, leverage: number) {
    return this.request<any>("POST", "/fapi/v1/leverage", { symbol, leverage }, { signed: true });
  }

  newOrder(params: Record<string, unknown>) {
    return this.request<any>("POST", "/fapi/v1/order", params, { signed: true, retries: 0 });
  }

  cancelOrder(symbol: string, orderId: unknown) {
    return this.request<any>("DELETE", "/fapi/v1/order", { symbol, orderId }, { signed: true });
  }

  getOrder(symbol: string, orderId: unknown) {
    return this.request<any>("GET", "/fapi/v1/order", { symbol, orderId }, { signed: true });
  }

  newAlgoOrder(params: Record<string, unknown>) {
    return this.request<any>(
      "POST",
      "/fapi/v1/algoOrder",
      { algoType: "CONDITIONAL", ...params },
      { signed: true, retries: 0 }
    );
  }

  getAlgoOrder(algoId: unknown) {
    return this.request<any>("GET", "/fapi/v1/algoOrder", { algoId }, { signed: true });
  }

  cancelAlgoOrder(algoId: unknown) {
    return this.request<any>("DELETE", "/fapi/v1/algoOrder", { algoId }, { signed: true });
  }

  cancelAllAlgoOrders(symbol: string) {
    return this.request<any>("DELETE", "/fapi/v1/algoOpenOrders", { symbol }, { signed: true });
  }

  positionRisk(symbol?: string) {
    return this.request<any>("GET", "/fapi/v2/positionRisk", symbol ? { symbol } : {}, { signed: true });
  }

  async positionMode(): Promise<boolean> {
    const r = await this.request<any>("GET", "/fapi/v1/positionSide/dual", {}, { signed: true });
    return r && typeof r === "object" ? Boolean(r.dualSidePosition) : false;
  }

  setMarginType(symbol: string, marginType = "ISOLATED") {
    return this.request<any>(
      "POST",
      "/fapi/v1/marginType",
      { symbol, marginType },
      { signed: true, retries: 0 }
    );
  }
}

export function getClient(): BinanceFuturesClient {
  const s = getSettings();
  return new BinanceFuturesClient(Boolean(s.testnet ?? true));
}

export const MARKET = new BinanceFuturesClient(false);

// ---------------------------------------------------------------------------
// Coin Classification & Market Data
// ---------------------------------------------------------------------------
const _LEVERAGED_SUFFIXES = ["UPUSDT", "DOWNUSDT", "BULLUSDT", "BEARUSDT"];
const _STABLE_BASES = new Set(["USDC", "FDUSD", "TUSD", "DAI", "USDP", "BUSD", "EUR"]);

const MAJOR_BASES = new Set(["BTC", "ETH", "BNB", "SOL", "XRP"]);
const MEME_BASES = new Set([
  "DOGE", "SHIB", "PEPE", "WIF", "BONK", "FLOKI", "BOME", "MEME",
  "TURBO", "NEIRO", "POPCAT", "MEW", "BRETT", "MOG", "PONKE", "MYRO",
  "1000SATS", "1000SHIB", "1000PEPE", "1000FLOKI", "1000BONK",
  "1000XEC", "1000CHEEMS", "ACT", "PNUT", "GOAT", "TRUMP", "FARTCOIN",
]);
const AI_BASES = new Set([
  "TAO", "FET", "RENDER", "RNDR", "VIRTUAL", "ARKM", "WLD", "AI",
  "AIXBT", "AI16Z", "COOKIE", "AIOT", "ROBO", "AVAAI", "KAITO",
  "GRIFFAIN", "GOAT", "OLAS", "NMR", "PHB", "CTXC", "IO",
]);
const EXCLUDED_NON_TARGET_BASES = new Set([
  "UNI", "AAVE", "CRV", "JUP", "KAVA", "LISTA", "SSV", "LDO", "PENDLE",
  "RUNE", "DYDX", "SNX", "COMP", "MKR", "ENA", "EIGEN", "CAKE", "1INCH",
  "SUSHI", "BAL", "GMX", "RAY", "JTO", "RPL", "FXS", "CVX", "YFI",
  "BLUR", "EVAA", "MMT", "VELVET", "BULLA", "WLFI",
  "PORTAL", "ACE", "BIGTIME", "GALA", "SAND", "MANA", "IMX", "ILV",
  "MAGIC", "PIXEL", "YGG", "SUPER", "RONIN", "ALICE", "AXS", "BEAMX",
  "ONDO", "CFG", "POLYX", "OM", "XDC", "CPOOL", "GFI", "CHEX", "PROPC",
]);

export function classifyBaseAsset(base: string): "Major" | "Meme" | "AI" | "Altcoin" | null {
  const b = String(base || "").toUpperCase();
  if (MAJOR_BASES.has(b)) return "Major";
  if (MEME_BASES.has(b)) return "Meme";
  if (AI_BASES.has(b)) return "AI";
  if (EXCLUDED_NON_TARGET_BASES.has(b)) return null;
  return "Altcoin";
}

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const _UNIVERSE_CACHE = { ts: 0, symbols: new Set<string>() };
const _KLINE_CACHE = new Map<string, { ts: number; candles: Candle[]; ws?: boolean }>();
const _KLINE_TTL: Record<string, number> = { "1m": 15, "5m": 45, "15m": 120, "1h": 300, "4h": 600, "1d": 1800 };
export const _INTERVAL_MS: Record<string, number> = { "1m": 60_000, "5m": 300_000, "15m": 900_000, "1h": 3_600_000, "4h": 14_400_000, "1d": 86_400_000 };

export async function universeSymbols(force = false): Promise<Set<string>> {
  const nowSec = Date.now() / 1000;
  if (!force && nowSec - _UNIVERSE_CACHE.ts < 300 && _UNIVERSE_CACHE.symbols.size > 0) {
    return _UNIVERSE_CACHE.symbols;
  }
  try {
    const info = await MARKET.exchangeInfo();
    const out = new Set<string>();
    for (const s of info.symbols || []) {
      const sym = String(s.symbol || "");
      if (
        s.status === "TRADING" &&
        s.contractType === "PERPETUAL" &&
        s.quoteAsset === "USDT" &&
        !_STABLE_BASES.has(s.baseAsset) &&
        !_LEVERAGED_SUFFIXES.some((sfx) => sym.endsWith(sfx))
      ) {
        out.add(sym);
      }
    }
    if (out.size > 0) {
      _UNIVERSE_CACHE.symbols = out;
      _UNIVERSE_CACHE.ts = nowSec;
    }
    return _UNIVERSE_CACHE.symbols.size > 0 ? _UNIVERSE_CACHE.symbols : out;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log.warning("universe_symbols:", msg);
    recordDiagnostic("scanner", "error", `exchangeInfo failed: ${msg}`);
    return _UNIVERSE_CACHE.symbols;
  }
}

export async function fetchKlines(symbol: string, interval: string, limit = 150): Promise<Candle[]> {
  const key = `${symbol}:${interval}`;
  const ttl = _KLINE_TTL[interval] ?? 60;
  const nowSec = Date.now() / 1000;
  const cached = _KLINE_CACHE.get(key);
  // WebSocket-fed cache: valid while the stream is up and already holds the latest closed candle
  if (cached?.ws && WS.connected && WS.subs.has(`${symbol.toLowerCase()}@kline_${interval}`) && cached.candles.length >= limit) {
    const ivMs = _INTERVAL_MS[interval] ?? 60_000;
    const latestClosed = Math.floor(Date.now() / ivMs) * ivMs - ivMs;
    const lastT = cached.candles[cached.candles.length - 1].time;
    if (lastT >= latestClosed) return cached.candles.slice(-limit);
    if (Date.now() - (latestClosed + ivMs) < 4_000 && (await _awaitWsKline(key, latestClosed))) {
      return _KLINE_CACHE.get(key)!.candles.slice(-limit);
    }
  }
  if (cached && !cached.ws && nowSec - cached.ts < ttl && cached.candles.length >= limit) {
    // A candle that was still forming when cached must not be reused once it has closed
    const lastC = cached.candles[cached.candles.length - 1];
    const closeAt = lastC ? lastC.time + (_INTERVAL_MS[interval] ?? 60_000) : 0;
    const closedSinceFetch = Boolean(lastC) && cached.ts * 1000 < closeAt && Date.now() >= closeAt;
    if (!closedSinceFetch) return cached.candles.slice(-limit);
  }
  const raw = await MARKET.klines(symbol, interval, Math.max(limit, 120));
  const candles: Candle[] = raw.map((row: any[]) => ({
    time: Number(row[0]),
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[5]),
  }));
  _KLINE_CACHE.set(key, { ts: nowSec, candles });
  return candles.slice(-limit);
}

export async function closedCandles(symbol: string, interval: string, limit = 150): Promise<Candle[]> {
  const k = await fetchKlines(symbol, interval, limit + 1);
  if (k.length <= 1) return k;
  const intervalMs = _INTERVAL_MS[interval] ?? 300_000;
  const last = k[k.length - 1];
  // Only drop the trailing candle if it is still forming (no look-ahead)
  if (nowMs() < last.time + intervalMs) {
    return k.slice(0, -1);
  }
  return k;
}

// ---------------------------------------------------------------------------
// Binance WebSocket market data (does not count against the REST request weight)
//   !ticker@arr          24h tickers of every symbol      -> tickersCached / getBtc / watchlist
//   !markPrice@arr@1s    mark price + funding every 1s    -> allMarkPricesCached / signals
//   <sym>@kline_5m/15m   closed candles of the scan pool  -> closedCandles (REST only for the first seed)
//   <sym>@kline_1m       open-signal symbols               -> SL/TP wick checks
// REST stays as the fallback whenever the stream is down or stale.
// ---------------------------------------------------------------------------
interface WsLike {
  readyState: number;
  send(data: string): void;
  close(): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

const WS_URL = process.env.BINANCE_WS_URL || "wss://fstream.binance.com/stream";
const WS_FRESH_MS = 5_000;
const WS_KLINE_KEEP = 500;

export const WS = {
  sock: null as WsLike | null,
  connected: false,
  started: false,
  lastMsg: 0,
  tickerTs: 0,
  markTs: 0,
  reconnects: 0,
  tickers: new Map<string, any>(),
  marks: new Map<string, { markPrice: number; fundingRate: number }>(),
  m1: new Map<string, Map<number, { high: number; low: number }>>(),
  subs: new Set<string>(),
  nextId: 1,
};

export function wsTickersFresh(): boolean {
  return WS.connected && Date.now() - WS.tickerTs < WS_FRESH_MS && WS.tickers.size > 50;
}
export function wsMarksFresh(): boolean {
  return WS.connected && Date.now() - WS.markTs < WS_FRESH_MS && WS.marks.size > 50;
}

/** Live mark price from the stream, or null when the stream is stale. */
export function wsMark(symbol: string): number | null {
  if (!wsMarksFresh()) return null;
  const m = WS.marks.get(symbol)?.markPrice;
  return m && m > 0 ? m : null;
}

function _wsOnKline(k: any): void {
  const sym = String(k.s || "");
  const iv = String(k.i || "");
  const t = Number(k.t);
  const c: Candle = {
    time: t,
    open: Number(k.o),
    high: Number(k.h),
    low: Number(k.l),
    close: Number(k.c),
    volume: Number(k.v),
  };
  if (iv === "1m") {
    let m = WS.m1.get(sym);
    if (!m) WS.m1.set(sym, (m = new Map()));
    m.set(t, { high: c.high, low: c.low });
    if (m.size > 180) for (const key of [...m.keys()].sort((a, b) => a - b).slice(0, m.size - 180)) m.delete(key);
    return;
  }
  if (!k.x) return; // only closed candles go into the scan cache
  const key = `${sym}:${iv}`;
  const entry = _KLINE_CACHE.get(key);
  if (!entry || !entry.candles.length) return; // seeded by REST on first use
  const ivMs = _INTERVAL_MS[iv] ?? 300_000;
  const candles = entry.candles.filter((x) => x.time < t); // drop the forming candle from the REST seed
  const last = candles[candles.length - 1];
  if (!last || last.time !== t - ivMs) {
    _KLINE_CACHE.delete(key); // gap: let REST reseed
    return;
  }
  candles.push(c);
  if (candles.length > WS_KLINE_KEEP) candles.splice(0, candles.length - WS_KLINE_KEEP);
  _KLINE_CACHE.set(key, { ts: Date.now() / 1000, candles, ws: true });
}

function _wsOnMessage(raw: unknown): void {
  WS.lastMsg = Date.now();
  let msg: any;
  try {
    msg = JSON.parse(typeof raw === "string" ? raw : String(raw));
  } catch {
    return;
  }
  const stream = String(msg?.stream || "");
  const data = msg?.data;
  if (!data) return;
  if (stream === "!ticker@arr" && Array.isArray(data)) {
    for (const t of data) {
      const sym = String(t.s || "");
      if (!sym) continue;
      const prev = WS.tickers.get(sym) || { symbol: sym };
      WS.tickers.set(sym, {
        ...prev,
        symbol: sym,
        lastPrice: t.c,
        openPrice: t.o,
        highPrice: t.h,
        lowPrice: t.l,
        volume: t.v,
        quoteVolume: t.q,
        priceChange: t.p,
        priceChangePercent: t.P,
        weightedAvgPrice: t.w,
        count: t.n,
        closeTime: t.C,
      });
    }
    WS.tickerTs = Date.now();
  } else if (stream.startsWith("!markPrice@arr") && Array.isArray(data)) {
    for (const r of data) {
      if (!r?.s) continue;
      WS.marks.set(String(r.s), { markPrice: Number(r.p || 0), fundingRate: Number(r.r || 0) });
    }
    WS.markTs = Date.now();
  } else if (data.e === "kline" && data.k) {
    _wsOnKline(data.k);
  }
}

async function _wsSend(method: "SUBSCRIBE" | "UNSUBSCRIBE", params: string[]): Promise<void> {
  for (let i = 0; i < params.length; i += 50) {
    const sock = WS.sock;
    if (!sock || !WS.connected) return;
    try {
      sock.send(JSON.stringify({ method, params: params.slice(i, i + 50), id: WS.nextId++ }));
    } catch {
      return;
    }
    await sleep(300); // Binance allows 10 incoming messages per second
  }
}

/** Keep kline subscriptions in sync with the scan pool (5m/15m) and open signals (1m). */
export async function syncMarketStreams(): Promise<void> {
  const want = new Set<string>();
  for (const c of DISCOVERY_STATE.pool) {
    const s = c.symbol.toLowerCase();
    want.add(`${s}@kline_5m`);
    want.add(`${s}@kline_15m`);
  }
  for (const s of openSignals()) want.add(`${s.symbol.toLowerCase()}@kline_1m`);
  if (!WS.connected) return;
  const add = [...want].filter((x) => !WS.subs.has(x));
  const del = [...WS.subs].filter((x) => !want.has(x));
  for (const x of add) WS.subs.add(x);
  for (const x of del) WS.subs.delete(x);
  if (del.length) await _wsSend("UNSUBSCRIBE", del);
  if (add.length) await _wsSend("SUBSCRIBE", add);
}

function _wsConnect(): void {
  const Ctor = (globalThis as any).WebSocket;
  if (typeof Ctor !== "function") {
    log.warning("[WS] WebSocket not available in this Node version; using REST only");
    return;
  }
  let sock: WsLike;
  try {
    sock = new Ctor(`${WS_URL}?streams=!ticker@arr/!markPrice@arr@1s`) as WsLike;
  } catch (e) {
    log.warning("[WS] connect failed:", e instanceof Error ? e.message : e);
    setTimeout(_wsConnect, 15_000);
    return;
  }
  WS.sock = sock;
  sock.onopen = () => {
    WS.connected = true;
    WS.lastMsg = Date.now();
    WS.subs.clear();
    log.info(`[WS] connected to Binance market stream${WS.reconnects ? ` (reconnect #${WS.reconnects})` : ""}`);
    void syncMarketStreams();
  };
  sock.onmessage = (ev) => _wsOnMessage(ev.data);
  sock.onerror = () => {
    // onclose follows and schedules the reconnect
  };
  sock.onclose = () => {
    const was = WS.connected;
    WS.connected = false;
    WS.sock = null;
    WS.subs.clear();
    WS.reconnects += 1;
    const delay = Math.min(60_000, 3_000 * Math.min(WS.reconnects, 20));
    if (was) log.warning(`[WS] disconnected; reconnecting in ${Math.round(delay / 1000)}s (REST fallback meanwhile)`);
    setTimeout(_wsConnect, delay);
  };
}

/** Start the market stream once; a watchdog reconnects a silent socket and keeps subscriptions in sync. */
export function startMarketStream(): void {
  if (WS.started) return;
  WS.started = true;
  _wsConnect();
  setInterval(() => {
    if (WS.connected && Date.now() - WS.lastMsg > 30_000) {
      log.warning("[WS] no data for 30s; reconnecting");
      try {
        WS.sock?.close();
      } catch {
        // ignore
      }
    }
    if (WS.connected) void syncMarketStreams();
    if (WS.reconnects > 0 && WS.connected) WS.reconnects = 0;
  }, 15_000);
}

/** After a candle closes, wait briefly for the stream to deliver it instead of paying a REST request. */
async function _awaitWsKline(key: string, expectTime: number): Promise<boolean> {
  for (let i = 0; i < 12; i++) {
    const e = _KLINE_CACHE.get(key);
    if (e?.ws && e.candles[e.candles.length - 1]?.time >= expectTime) return true;
    if (!WS.connected) return false;
    await sleep(250);
  }
  return false;
}

// ---------------------------------------------------------------------------
// Accurate Technical Indicators (SMA-seeded EMA, Wilder's ATR/RSI/ADX, VWAP, MACD)
// ---------------------------------------------------------------------------
export function emaSeries(values: number[], period: number): number[] {
  if (!values.length) return [];
  if (values.length < period) {
    const k = 2.0 / (period + 1);
    const out = [values[0]];
    for (let i = 1; i < values.length; i++) out.push(values[i] * k + out[out.length - 1] * (1 - k));
    return out;
  }
  const sma = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  const k = 2.0 / (period + 1);
  const out = new Array<number>(values.length);
  for (let i = 0; i < period - 1; i++) out[i] = values[i];
  out[period - 1] = sma;
  for (let i = period; i < values.length; i++) {
    out[i] = values[i] * k + out[i - 1] * (1 - k);
  }
  return out;
}

export function ema(values: number[], period: number): number {
  const s = emaSeries(values, period);
  return s.length ? s[s.length - 1] : 0.0;
}

export function atr(candles: Candle[], period = 14): number {
  if (candles.length < 2) return 0.0;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const h = candles[i].high;
    const l = candles[i].low;
    const pc = candles[i - 1].close;
    trs.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
  }
  if (trs.length <= period) {
    return trs.length ? trs.reduce((a, b) => a + b, 0) / trs.length : 0.0;
  }
  // Wilder's RMA smoothing
  let rma = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < trs.length; i++) {
    rma = (rma * (period - 1) + trs[i]) / period;
  }
  return rma;
}

export function rsi(values: number[], period = 14): number {
  if (values.length < period + 1) return 50.0;
  const gains: number[] = [];
  const losses: number[] = [];
  for (let i = 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    gains.push(Math.max(d, 0.0));
    losses.push(Math.max(-d, 0.0));
  }
  // Wilder's smoothed RSI
  let avgGain = gains.slice(0, period).reduce((a, b) => a + b, 0) / period;
  let avgLoss = losses.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < gains.length; i++) {
    avgGain = (avgGain * (period - 1) + gains[i]) / period;
    avgLoss = (avgLoss * (period - 1) + losses[i]) / period;
  }
  if (avgGain === 0 && avgLoss === 0) return 50.0;
  if (avgLoss === 0) return 100.0;
  const rs = avgGain / avgLoss;
  return 100.0 - 100.0 / (1 + rs);
}

export function volumeSma(candles: Candle[], period: number): number {
  // Average volume of the `period` candles BEFORE the last one, so the signal candle never inflates its own baseline
  if (candles.length < period + 1) return 0;
  let sum = 0;
  for (let i = candles.length - 1 - period; i < candles.length - 1; i++) sum += candles[i].volume;
  return sum / period;
}

export function hasGap(candles: Candle[], intervalMs: number, tail = 60): boolean {
  const from = Math.max(1, candles.length - tail);
  for (let i = from; i < candles.length; i++) {
    if (candles[i].time - candles[i - 1].time !== intervalMs) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// EMA 9 / 15 / 200 PULLBACK STRATEGY
//   15M  trend direction: price vs EMA200 and EMA9 vs EMA15
//   5M   pullback into the EMA 9/15 zone -> rejection pattern (signal candle)
//        -> a later 5M candle CLOSES beyond the signal candle high/low and the
//           last minor swing (break of structure) -> entry
//   SL   beyond the pullback swing, TP >= min_rr (1:2)
// ---------------------------------------------------------------------------
export const STRATEGY = {
  id: "EMA_9_15_200",
  label: "EMA 9/15/200 Pullback",
  ema: { fast: 9, mid: 15, trend: 200 },
  rsiPeriod: 14,
  atrPeriod: 14,
  volSmaPeriod: 20,
} as const;

export type Frame = "15m" | "5m";
export const BARS_NEEDED: Record<Frame, number> = { "15m": 230, "5m": 60 };
export const FETCH_LIMIT: Record<Frame, number> = { "15m": 300, "5m": 100 };

const MAX_RUN_BARS = 30; // longest pullback episode tracked (5M candles)
const BOS_BARS = 3; // minor structure = extreme of the last N candles before the entry candle
const MIN_RISK_ATR = 0.6; // a stop tighter than this (x 5M ATR) is noise, the stop is widened
const MIN_RISK_PCT = 0.2; // stop never closer than this % (fees + spread)
const CHASE_ATR = 0.8; // entry close may not be further than this (x 5M ATR) from the 5M EMA9 (was 1.5: entries came after the move)
const CHOP_BARS = 20; // look-back (5M candles) for EMA9/15 crossovers
const CHOP_MAX_CROSSES = 2; // this many EMA9/15 crossovers in CHOP_BARS = sideways chop, no trend to pull back into
const MIN_BODY_RATIO = 0.4;
const MIN_CLOSE_LOCATION = 0.6;

export type Dir = "LONG" | "SHORT";
export type Bias = Dir | "NEUTRAL";
export type EntryPattern = "EMA_REJECTION" | "ENGULFING" | "PIN_BAR" | "INSIDE_BAR" | "MOMENTUM";

export const PATTERN_WEIGHT: Record<EntryPattern, number> = {
  EMA_REJECTION: 1.0,
  ENGULFING: 1.0,
  PIN_BAR: 0.95,
  MOMENTUM: 0.9,
  INSIDE_BAR: 0.85,
};

const round1 = (n: number): number => Math.round(n * 10) / 10;
const clamp01 = (n: number): number => Math.max(0, Math.min(1, n));

export interface TrendResult {
  bias: Bias;
  strength: number; // 0..1
  price: number;
  ema9: number;
  ema15: number;
  ema200: number;
  atr: number;
  atrPct: number;
  rsi: number;
  reason?: string;
}

/** 15M trend: LONG = close > EMA200 and EMA9 > EMA15; SHORT = close < EMA200 and EMA9 < EMA15. */
export function trend15m(c15: Candle[]): TrendResult {
  const empty: TrendResult = {
    bias: "NEUTRAL", strength: 0, price: 0, ema9: 0, ema15: 0, ema200: 0, atr: 0, atrPct: 0, rsi: 50,
    reason: "insufficient 15M data",
  };
  if (c15.length < BARS_NEEDED["15m"]) return empty;
  const E = STRATEGY.ema;
  const closes = c15.map((x) => x.close);
  const e9 = emaSeries(closes, E.fast);
  const e15 = emaSeries(closes, E.mid);
  const e200 = emaSeries(closes, E.trend);
  const n = closes.length - 1;
  const price = closes[n];
  const a = atr(c15, STRATEGY.atrPeriod);
  if (!(a > 0) || !(price > 0)) return empty;
  const base = {
    price, ema9: e9[n], ema15: e15[n], ema200: e200[n], atr: a, atrPct: (a / price) * 100,
    rsi: rsi(closes, STRATEGY.rsiPeriod),
  };
  let bias: Bias = "NEUTRAL";
  if (price > e200[n] && e9[n] > e15[n]) bias = "LONG";
  else if (price < e200[n] && e9[n] < e15[n]) bias = "SHORT";
  if (bias === "NEUTRAL") {
    const side = price > e200[n] ? "above" : "below";
    return { ...base, bias, strength: 0, reason: `15M trend not aligned (price ${side} EMA200, EMA9/15 disagree)` };
  }
  const long = bias === "LONG";
  const slope = e200[n] - e200[Math.max(0, n - 10)];
  const slopeOk = long ? slope > 0 : slope < 0;
  const strength =
    0.5 * clamp01(Math.abs(price - e200[n]) / (2 * a)) +
    0.3 * clamp01(Math.abs(e9[n] - e15[n]) / (0.5 * a)) +
    0.2 * (slopeOk ? 1 : 0);
  return { ...base, bias, strength };
}

export type SetupStage = "none" | "pullback" | "pattern" | "confirmed";

export interface Setup5mResult {
  ok: boolean;
  stage: SetupStage;
  reason?: "no_data" | "no_pullback" | "structure_broken" | "no_pattern" | "no_break" | "candle" | "volume" | "extended" | "chop";
  pattern?: EntryPattern;
  patternQ: number; // 0..1
  price: number; // last closed 5M close
  ema9: number;
  ema15: number;
  atr: number; // 5M ATR
  rsi: number; // 5M RSI
  zoneLevel: number; // EMA zone edge price pulls back to (max EMA for LONG, min EMA for SHORT)
  distAtr: number; // distance from the zone (ATR units, 0 = inside)
  proxPct: number; // same distance in % of price
  breakLevel?: number; // level a 5M close must break (signal candle high/low + minor structure)
  start?: number; // open time of the first candle of the pullback episode (pullback id)
  extreme?: number; // pullback low (LONG) / high (SHORT) up to the entry candle
  touchAtr?: number; // deepest approach to EMA15 (ATR units; 0 = touched EMA15 exactly)
  barTs: number;
  volRatio: number;
  bodyRatio: number;
  closeLoc: number;
}

interface PatternHit {
  pattern: EntryPattern;
  q: number;
}

/**
 * Rejection pattern on candle s (the signal candle), in the trade direction.
 * Priority: Engulfing > Pin bar > EMA rejection > Inside bar > Momentum.
 */
export function detectPattern5m(
  c5: Candle[], s: number, dir: Dir, zoneTop: number[], zoneBot: number[], e9: number[], e15: number[]
): PatternHit | null {
  if (s < 12 || s >= c5.length) return null;
  const long = dir === "LONG";
  const c = c5[s];
  const p = c5[s - 1];
  const range = c.high - c.low;
  if (!(range > 0)) return null;
  const body = Math.abs(c.close - c.open);
  const upper = c.high - Math.max(c.open, c.close);
  const lower = Math.min(c.open, c.close) - c.low;
  const wickToward = long ? lower : upper; // rejection wick (into the EMA zone)
  const wickAway = long ? upper : lower;
  const withTrend = long ? c.close > c.open : c.close < c.open;
  const closeLoc = long ? (c.close - c.low) / range : (c.high - c.close) / range;
  const touches = (i: number) => (long ? c5[i].low <= zoneTop[i] : c5[i].high >= zoneBot[i]);
  const emaHi = Math.max(e9[s], e15[s]);
  const emaLo = Math.min(e9[s], e15[s]);
  const backOutside = long ? c.close > emaHi : c.close < emaLo;
  const holdsMid = long ? c.close > emaLo : c.close < emaHi;

  // 1. Engulfing: counter-trend candle fully engulfed by a with-trend body
  const pBody = Math.abs(p.close - p.open);
  const pAgainst = long ? p.close < p.open : p.close > p.open;
  if (
    withTrend && pAgainst && pBody > 0 && body > pBody && body / range >= 0.5 && (touches(s) || touches(s - 1)) && holdsMid &&
    (long ? c.close >= p.open && c.open <= p.close : c.close <= p.open && c.open >= p.close)
  ) {
    return { pattern: "ENGULFING", q: 0.6 + 0.4 * clamp01(body / pBody - 1) };
  }

  // 2. Hammer / pin bar: long wick into the zone, small body, close in the trend half
  if (touches(s) && wickToward >= 2 * body && wickToward >= 0.55 * range && wickAway <= 0.3 * range && closeLoc >= 0.5 && holdsMid) {
    return { pattern: "PIN_BAR", q: clamp01(wickToward / range) };
  }

  // 3. EMA rejection: touches the zone and closes back beyond both EMAs with a visible rejection wick
  if (touches(s) && withTrend && backOutside && wickToward >= 0.3 * range && closeLoc >= MIN_CLOSE_LOCATION) {
    return { pattern: "EMA_REJECTION", q: 0.5 * closeLoc + 0.5 * clamp01(wickToward / range / 0.6) };
  }

  // 4. Inside bar: candle inside the previous candle's range, at the zone
  const pRange = p.high - p.low;
  if (pRange > 0 && c.high <= p.high && c.low >= p.low && range < pRange && (touches(s) || touches(s - 1)) && holdsMid) {
    return { pattern: "INSIDE_BAR", q: 0.6 + 0.4 * clamp01(1 - range / pRange) };
  }

  // 5. Momentum continuation: 2-3 pullback candles, then a strong with-trend candle back beyond the EMAs
  let against = 0;
  let touchedRecently = false;
  for (let i = s - 3; i < s; i++) {
    if (long ? c5[i].close < c5[i].open : c5[i].close > c5[i].open) against += 1;
    if (touches(i)) touchedRecently = true;
  }
  let avgBody = 0;
  for (let i = s - 10; i < s; i++) avgBody += Math.abs(c5[i].close - c5[i].open);
  avgBody /= 10;
  if (
    withTrend && backOutside && against >= 2 && (touchedRecently || touches(s)) &&
    body / range >= 0.6 && avgBody > 0 && body >= 1.3 * avgBody && closeLoc >= 0.7
  ) {
    return { pattern: "MOMENTUM", q: clamp01(body / range) };
  }
  return null;
}

/**
 * 5M pullback + rejection + break of structure, on CLOSED candles only.
 *   signal candle s in {n-1, n-2}: valid rejection pattern after a touch of the EMA 9/15 zone
 *   entry candle n (last closed): first close beyond the signal candle and the last minor swing
 */
export function detectSetup5m(c5: Candle[], dir: Dir, S: Settings): Setup5mResult {
  const none: Setup5mResult = {
    ok: false, stage: "none", reason: "no_data", patternQ: 0, price: 0, ema9: 0, ema15: 0, atr: 0, rsi: 50,
    zoneLevel: 0, distAtr: 99, proxPct: 99, barTs: 0, volRatio: 0, bodyRatio: 0, closeLoc: 0,
  };
  if (c5.length < BARS_NEEDED["5m"]) return none;
  const long = dir === "LONG";
  const E = STRATEGY.ema;
  const closes = c5.map((x) => x.close);
  const e9 = emaSeries(closes, E.fast);
  const e15 = emaSeries(closes, E.mid);
  const n = c5.length - 1;
  const last = c5[n];
  const a = atr(c5, STRATEGY.atrPeriod);
  if (!(a > 0) || !(last.close > 0)) return none;
  const tol = S.pullback_tol_atr * a;
  const zoneTop = e9.map((v, i) => Math.max(v, e15[i]) + tol);
  const zoneBot = e9.map((v, i) => Math.min(v, e15[i]) - tol);
  const touch = (i: number) => (long ? c5[i].low <= zoneTop[i] : c5[i].high >= zoneBot[i]);
  // A pullback candle that CLOSES well through the zone breaks the setup
  const broke = (i: number) =>
    long ? c5[i].close < Math.min(e9[i], e15[i]) - tol - 1.0 * a : c5[i].close > Math.max(e9[i], e15[i]) + tol + 1.0 * a;

  const range = Math.max(last.high - last.low, 1e-12);
  const zoneLevel = long ? Math.max(e9[n], e15[n]) : Math.min(e9[n], e15[n]);
  const dist = long ? Math.max(0, last.low - zoneTop[n]) : Math.max(0, zoneBot[n] - last.high);
  const base: Setup5mResult = {
    ok: false, stage: "none", patternQ: 0, price: last.close, ema9: e9[n], ema15: e15[n], atr: a,
    rsi: rsi(closes, STRATEGY.rsiPeriod), zoneLevel,
    distAtr: Math.abs(last.close - zoneLevel) <= tol ? 0 : dist / a,
    proxPct: (Math.abs(last.close - zoneLevel) / last.close) * 100,
    barTs: last.time, volRatio: 0,
    bodyRatio: Math.abs(last.close - last.open) / range,
    closeLoc: long ? (last.close - last.low) / range : (last.high - last.close) / range,
  };

  const L = Math.max(2, Math.trunc(S.pullback_lookback));
  // Pullback episode ending at `ref`: latest touch in the window, extended back over contiguous touches
  const episode = (ref: number): { start: number; ok: boolean } | null => {
    let j = -1;
    for (let i = ref; i >= Math.max(1, ref - L + 1); i--) {
      if (touch(i)) {
        j = i;
        break;
      }
    }
    if (j < 0) return null;
    let start = j;
    while (start - 1 >= Math.max(1, ref - MAX_RUN_BARS) && touch(start - 1)) start--;
    for (let i = start; i <= ref; i++) if (broke(i)) return { start, ok: false };
    return { start, ok: true };
  };
  const volAt = (i: number): number => {
    const P = STRATEGY.volSmaPeriod;
    if (i - P < 0) return 0;
    let sum = 0;
    for (let k = i - P; k < i; k++) sum += c5[k].volume;
    return sum > 0 ? c5[i].volume / (sum / P) : 0;
  };
  const extremeFrom = (from: number, to: number): number => {
    let x = long ? Infinity : -Infinity;
    for (let i = from; i <= to; i++) x = long ? Math.min(x, c5[i].low) : Math.max(x, c5[i].high);
    return x;
  };
  const touchAtrOf = (from: number, to: number): number => {
    const x = extremeFrom(from, to);
    // signed distance of the deepest point to EMA15 (positive = stopped before EMA15)
    let best = Infinity;
    for (let i = from; i <= to; i++) {
      const d = long ? (x - e15[i]) / a : (e15[i] - x) / a;
      if (Math.abs(d) < Math.abs(best)) best = d;
    }
    return best;
  };

  // --- Stage 3: confirmed entry on the last closed candle ---------------------------------
  let failure: Setup5mResult | null = null;
  for (const s of [n - 1, n - 2]) {
    const ep = episode(s);
    if (!ep || !ep.ok) continue;
    const hit = detectPattern5m(c5, s, dir, zoneTop, zoneBot, e9, e15);
    if (!hit) continue;
    const sig = c5[s];
    // The signal candle must not have been invalidated or already broken before the entry candle
    let stale = false;
    for (let i = s + 1; i <= n; i++) {
      if (long ? c5[i].close < sig.low : c5[i].close > sig.high) stale = true;
      if (i < n && (long ? c5[i].close > sig.high : c5[i].close < sig.low)) stale = true;
    }
    if (stale) continue;
    let minor = long ? -Infinity : Infinity;
    for (let i = Math.max(0, n - BOS_BARS); i < n; i++) minor = long ? Math.max(minor, c5[i].high) : Math.min(minor, c5[i].low);
    const breakLevel = long ? Math.max(minor, sig.high) : Math.min(minor, sig.low);
    const volRatio = Math.max(volAt(s), volAt(n));
    const res: Setup5mResult = {
      ...base, stage: "pattern", pattern: hit.pattern, patternQ: hit.q, breakLevel, start: c5[ep.start].time,
      extreme: extremeFrom(ep.start, n), touchAtr: touchAtrOf(ep.start, s), volRatio,
    };
    const broken = long ? last.close > breakLevel : last.close < breakLevel;
    if (!broken) {
      failure ??= { ...res, reason: "no_break" };
      continue;
    }
    const withTrend = long ? last.close > last.open : last.close < last.open;
    const beyondEmas = long ? last.close > Math.max(e9[n], e15[n]) : last.close < Math.min(e9[n], e15[n]);
    if (!withTrend || !beyondEmas || base.bodyRatio < MIN_BODY_RATIO * 0.75 || base.closeLoc < 0.5) {
      failure = { ...res, reason: "candle" };
      continue;
    }
    if (!(volRatio >= S.volume_mult_min)) {
      failure = { ...res, reason: "volume" };
      continue;
    }
    if (Math.abs(last.close - e9[n]) > CHASE_ATR * a) {
      failure = { ...res, reason: "extended" };
      continue;
    }
    // Chop filter: EMA9 and EMA15 keep swapping sides, so there is no real trend to trade
    let crosses = 0;
    for (let i = Math.max(1, n - CHOP_BARS + 1); i <= n; i++) {
      if (Math.sign(e9[i] - e15[i]) !== Math.sign(e9[i - 1] - e15[i - 1]) && e9[i] !== e15[i]) crosses++;
    }
    if (crosses >= CHOP_MAX_CROSSES) {
      failure = { ...res, reason: "chop" };
      continue;
    }
    return { ...res, ok: true, stage: "confirmed", reason: undefined };
  }
  if (failure && failure.reason !== "no_break") return failure;

  // --- Stage 2: the last closed candle is a signal candle, waiting for the break ----------
  const epN = episode(n);
  if (epN && !epN.ok) return { ...base, reason: "structure_broken", start: c5[epN.start].time };
  if (epN) {
    const hit = detectPattern5m(c5, n, dir, zoneTop, zoneBot, e9, e15);
    if (hit) {
      let minor = long ? -Infinity : Infinity;
      for (let i = Math.max(0, n - BOS_BARS + 1); i <= n; i++) minor = long ? Math.max(minor, c5[i].high) : Math.min(minor, c5[i].low);
      return {
        ...base, stage: "pattern", reason: "no_break", pattern: hit.pattern, patternQ: hit.q, breakLevel: minor,
        start: c5[epN.start].time, extreme: extremeFrom(epN.start, n), touchAtr: touchAtrOf(epN.start, n),
        volRatio: volAt(n),
      };
    }
    if (failure) return failure; // pattern earlier, break not yet confirmed
    return { ...base, stage: "pullback", reason: "no_pattern", start: c5[epN.start].time, extreme: extremeFrom(epN.start, n) };
  }
  if (failure) return failure;

  // --- Stage 0: still waiting for price to pull back into the EMA 9/15 zone ---------------
  return { ...base, reason: "no_pullback" };
}

export interface SignalRecord {
  id: string;
  symbol: string;
  direction: "LONG" | "SHORT";
  entry: number;
  sl: number;
  tp: number;
  rr: number;
  score: number;
  setup: string;
  atr_pct_15m: number;
  trend_15m?: string;
  pullback_key?: string;
  status: string;
  created_ts: number;
  closed_ts: number | null;
  close_price: number | null;
  pnl_pct: number | null;
  pnl_usdt?: number | null;
  auto_trade: boolean;
  order_ids: Record<string, unknown>;
  be_moved?: boolean; // SL was moved to entry (break-even)
  sl_orig?: number;
  exec_error?: string;
  qty?: string;
  leverage?: number;
  testnet?: boolean;
  hedge?: boolean;
  exec_ts?: number;
}

export function fmtPx(p: number | string): string {
  const n = Number(p);
  if (!Number.isFinite(n)) return String(p);
  const a = Math.abs(n);
  if (a >= 1000) return n.toFixed(2);
  if (a >= 1) return n.toFixed(4);
  if (a >= 0.01) return n.toFixed(5);
  return n.toFixed(7);
}

function round8(n: number): number {
  return Math.round(n * 1e8) / 1e8;
}

export function pullbackKey(symbol: string, dir: Dir, start: number): string {
  return `${symbol}:${dir}:${start}`;
}

export interface SignalContext {
  trend: TrendResult;
  liquidity: number; // discovery score 0..100
}

/**
 * Score 0..100: 15M trend 25 + pattern 20 + EMA zone touch 15 + entry candle 15 + volume 10
 *               + 5M RSI 5 + liquidity 5 + stop quality 5
 */
export function scoreSetup(dir: Dir, st: Setup5mResult, ctx: SignalContext, riskAtr: number, S: Settings): number {
  const pattern = st.pattern ? PATTERN_WEIGHT[st.pattern] * clamp01(st.patternQ) : 0;
  // Best: the pullback reached EMA15; a wick may pierce it by up to 0.5 ATR without penalty
  const t = st.touchAtr ?? 1.2;
  const touchQ = t >= 0 ? clamp01(1 - t / 1.2) : clamp01(1 - (-t - 0.5) / 1.5);
  const candleQ = (clamp01((st.bodyRatio - 0.3) / 0.5) + clamp01((st.closeLoc - 0.5) / 0.4)) / 2;
  const volQ = clamp01(0.4 + (0.6 * (st.volRatio - S.volume_mult_min)) / 1.0);
  const r = st.rsi;
  const rsiQ = dir === "LONG"
    ? (r >= 45 && r <= 70 ? 1 : clamp01(1 - Math.min(Math.abs(r - 45), Math.abs(r - 70)) / 15))
    : (r <= 55 && r >= 30 ? 1 : clamp01(1 - Math.min(Math.abs(r - 55), Math.abs(r - 30)) / 15));
  const stopQ = riskAtr >= 0.8 && riskAtr <= 2.5 ? 1 : riskAtr < 0.8 ? clamp01((riskAtr - 0.4) / 0.4) : clamp01(1 - (riskAtr - 2.5) / 2);
  const score =
    25 * clamp01(ctx.trend.strength) +
    20 * pattern +
    15 * touchQ +
    15 * candleQ +
    10 * volQ +
    5 * rsiQ +
    5 * clamp01(ctx.liquidity / 100) +
    5 * stopQ;
  return round1(score);
}

export type SignalBuild =
  | { sig: SignalRecord; reason?: undefined; score: number }
  | { sig: null; reason: "rr_or_sl" | "low_score"; score: number };

/** SL beyond the pullback swing (+ 5M ATR buffer), TP = entry + risk x min_rr. */
export function buildSignal(symbol: string, dir: Dir, st: Setup5mResult, ctx: SignalContext, S: Settings): SignalBuild {
  const long = dir === "LONG";
  const entry = st.price;
  const a = st.atr;
  if (!(entry > 0) || !(a > 0) || !st.ok || st.extreme === undefined) return { sig: null, reason: "rr_or_sl", score: 0 };
  const buffer = S.sl_atr_mult * a;
  let sl = long ? st.extreme - buffer : st.extreme + buffer;
  const minRisk = Math.max(MIN_RISK_ATR * a, entry * MIN_RISK_PCT / 100);
  if ((long ? entry - sl : sl - entry) < minRisk) sl = long ? entry - minRisk : entry + minRisk;
  const risk = long ? entry - sl : sl - entry;
  if (!(risk > 0) || !Number.isFinite(risk) || (risk / entry) * 100 > S.max_sl_pct) {
    return { sig: null, reason: "rr_or_sl", score: 0 };
  }
  const tp = long ? entry + risk * S.min_rr : entry - risk * S.min_rr;
  if (!(tp > 0)) return { sig: null, reason: "rr_or_sl", score: 0 };
  const score = scoreSetup(dir, st, ctx, risk / a, S);
  if (score < S.min_score) return { sig: null, reason: "low_score", score };
  return {
    score,
    sig: {
      id: crypto.randomUUID(),
      symbol,
      direction: dir,
      entry: round8(entry),
      sl: round8(sl),
      tp: round8(tp),
      rr: S.min_rr,
      score,
      setup: st.pattern ?? STRATEGY.id,
      atr_pct_15m: Math.round(ctx.trend.atrPct * 1000) / 1000,
      trend_15m: ctx.trend.bias,
      pullback_key: pullbackKey(symbol, dir, st.start ?? 0),
      status: "OPEN",
      created_ts: nowMs(),
      closed_ts: null,
      close_price: null,
      pnl_pct: null,
      auto_trade: false,
      order_ids: {},
    },
  };
}

// ---------------------------------------------------------------------------
// Market Discovery (top 100 active coins) -> Priority Watchlist (best 30) -> 5M monitoring
// ---------------------------------------------------------------------------
export interface WatchlistRow {
  symbol: string;
  category: string;
  volume_usdt: number;
  price: number;
  last_price: number;
  direction: "BUY" | "SELL";
  change_pct: number;
  range_pct: number;
  movement_score: number;
  spread_pct: number | null;
}

export type SetupCategory = "PULLBACK" | EntryPattern | "NONE";
export type OpportunityState = "READY" | "APPROACHING" | "BUILDING" | "INVALID" | "COOLDOWN" | "SIGNALED";

export interface DiscoveryCoin {
  symbol: string;
  category: string;
  volume_usdt: number;
  price: number;
  change_pct: number;
  range_pct: number;
  spread_pct: number | null;
  funding_rate_pct: number;
  discovery_score: number;
  opportunity_score: number;
  setup_bias: Bias;
  setup_type: SetupCategory;
  setup_state: OpportunityState;
  entry_level: number | null;
  sl_est: number | null;
  tp_est: number | null;
  proximity_pct: number | null;
  trend_15m: Bias;
  rsi_15m: number | null;
  atr_pct_15m: number | null;
  volume_ratio: number | null;
  invalid_reason?: string;
  last_eval_ts: number;
}

export const STATE_VER = 5;

export interface DiscoveryState {
  ver?: number;
  ts: number;
  last_reeval_ts: number;
  universe_count: number;
  pool: DiscoveryCoin[];
}

export interface PriorityWatchlistHistoryItem {
  ts: number;
  price: number;
  score: number;
  setup_type: SetupCategory;
  setup_state: OpportunityState;
  note?: string;
}

export interface PriorityWatchlistEntry extends WatchlistRow {
  rank: number;
  discovery_score: number;
  opportunity_score: number;
  setup_bias: Bias;
  setup_type: SetupCategory;
  setup_state: OpportunityState;
  entry_level: number | null;
  sl_est: number | null;
  tp_est: number | null;
  proximity_pct: number | null;
  trend_15m: Bias;
  rsi_15m: number | null;
  atr_pct_15m: number | null;
  volume_ratio: number | null;
  funding_rate_pct: number;
  invalid_reason?: string;
  added_ts: number;
  last_checked_ts: number;
  last_bar_ts: number;
  promoted_from_rank?: number;
  history: PriorityWatchlistHistoryItem[];
}

export interface PriorityWatchlistState {
  ver?: number;
  ts: number;
  last_5m_bar_ts: number;
  last_replacement_ts: number;
  items: PriorityWatchlistEntry[];
}


const _TICKER_CACHE = { ts: 0, rows: [] as any[], pending: null as Promise<any[]> | null };
const _MARK_CACHE = { ts: 0, map: new Map<string, { markPrice: number; fundingRate: number }>() };

export async function tickersCached(ttl = 10): Promise<any[]> {
  const nowSec = Date.now() / 1000;
  if (nowSec - _TICKER_CACHE.ts < ttl && _TICKER_CACHE.rows.length > 0) {
    return _TICKER_CACHE.rows;
  }
  if (wsTickersFresh()) return [...WS.tickers.values()];
  if (_TICKER_CACHE.pending) return _TICKER_CACHE.pending;
  _TICKER_CACHE.pending = (async () => {
    try {
      const rows = await MARKET.ticker24hr(); // weight 40: one request shared by every caller
      if (Array.isArray(rows)) {
        _TICKER_CACHE.ts = Date.now() / 1000;
        _TICKER_CACHE.rows = rows;
      }
      return _TICKER_CACHE.rows;
    } finally {
      _TICKER_CACHE.pending = null;
    }
  })();
  return _TICKER_CACHE.pending;
}

let _MARK_PENDING: Promise<Map<string, { markPrice: number; fundingRate: number }>> | null = null;

export async function allMarkPricesCached(
  ttl = 3
): Promise<Map<string, { markPrice: number; fundingRate: number }>> {
  const nowSec = Date.now() / 1000;
  if (nowSec - _MARK_CACHE.ts < ttl && _MARK_CACHE.map.size > 0) {
    return _MARK_CACHE.map;
  }
  if (wsMarksFresh()) return WS.marks;
  if (_MARK_PENDING) return _MARK_PENDING;
  _MARK_PENDING = (async () => {
    try {
      const rows = await MARKET.markPrice();
      const map = new Map<string, { markPrice: number; fundingRate: number }>();
      if (Array.isArray(rows)) {
        for (const r of rows) {
          if (!r?.symbol) continue;
          map.set(String(r.symbol), {
            markPrice: Number(r.markPrice || 0),
            fundingRate: Number(r.lastFundingRate || 0),
          });
        }
        _MARK_CACHE.ts = Date.now() / 1000;
        _MARK_CACHE.map = map;
      }
      return _MARK_CACHE.map;
    } finally {
      _MARK_PENDING = null;
    }
  })();
  return _MARK_PENDING;
}

function _freshDiscovery(): DiscoveryState {
  return { ver: STATE_VER, ts: 0, last_reeval_ts: 0, universe_count: 0, pool: [] };
}
function _freshWatchlist(): PriorityWatchlistState {
  return { ver: STATE_VER, ts: 0, last_5m_bar_ts: 0, last_replacement_ts: 0, items: [] };
}

// State written by an older strategy version is discarded; the scanner rebuilds it on boot
const _loadedDiscovery = loadJson<DiscoveryState>(F_DISCOVERY, _freshDiscovery());
export const DISCOVERY_STATE: DiscoveryState =
  _loadedDiscovery && _loadedDiscovery.ver === STATE_VER && Array.isArray(_loadedDiscovery.pool) ? _loadedDiscovery : _freshDiscovery();

const _loadedWatchlist = loadJson<PriorityWatchlistState>(F_WATCHLIST, _freshWatchlist());
export const WATCHLIST_STATE: PriorityWatchlistState =
  _loadedWatchlist && _loadedWatchlist.ver === STATE_VER && Array.isArray(_loadedWatchlist.items) ? _loadedWatchlist : _freshWatchlist();


function saveDiscoveryState(): void {
  saveJson(F_DISCOVERY, DISCOVERY_STATE);
}

function saveWatchlistState(): void {
  saveJson(F_WATCHLIST, WATCHLIST_STATE);
}

function _toPriorityEntry(
  coin: DiscoveryCoin,
  rank: number,
  prev?: PriorityWatchlistEntry,
  promotedFromRank?: number,
  barTs = 0,
  note?: string
): PriorityWatchlistEntry {
  const now = nowMs();
  const history = prev?.history ? [...prev.history] : [];
  history.push({
    ts: now,
    price: coin.price,
    score: coin.opportunity_score,
    setup_type: coin.setup_type,
    setup_state: coin.setup_state,
    note,
  });
  if (history.length > 12) history.splice(0, history.length - 12);

  return {
    symbol: coin.symbol,
    category: coin.category,
    volume_usdt: coin.volume_usdt,
    price: coin.price,
    last_price: coin.price,
    direction: coin.setup_bias === "LONG" ? "BUY" : coin.setup_bias === "SHORT" ? "SELL" : coin.change_pct >= 0 ? "BUY" : "SELL",
    change_pct: coin.change_pct,
    range_pct: coin.range_pct,
    movement_score: Math.round(coin.opportunity_score * 10) / 10,
    spread_pct: coin.spread_pct,
    rank,
    discovery_score: coin.discovery_score,
    opportunity_score: coin.opportunity_score,
    setup_bias: coin.setup_bias,
    setup_type: coin.setup_type,
    setup_state: coin.setup_state,
    entry_level: coin.entry_level,
    sl_est: coin.sl_est,
    tp_est: coin.tp_est,
    proximity_pct: coin.proximity_pct,
    trend_15m: coin.trend_15m,
    rsi_15m: coin.rsi_15m,
    atr_pct_15m: coin.atr_pct_15m,
    volume_ratio: coin.volume_ratio,
    funding_rate_pct: coin.funding_rate_pct,
    invalid_reason: coin.invalid_reason,
    added_ts: prev?.added_ts ?? now,
    last_checked_ts: now,
    last_bar_ts: barTs || prev?.last_bar_ts || 0,
    promoted_from_rank: promotedFromRank ?? prev?.promoted_from_rank,
    history,
  };
}

let _discoveryRunning = false;
let _reevalRunning = false;

export async function runMarketDiscovery(force = false): Promise<DiscoveryState> {
  if (_discoveryRunning) return DISCOVERY_STATE;
  const S = getSettings();
  const intervalMs = Math.max(0.5, Number(S.discovery_interval_hours || 4)) * 3_600_000;
  if (!force && DISCOVERY_STATE.pool.length > 0 && nowMs() - DISCOVERY_STATE.ts < intervalMs) {
    return DISCOVERY_STATE;
  }

  _discoveryRunning = true;
  try {
    const universe = await universeSymbols(true);
    if (!universe.size) return DISCOVERY_STATE;

    let tickers: any[];
    try {
      tickers = await tickersCached(10);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      log.warning("[DISCOVERY] ticker_24hr failed:", msg);
      recordDiagnostic("scanner", "error", `Discovery ticker_24hr failed: ${msg}`);
      return DISCOVERY_STATE;
    }

    let books: Record<string, any> = {};
    try {
      const bList = await MARKET.bookTickers();
      for (const row of bList || []) {
        books[row.symbol] = row;
      }
    } catch {
      books = {};
    }

    const markMap = await allMarkPricesCached(8).catch(() => new Map<string, { markPrice: number; fundingRate: number }>());
    const prevPoolMap = new Map(DISCOVERY_STATE.pool.map((c) => [c.symbol, c]));
    const discovered: DiscoveryCoin[] = [];

    for (const t of tickers) {
      const sym = String(t.symbol || "");
      if (!universe.has(sym)) continue;
      const base = sym.endsWith("USDT") ? sym.slice(0, -4) : sym;
      const category = classifyBaseAsset(base);
      if (!category) continue;
      const enabledKey = {
        Major: "enable_major",
        Altcoin: "enable_altcoin",
        Meme: "enable_meme",
        AI: "enable_ai",
      }[category];
      if (!S[enabledKey]) continue;

      const vol = Number(t.quoteVolume || 0);
      const price = Number(t.lastPrice || 0);
      const tradeCount = Number(t.count || 0);
      if (!Number.isFinite(vol) || !Number.isFinite(price) || vol < S.min_volume_usdt || price <= 0) {
        continue;
      }
      if (tradeCount > 0 && tradeCount < 500) continue;

      let spreadPct: number | null = null;
      const b = books[sym];
      if (b) {
        const bid = Number(b.bidPrice);
        const ask = Number(b.askPrice);
        if (Number.isFinite(bid) && Number.isFinite(ask) && bid > 0 && ask >= bid) {
          spreadPct = ((ask - bid) / ((ask + bid) / 2)) * 100;
        }
      }
      if (spreadPct !== null && spreadPct > S.max_spread_pct) continue;

      const changePct = Number(t.priceChangePercent || 0) || 0;
      const high24h = Number(t.highPrice || price);
      const low24h = Number(t.lowPrice || price);
      const rangePct =
        Number.isFinite(high24h) && Number.isFinite(low24h) && price
          ? ((high24h - low24h) / price) * 100
          : Math.abs(changePct);
      // Exclude dead markets and only the most extreme outliers. High-volatility movers
      // remain discoverable; the strategy ATR and spread gates decide if they are tradable.
      if (rangePct < 0.35 || rangePct > 80) continue;

      const fundingPct = (markMap.get(sym)?.fundingRate ?? 0) * 100;
      if (Math.abs(fundingPct) > S.max_funding_rate_pct * 2.5) continue;

      // Discovery favors tradable movement, not just the largest market caps/volume.
      const liqScore = Math.min(1, Math.max(0, (Math.log10(Math.max(vol, 1)) - 6.3) / 3.2));
      const spreadScore = spreadPct === null ? 0.65 : Math.max(0, 1 - spreadPct / Math.max(S.max_spread_pct, 0.01));
      const volSweet = Math.max(0, 1 - Math.abs(rangePct - 8.0) / 18.0);
      const moveSweet = Math.min(1, Math.abs(changePct) / 8.0);
      const fundScore = Math.max(0, 1 - Math.abs(fundingPct) / Math.max(S.max_funding_rate_pct * 2, 0.05));
      const activityScore = Math.min(1, Math.max(0, Math.log10(Math.max(tradeCount, 1)) / 6));
      const discoveryScore = Math.round(
        (liqScore * 30 + spreadScore * 15 + volSweet * 15 + moveSweet * 25 + fundScore * 10 + activityScore * 5) * 10
      ) / 10;

      const prev = prevPoolMap.get(sym);
      discovered.push({
        symbol: sym,
        category,
        volume_usdt: vol,
        price,
        change_pct: changePct,
        range_pct: Math.round(rangePct * 1000) / 1000,
        spread_pct: spreadPct !== null ? Math.round(spreadPct * 10000) / 10000 : null,
        funding_rate_pct: Math.round(fundingPct * 10000) / 10000,
        discovery_score: discoveryScore,
        opportunity_score: prev?.opportunity_score ?? Math.round(discoveryScore * 0.3 * 10) / 10,
        setup_bias: prev?.setup_bias ?? "NEUTRAL",
        setup_type: prev?.setup_type ?? "NONE",
        setup_state: prev?.setup_state ?? "BUILDING",
        entry_level: prev?.entry_level ?? null,
        sl_est: prev?.sl_est ?? null,
        tp_est: prev?.tp_est ?? null,
        proximity_pct: prev?.proximity_pct ?? null,
        trend_15m: prev?.trend_15m ?? "NEUTRAL",
        rsi_15m: prev?.rsi_15m ?? null,
        atr_pct_15m: prev?.atr_pct_15m ?? null,
        volume_ratio: prev?.volume_ratio ?? null,
        last_eval_ts: prev?.last_eval_ts ?? 0,
      });
    }

    discovered.sort((a, b) => b.discovery_score - a.discovery_score || b.volume_usdt - a.volume_usdt);
    const poolSize = Math.max(10, Math.min(150, Math.trunc(S.discovery_pool_size || 100)));
    DISCOVERY_STATE.pool = discovered.slice(0, poolSize);
    DISCOVERY_STATE.universe_count = universe.size;
    DISCOVERY_STATE.ts = nowMs();
    saveDiscoveryState();
    log.info(`[DISCOVERY] Selected top ${DISCOVERY_STATE.pool.length} tradable contracts from ${universe.size} USDT-perp symbols`);
    emitUpdate("discovery");
    return DISCOVERY_STATE;
  } finally {
    _discoveryRunning = false;
  }
}

export async function buildWatchlist(S: Settings): Promise<WatchlistRow[]> {
  if (!DISCOVERY_STATE.pool.length) {
    await runMarketDiscovery(true);
  }
  const topN = _topN(S);
  if (WATCHLIST_STATE.items.length > 0) {
    return WATCHLIST_STATE.items.slice(0, topN);
  }
  return DISCOVERY_STATE.pool.slice(0, topN).map((c, idx) => _toPriorityEntry(c, idx + 1));
}

export const STATE = {
  signals: loadJson<SignalRecord[]>(F_SIGNALS, []),
};

export const RT = {
  last_scan: 0,
  scanning: true,
  watchlist: WATCHLIST_STATE.items as WatchlistRow[],
  started_ts: nowMs(),
};

type NotifierFn = (text: string) => void;
let _NOTIFIER: NotifierFn | null = null;

export function setNotifier(fn: NotifierFn): void {
  _NOTIFIER = fn;
}

function _notify(text: string): void {
  if (_NOTIFIER) {
    try {
      _NOTIFIER(text);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      log.warning("notify failed:", msg);
      recordDiagnostic("telegram", "error", `Notifier exception: ${msg}`);
    }
  }
}

export function openSignals(): SignalRecord[] {
  return STATE.signals.filter((s) => s.status === "OPEN");
}

export function inCooldown(symbol: string, S: Settings): boolean {
  const cd = S.cooldown_minutes * 60_000;
  if (cd <= 0) return false;
  const now = nowMs();
  for (let i = STATE.signals.length - 1; i >= 0; i--) {
    const s = STATE.signals[i];
    if (s.symbol === symbol && s.status !== "OPEN" && s.closed_ts) {
      return now - s.closed_ts < cd;
    }
  }
  return false;
}

function stripUsdt(sym: string): string {
  return sym.endsWith("USDT") ? sym.slice(0, -4) : sym;
}

export function escHtml(x: unknown): string {
  return String(x ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export const HOOKS: {
  onSignalOpen: ((sig: SignalRecord) => void) | null;
  onBreakeven: ((sig: SignalRecord) => void) | null;
} = { onSignalOpen: null, onBreakeven: null };

/** Ids whose stop order is being swapped; reconcile must not read the briefly-cancelled SL as "lost". */
const _BE_BUSY = new Set<string>();
export function beBusy(id: string): boolean {
  return _BE_BUSY.has(id);
}
export function beBusyMark(id: string): void {
  _BE_BUSY.add(id);
  setTimeout(() => _BE_BUSY.delete(id), 10_000);
}

type DirectNotifierFn = (chatId: string, text: string) => void;
let _DIRECT: DirectNotifierFn | null = null;
export function setDirectNotifier(fn: DirectNotifierFn): void {
  _DIRECT = fn;
}
export function notifyUser(chatId: string, text: string): void {
  if (!_DIRECT) return;
  try {
    _DIRECT(String(chatId), text);
  } catch (e) {
    log.warning("direct notify failed:", e instanceof Error ? e.message : String(e));
  }
}
export function notifyAdmin(text: string): void {
  _notify(text);
}

export function addSignal(sig: SignalRecord): void {
  STATE.signals.push(sig);
  if (STATE.signals.length > 500) {
    STATE.signals = STATE.signals.slice(-500);
  }
  saveJson(F_SIGNALS, STATE.signals);
  void syncMarketStreams(); // start the 1m stream for SL/TP checks right away
  _notify(`🚨 New signal ${escHtml(stripUsdt(sig.symbol))} ${escHtml(sig.direction)}`);
  if (sig.auto_trade) {
    void _executeTrade(sig);
  }
  if (HOOKS.onSignalOpen) {
    try {
      HOOKS.onSignalOpen(sig);
    } catch (e) {
      log.warning("onSignalOpen hook failed:", e instanceof Error ? e.message : String(e));
    }
  }
  emitUpdate("signal_open");
}

export function closeSignal(
  sigId: string,
  status: string,
  closePrice: number,
  reason = ""
): SignalRecord | null {
  for (const s of STATE.signals) {
    if (s.id === sigId && s.status === "OPEN") {
      // A stop that was moved to entry closes flat: that is break-even, not a loss
      if (status === "SL" && s.be_moved) status = "BE";
      s.status = status;
      s.closed_ts = nowMs();
      s.close_price = closePrice;
      if (s.direction === "LONG") {
        s.pnl_pct = Math.round(((closePrice - s.entry) / s.entry) * 100 * 1000) / 1000;
      } else {
        s.pnl_pct = Math.round(((s.entry - closePrice) / s.entry) * 100 * 1000) / 1000;
      }
      if (s.qty) {
        const sign = s.direction === "LONG" ? 1 : -1;
        s.pnl_usdt = Math.round((closePrice - s.entry) * Number(s.qty) * sign * 10000) / 10000;
      } else {
        s.pnl_usdt = null;
      }
      saveJson(F_SIGNALS, STATE.signals);
      if (s.order_ids && Object.keys(s.order_ids).length > 0) {
        void _cancelProtectiveOrders(s.symbol, s.testnet);
      }
      log.info("signal closed", s.symbol, status, reason);
      const label =
        status === "TP" ? "✅ TP Hit" : status === "SL" ? "❌ SL Hit" : status === "BE" ? "🟰 Break-even" : `⚪ ${status}`;
      // Only a real TP/SL result goes to everyone; any other close (e.g. admin closed by hand) is admin-only
      if (status === "TP" || status === "SL" || status === "BE") _notify(`${label} ${escHtml(stripUsdt(s.symbol))}`);
      else notifyAdmin(`${label} ${escHtml(stripUsdt(s.symbol))}`);
      emitUpdate("signal_close");
      return s;
    }
  }
  return null;
}

export function getStats() {
  const closed = STATE.signals.filter((s) => s.status === "TP" || s.status === "SL");
  const wins = closed.filter((s) => s.status === "TP");
  const losses = closed.filter((s) => s.status === "SL");
  const totalPnl = closed.reduce((acc, s) => acc + (s.pnl_pct || 0), 0);
  const grossWin = wins.reduce((acc, s) => acc + (s.pnl_pct || 0), 0);
  const grossLoss = Math.abs(losses.reduce((acc, s) => acc + (s.pnl_pct || 0), 0));
  const pf = grossLoss > 0 ? Math.round((grossWin / grossLoss) * 100) / 100 : null;

  const bySetup: Record<string, { closed: number; wins: number; win_rate: number | null; pnl_pct: number }> = {};
  for (const s of closed) {
    const key = s.setup || "UNKNOWN";
    if (!bySetup[key]) bySetup[key] = { closed: 0, wins: 0, win_rate: null, pnl_pct: 0 };
    bySetup[key].closed += 1;
    if (s.status === "TP") bySetup[key].wins += 1;
    bySetup[key].pnl_pct = Math.round((bySetup[key].pnl_pct + (s.pnl_pct || 0)) * 100) / 100;
  }
  for (const v of Object.values(bySetup)) {
    v.win_rate = v.closed ? Math.round((v.wins / v.closed) * 1000) / 10 : null;
  }

  return {
    total_closed: closed.length,
    wins: wins.length,
    losses: losses.length,
    win_rate: closed.length ? Math.round((wins.length / closed.length) * 1000) / 10 : null,
    total_pnl_pct: Math.round(totalPnl * 100) / 100,
    profit_factor: pf,
    open_count: openSignals().length,
    by_setup: bySetup,
  };
}

export function resetSignalData(): { deleted: number; kept: number } {
  const keep = STATE.signals.filter(
    (s) => s.status === "OPEN" && s.order_ids && Object.keys(s.order_ids).length > 0
  );
  const deleted = STATE.signals.length - keep.length;
  STATE.signals = keep;
  saveJson(F_SIGNALS, STATE.signals);
  log.info(`[RESET] Deleted ${deleted} signals, kept ${keep.length} open auto-trade signals`);
  emitUpdate("signals_reset");
  return { deleted, kept: keep.length };
}

async function _closePriceCheck(): Promise<void> {
  const paperOpen = openSignals().filter((s) => !s.auto_trade);
  if (!paperOpen.length) return;

  let markMap: Map<string, { markPrice: number; fundingRate: number }>;
  try {
    markMap = await allMarkPricesCached(2);
  } catch {
    markMap = new Map();
  }

  for (const s of paperOpen) {
    const entry = markMap.get(s.symbol);
    if (!entry || !Number.isFinite(entry.markPrice) || entry.markPrice <= 0) continue;
    const price = entry.markPrice;
    if (s.direction === "LONG") {
      if (price <= s.sl) closeSignal(s.id, "SL", price);
      else if (price >= s.tp) closeSignal(s.id, "TP", price);
    } else {
      if (price >= s.sl) closeSignal(s.id, "SL", price);
      else if (price <= s.tp) closeSignal(s.id, "TP", price);
    }
  }

  // Wick check: 1m candles (same last-price data the chart shows) catch touches the mark-price poll can miss
  await Promise.all(paperOpen.filter((s) => s.status === "OPEN").map((s) => _wickCheck(s)));
}

const _WICK_FROM = new Map<string, number>();

const _WICK_REST_TS = new Map<string, number>();

async function _wickCheck(s: SignalRecord): Promise<void> {
  // Skip the candle the signal was created in: part of it happened before entry
  const firstFull = Math.floor(Number(s.created_ts) / 60_000) * 60_000 + 60_000;
  const from = Math.max(firstFull, _WICK_FROM.get(s.id) ?? 0);
  if (nowMs() < from) return;
  let rows: any[];
  const m1 = WS.connected && WS.subs.has(`${s.symbol.toLowerCase()}@kline_1m`) ? WS.m1.get(s.symbol) : undefined;
  const m1Start = m1 && m1.size ? Math.min(...m1.keys()) : Infinity;
  if (m1 && m1Start <= from) {
    // Stream covers every minute since `from`: no REST request needed
    rows = [...m1.entries()]
      .filter(([t]) => t >= from)
      .sort((a, b) => a[0] - b[0])
      .map(([t, v]) => [t, 0, v.high, v.low]);
  } else {
    if (nowMs() - (_WICK_REST_TS.get(s.id) ?? 0) < 15_000) return;
    _WICK_REST_TS.set(s.id, nowMs());
    try {
      rows = await MARKET.request<any[]>(
      "GET",
      "/fapi/v1/klines",
      { symbol: s.symbol, interval: "1m", startTime: from, limit: 1000 },
      { retries: 0, timeout: 6 }
    );
    } catch {
      return;
    }
  }
  if (!Array.isArray(rows)) return;
  const long_ = s.direction === "LONG";
  for (const r of rows) {
    const high = Number(r[2]);
    const low = Number(r[3]);
    const slHit = long_ ? low <= s.sl : high >= s.sl;
    const tpHit = long_ ? high >= s.tp : low <= s.tp;
    // OHLC candles cannot reveal intrabar ordering. If both levels were touched,
    // use conservative SL-first accounting and make the ambiguity explicit.
    if (slHit && tpHit) {
      closeSignal(s.id, "SL", s.sl, "(ambiguous 1m candle; conservative SL-first)");
      _WICK_FROM.delete(s.id);
      return;
    }
    if (slHit) {
      closeSignal(s.id, "SL", s.sl, "(wick)");
      _WICK_FROM.delete(s.id);
      return;
    }
    if (tpHit) {
      closeSignal(s.id, "TP", s.tp, "(wick)");
      _WICK_FROM.delete(s.id);
      return;
    }
  }
  // Re-read the still-forming candle next time
  _WICK_FROM.set(s.id, Math.floor(nowMs() / 60_000) * 60_000);
}

async function _refreshEntry(cand: SignalRecord, S: Settings): Promise<SignalRecord | null> {
  let mark: number;
  try {
    mark = wsMark(cand.symbol) ?? Number((await MARKET.markPrice(cand.symbol)).markPrice);
  } catch (e) {
    log.debug("mark price", cand.symbol, e instanceof Error ? e.message : e);
    return null;
  }
  if (!Number.isFinite(mark) || mark <= 0) return null;
  const long_ = cand.direction === "LONG";
  const plannedRisk = Math.abs(cand.entry - cand.sl);
  const risk = long_ ? mark - cand.sl : cand.sl - mark;
  if (risk <= 0 || plannedRisk <= 0 || Math.abs(mark - cand.entry) > 0.5 * plannedRisk) {
    return null;
  }
  if ((risk / mark) * 100 > S.max_sl_pct) return null;
  cand.entry = round8(mark);
  cand.tp = round8(long_ ? mark + risk * S.min_rr : mark - risk * S.min_rr);
  cand.rr = S.min_rr;
  return cand;
}

async function _exchangeHasPosition(symbol: string): Promise<boolean> {
  try {
    const client = getClient();
    if (!client.hasKeys()) return false;
    return (await _positionQty(client, symbol, null)) > 0;
  } catch {
    return false;
  }
}

let _scanRunning = false;
let _monitorRunning = false;
const _sentBarKeys = new Set<string>();

function _currentClosed5mBarTs(): number {
  return Math.floor(nowMs() / 300_000) * 300_000 - 300_000;
}

function _markSentBar(symbol: string, direction: string, barTs: number): void {
  const key = `${symbol}:${direction}:${barTs}`;
  _sentBarKeys.add(key);
  if (_sentBarKeys.size > 500) {
    const first = _sentBarKeys.values().next().value;
    if (first) _sentBarKeys.delete(first);
  }
}

function _wasBarSent(symbol: string, direction: string, barTs: number): boolean {
  return _sentBarKeys.has(`${symbol}:${direction}:${barTs}`);
}

// ---------------------------------------------------------------------------
// Duplicate protection: one signal per pullback episode, persisted across restarts
// ---------------------------------------------------------------------------
const F_PULLBACKS = path.join(DATA_DIR, "pullbacks.json");
const PULLBACK_TTL_MS = 24 * 3_600_000;

function _loadPullbacks(): Record<string, number> {
  const raw = loadJson<Record<string, number>>(F_PULLBACKS, {});
  const out: Record<string, number> = {};
  const cutoff = nowMs() - PULLBACK_TTL_MS;
  if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw)) {
      if (Number.isFinite(v) && v > cutoff) out[k] = v;
    }
  }
  return out;
}

let PULLBACKS: Record<string, number> = _loadPullbacks();

export function pullbackSeen(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(PULLBACKS, key);
}

export function markPullback(key: string): void {
  PULLBACKS[key] = nowMs();
  const cutoff = nowMs() - PULLBACK_TTL_MS;
  for (const [k, v] of Object.entries(PULLBACKS)) {
    if (v <= cutoff) delete PULLBACKS[k];
  }
  saveJson(F_PULLBACKS, PULLBACKS);
}

export function reloadPullbackStore(): void {
  PULLBACKS = _loadPullbacks();
}

// ---------------------------------------------------------------------------
// Coin evaluation (hybrid EMA Pullback + Momentum Continuation)
// ---------------------------------------------------------------------------
interface EvalCtx {
  funding: Map<string, number>;
  openSyms: Set<string>;
}

export interface EvalOutcome {
  coin: DiscoveryCoin;
  candidate: SignalRecord | null;
  barTs: number;
}

function _entryToCoin(item: PriorityWatchlistEntry): DiscoveryCoin {
  return {
    symbol: item.symbol,
    category: item.category,
    volume_usdt: item.volume_usdt,
    price: item.price,
    change_pct: item.change_pct,
    range_pct: item.range_pct,
    spread_pct: item.spread_pct,
    funding_rate_pct: item.funding_rate_pct ?? 0,
    discovery_score: item.discovery_score,
    opportunity_score: item.opportunity_score,
    setup_bias: item.setup_bias,
    setup_type: item.setup_type,
    setup_state: "BUILDING",
    entry_level: item.entry_level,
    sl_est: item.sl_est,
    tp_est: item.tp_est,
    proximity_pct: item.proximity_pct,
    trend_15m: item.trend_15m,
    rsi_15m: item.rsi_15m,
    atr_pct_15m: item.atr_pct_15m,
    volume_ratio: item.volume_ratio,
    last_eval_ts: item.last_checked_ts,
  };
}

/** Ranking score 0..100: 15M trend 35 + closeness to the 5M EMA 9/15 zone 35 + market activity 15 + discovery/liquidity 15. */
function rankScore(coin: DiscoveryCoin, trendStrength: number, st: Setup5mResult): number {
  const trend = clamp01(trendStrength) * 35;
  const prox = st.stage === "pattern" || st.stage === "confirmed"
    ? 35
    : st.stage === "pullback"
      ? 30
      : 35 * Math.max(0, 1 - st.distAtr / 4);
  const activity = Math.min(15, Math.abs(coin.change_pct) / 8 * 15);
  const discovery = Math.min(15, coin.discovery_score * 0.15);
  return Math.round(Math.min(100, trend + prox + activity + discovery) * 10) / 10;
}

const PATTERN_LABEL: Record<EntryPattern, string> = {
  EMA_REJECTION: "EMA rejection",
  ENGULFING: "engulfing",
  PIN_BAR: "pin bar",
  INSIDE_BAR: "inside bar",
  MOMENTUM: "momentum candle",
};

/**
 * mode "rank": 15M trend + 5M pullback state (used to rank the pool every few minutes, never signals)
 * mode "full": same pass, and builds the signal when the last closed 5M candle confirmed the entry
 */
export async function evaluateCoin(
  base: DiscoveryCoin,
  S: Settings,
  mode: "rank" | "full",
  ctx: EvalCtx,
  rejected?: ScanFunnelStats["rejected"]
): Promise<EvalOutcome> {
  const sym = base.symbol;
  const coin: DiscoveryCoin = { ...base, last_eval_ts: nowMs(), invalid_reason: undefined };
  const count = (k: keyof ScanFunnelStats["rejected"]) => {
    if (rejected) rejected[k] += 1;
  };
  const done = (candidate: SignalRecord | null = null, barTs = 0): EvalOutcome => ({ coin, candidate, barTs });
  const invalid = (reason: string, key: keyof ScanFunnelStats["rejected"], mult = 0.2): EvalOutcome => {
    count(key);
    coin.setup_state = "INVALID";
    coin.invalid_reason = reason;
    coin.setup_type = "NONE";
    coin.entry_level = null;
    coin.sl_est = null;
    coin.tp_est = null;
    coin.proximity_pct = null;
    coin.opportunity_score = Math.round(coin.discovery_score * mult * 10) / 10;
    return done();
  };

  if (ctx.openSyms.has(sym) || inCooldown(sym, S)) {
    count("cooldown_or_open");
    coin.setup_state = "COOLDOWN";
    coin.invalid_reason = ctx.openSyms.has(sym) ? "active signal open" : "in cooldown";
    coin.opportunity_score = 0;
    return done();
  }

  // 15M: trend direction (EMA200 + EMA9/EMA15). Never trade against it.
  const c15 = await closedCandles(sym, "15m", FETCH_LIMIT["15m"]);
  if (c15.length < BARS_NEEDED["15m"] || hasGap(c15, _INTERVAL_MS["15m"])) return invalid("missing 15M candles", "data", 0.1);
  const tr = trend15m(c15);
  coin.price = tr.price;
  coin.trend_15m = tr.bias;
  coin.rsi_15m = round1(tr.rsi);
  coin.atr_pct_15m = Math.round(tr.atrPct * 1000) / 1000;
  if (tr.bias === "NEUTRAL") return invalid(tr.reason || "15M trend not aligned", "trend_15m", 0.2);
  const dir: Dir = tr.bias;
  coin.setup_bias = dir;

  const frPct = (ctx.funding.get(sym) ?? coin.funding_rate_pct / 100) * 100;
  coin.funding_rate_pct = Math.round(frPct * 10000) / 10000;
  if ((dir === "LONG" && frPct > S.max_funding_rate_pct) || (dir === "SHORT" && frPct < -S.max_funding_rate_pct)) {
    return invalid(`funding crowded (${frPct.toFixed(3)}%)`, "funding", 0.25);
  }
  if (tr.atrPct < S.min_atr_pct_15m || tr.atrPct > S.max_atr_pct_15m) {
    return invalid(`15m volatility unsuitable (ATR ${tr.atrPct.toFixed(2)}%)`, "volatility", 0.25);
  }

  // 5M: pullback into the EMA 9/15 zone -> rejection pattern -> break of structure on a CLOSED candle
  const c5 = await closedCandles(sym, "5m", FETCH_LIMIT["5m"]);
  if (c5.length < BARS_NEEDED["5m"] || hasGap(c5, _INTERVAL_MS["5m"])) return invalid("missing 5M candles", "data", 0.1);
  const st = detectSetup5m(c5, dir, S);
  coin.price = st.price;
  coin.volume_ratio = Math.round(st.volRatio * 100) / 100;
  coin.setup_type = st.pattern ?? "PULLBACK";
  coin.entry_level = round8(st.breakLevel ?? st.zoneLevel);
  coin.proximity_pct = Math.round(st.proxPct * 1000) / 1000;
  coin.sl_est = null;
  coin.tp_est = null;
  coin.opportunity_score = rankScore(coin, tr.strength, st);
  const pat = st.pattern ? PATTERN_LABEL[st.pattern] : "";
  const brk = st.breakLevel !== undefined ? fmtPx(st.breakLevel) : "";
  const side = dir === "LONG" ? "above" : "below";

  if (!st.ok) {
    switch (st.reason) {
      case "structure_broken":
        count("structure");
        coin.setup_state = "BUILDING";
        coin.invalid_reason = "pullback closed through the EMA 9/15 zone; waiting for a new pullback";
        break;
      case "no_pullback":
        count("pullback");
        coin.setup_state = "BUILDING";
        coin.invalid_reason = "waiting for pullback to 5M EMA 9/15";
        break;
      case "no_pattern":
        count("confirm_5m");
        coin.setup_state = "APPROACHING";
        coin.invalid_reason = "in EMA 9/15 zone; waiting for a rejection candle";
        break;
      case "no_break":
        count("confirm_5m");
        coin.setup_state = "APPROACHING";
        coin.invalid_reason = `${pat} formed; waiting for a 5M close ${side} ${brk}`;
        break;
      case "volume":
        count("volume");
        coin.setup_state = "APPROACHING";
        coin.invalid_reason = `${pat} break without volume`;
        break;
      case "extended":
        count("pullback");
        coin.setup_state = "APPROACHING";
        coin.invalid_reason = `${pat} break too far from EMA9 (no chasing)`;
        break;
      case "chop":
        count("pullback");
        coin.setup_state = "APPROACHING";
        coin.invalid_reason = `${pat} but EMA 9/15 are crossing (sideways chop)`;
        break;
      default:
        count("confirm_5m");
        coin.setup_state = "APPROACHING";
        coin.invalid_reason = `${pat} break candle too weak`;
    }
    return done(null, st.barTs);
  }

  coin.setup_state = "APPROACHING";
  if (mode === "rank") {
    coin.invalid_reason = `${pat} confirmed on 5M close; signal on the next scan`;
    return done(null, st.barTs);
  }

  const key = pullbackKey(sym, dir, st.start ?? 0);
  if (pullbackSeen(key)) {
    count("duplicate");
    coin.setup_state = "SIGNALED";
    coin.invalid_reason = "this pullback already produced a signal";
    return done(null, st.barTs);
  }

  const built = buildSignal(sym, dir, st, { trend: tr, liquidity: coin.discovery_score }, S);
  if (!built.sig) {
    count(built.reason);
    coin.invalid_reason = built.reason === "low_score" ? `score ${built.score} < ${S.min_score}` : "stop-loss/risk not acceptable";
    return done(null, st.barTs);
  }
  coin.setup_state = "READY";
  coin.opportunity_score = built.sig.score;
  coin.entry_level = built.sig.entry;
  coin.sl_est = built.sig.sl;
  coin.tp_est = built.sig.tp;
  return done(built.sig, st.barTs);
}

function _topN(S: Settings): number {
  return Math.max(3, Math.min(50, Math.trunc(Number(S.priority_watchlist_size) || 30)));
}

async function _fundingMap(): Promise<Map<string, number>> {
  const markMap = await allMarkPricesCached(8).catch(() => new Map<string, { markPrice: number; fundingRate: number }>());
  const fundingMap = new Map<string, number>();
  for (const [k, v] of markMap.entries()) fundingMap.set(k, v.fundingRate);
  return fundingMap;
}

/** Every 15 minutes: rank the whole pool (15M trend + 5M pullback state) and keep the best coins as the Priority Watchlist. */
export async function reevaluatePool(force = false, rejected?: ScanFunnelStats["rejected"]): Promise<PriorityWatchlistEntry[]> {
  if (_reevalRunning) return WATCHLIST_STATE.items;
  const S = getSettings();
  const reevalMs = Math.max(5, Number(S.reeval_interval_min || 15)) * 60_000;
  if (
    !force &&
    DISCOVERY_STATE.pool.length > 0 &&
    WATCHLIST_STATE.items.length > 0 &&
    nowMs() - DISCOVERY_STATE.last_reeval_ts < reevalMs
  ) {
    return WATCHLIST_STATE.items;
  }

  _reevalRunning = true;
  try {
    if (!DISCOVERY_STATE.pool.length) {
      await runMarketDiscovery(true);
    }
    if (!DISCOVERY_STATE.pool.length) return WATCHLIST_STATE.items;

    const ctx: EvalCtx = { funding: await _fundingMap(), openSyms: new Set(openSignals().map((s) => s.symbol)) };

    const updatedPool: DiscoveryCoin[] = [];
    const batchSize = 5;
    for (let i = 0; i < DISCOVERY_STATE.pool.length; i += batchSize) {
      const batch = DISCOVERY_STATE.pool.slice(i, i + batchSize);
      const results = await Promise.all(
        batch.map(async (coin) => {
          try {
            return (await evaluateCoin(coin, S, "rank", ctx, rejected)).coin;
          } catch (e) {
            log.debug("[RANK] eval failed", coin.symbol, e instanceof Error ? e.message : e);
            return { ...coin, last_eval_ts: nowMs() };
          }
        })
      );
      updatedPool.push(...results);
    }

    updatedPool.sort((a, b) => b.opportunity_score - a.opportunity_score || b.discovery_score - a.discovery_score);
    DISCOVERY_STATE.pool = updatedPool;
    DISCOVERY_STATE.last_reeval_ts = nowMs();
    saveDiscoveryState();

    const topN = _topN(S);
    const prevMap = new Map(WATCHLIST_STATE.items.map((it) => [it.symbol, it]));
    const valid = updatedPool.filter(
      (c) => c.setup_state === "READY" || c.setup_state === "APPROACHING" || c.setup_state === "BUILDING"
    );
    const nextItems = valid.slice(0, topN).map((c, idx) => {
      const prev = prevMap.get(c.symbol);
      const poolRank = updatedPool.findIndex((p) => p.symbol === c.symbol) + 1;
      if (!prev) {
        log.info(`[RANK] Promoted ${c.symbol} to Priority #${idx + 1} (${c.setup_bias}, score ${c.opportunity_score})`);
      }
      return _toPriorityEntry(
        c,
        idx + 1,
        prev,
        prev ? prev.promoted_from_rank : poolRank,
        WATCHLIST_STATE.last_5m_bar_ts,
        prev ? "15m re-eval" : `Ranked #${poolRank} from ${updatedPool.length}-coin pool`
      );
    });

    WATCHLIST_STATE.items = nextItems;
    WATCHLIST_STATE.ts = nowMs();
    RT.watchlist = nextItems;
    saveWatchlistState();
    log.info(`[RANK] Re-evaluated ${updatedPool.length} pool coins -> ${nextItems.length} priority coins`);
    emitUpdate("reeval");
    return nextItems;
  } finally {
    _reevalRunning = false;
  }
}

async function replaceInvalidPriorityItems(
  removedReasons: Map<string, string>,
  S: Settings,
  ctx: EvalCtx,
  barTs: number
): Promise<void> {
  const topN = _topN(S);
  if (WATCHLIST_STATE.items.length >= topN && removedReasons.size === 0) return;

  const activeSet = new Set(WATCHLIST_STATE.items.map((i) => i.symbol));
  const candidatesPool = DISCOVERY_STATE.pool
    .filter((c) => !activeSet.has(c.symbol) && !removedReasons.has(c.symbol) && !ctx.openSyms.has(c.symbol) && !inCooldown(c.symbol, S))
    .sort((a, b) => b.opportunity_score - a.opportunity_score || b.discovery_score - a.discovery_score);

  const promoted: PriorityWatchlistEntry[] = [];
  for (let i = 0; i < candidatesPool.length && WATCHLIST_STATE.items.length < topN; i++) {
    const poolCoin = candidatesPool[i];
    let freshCoin = poolCoin;
    // Re-check a stale candidate live so an already-invalid setup is never promoted
    if (nowMs() - poolCoin.last_eval_ts > 300_000) {
      try {
        freshCoin = (await evaluateCoin(poolCoin, S, "rank", ctx)).coin;
        const pIdx = DISCOVERY_STATE.pool.findIndex((p) => p.symbol === freshCoin.symbol);
        if (pIdx >= 0) DISCOVERY_STATE.pool[pIdx] = freshCoin;
      } catch {
        continue;
      }
    }
    if (freshCoin.setup_state !== "READY" && freshCoin.setup_state !== "APPROACHING" && freshCoin.setup_state !== "BUILDING") {
      continue;
    }
    const poolRank = DISCOVERY_STATE.pool.findIndex((p) => p.symbol === freshCoin.symbol) + 1;
    const entry = _toPriorityEntry(
      freshCoin,
      WATCHLIST_STATE.items.length + 1,
      undefined,
      poolRank > 0 ? poolRank : undefined,
      barTs,
      "Dynamic replacement"
    );
    WATCHLIST_STATE.items.push(entry);
    activeSet.add(entry.symbol);
    promoted.push(entry);
  }

  WATCHLIST_STATE.items.sort((a, b) => b.opportunity_score - a.opportunity_score);
  WATCHLIST_STATE.items.forEach((item, idx) => {
    item.rank = idx + 1;
  });

  if (removedReasons.size > 0 || promoted.length > 0) {
    WATCHLIST_STATE.last_replacement_ts = nowMs();
    for (const [sym, reason] of removedReasons.entries()) log.info(`[REPLACE] Removed ${sym} (${reason})`);
    for (const p of promoted) log.info(`[REPLACE] Promoted ${p.symbol} -> #${p.rank} (${p.setup_bias}, score ${p.opportunity_score})`);
    saveDiscoveryState();
    saveWatchlistState();
  }
}

export async function scanOnce(forceMonitor = false): Promise<ScanFunnelStats | null> {
  if (_scanRunning || _monitorRunning) return DIAG.last_scan_stats;
  if (Date.now() < BinanceFuturesClient.rateLimitedUntil()) return DIAG.last_scan_stats; // paused by Binance rate limit
  _scanRunning = true;
  _monitorRunning = true;
  emitUpdate("scan_start");
  const t0 = nowMs();
  try {
    const S = getSettings();
    const rejected = newRejected();

    // Stage 1: market discovery (top 100 active tradable coins, every few hours)
    const discIntervalMs = Math.max(0.5, Number(S.discovery_interval_hours || 4)) * 3_600_000;
    const didDiscovery = !DISCOVERY_STATE.pool.length || nowMs() - DISCOVERY_STATE.ts >= discIntervalMs;
    if (didDiscovery) {
      await runMarketDiscovery(true);
    }

    // Stage 2: 15-minute ranking of the pool -> best 30 coins (Priority Watchlist)
    const reevalMs = Math.max(5, Number(S.reeval_interval_min || 15)) * 60_000;
    const didReeval =
      didDiscovery || !WATCHLIST_STATE.items.length || nowMs() - DISCOVERY_STATE.last_reeval_ts >= reevalMs;
    if (didReeval) {
      await reevaluatePool(true, rejected);
    }

    const barTs = _currentClosed5mBarTs();
    const isNew5mClose = barTs > WATCHLIST_STATE.last_5m_bar_ts;

    // Between 5M candle closes nothing new can be confirmed
    if (!forceMonitor && !isNew5mClose && !didReeval && RT.last_scan > 0) {
      return DIAG.last_scan_stats;
    }

    const ctx: EvalCtx = { funding: await _fundingMap(), openSyms: new Set(openSignals().map((s) => s.symbol)) };

    // Stage 3: evaluate every coin in the discovered pool on each closed 5M bar.
    // The 30-item watchlist is a display/priority shortlist, never a hard scan boundary.
    const keptItems: PriorityWatchlistEntry[] = [];
    const removedReasons = new Map<string, string>();
    const confirmedCandidates: Array<{ cand: SignalRecord; barTs: number }> = [];
    const batchSize = 5;
    const previousItems = new Map(WATCHLIST_STATE.items.map((item) => [item.symbol, item]));
    const itemsToMonitor = DISCOVERY_STATE.pool.map((coin, idx) =>
      _toPriorityEntry(coin, idx + 1, previousItems.get(coin.symbol), idx + 1, barTs, "full-pool 5M scan")
    );
    for (let i = 0; i < itemsToMonitor.length; i += batchSize) {
      const batch = itemsToMonitor.slice(i, i + batchSize);
      const results = await Promise.all(
        batch.map(async (item) => {
          const poolCoin = DISCOVERY_STATE.pool.find((p) => p.symbol === item.symbol) || _entryToCoin(item);
          try {
            const outcome = await evaluateCoin(poolCoin, S, "full", ctx, rejected);
            return { item, outcome };
          } catch (e) {
            rejected.error += 1;
            const msg = e instanceof Error ? e.message : String(e);
            log.debug("[MONITOR]", item.symbol, msg);
            recordDiagnostic("scanner", "warn", msg, item.symbol);
            return { item, outcome: null };
          }
        })
      );

      for (const res of results) {
        if (!res.outcome) {
          // Binance/network error: keep the coin and retry on the next cycle
          keptItems.push(res.item);
          continue;
        }
        const { coin, candidate, barTs: evalBarTs } = res.outcome;
        const pIdx = DISCOVERY_STATE.pool.findIndex((p) => p.symbol === coin.symbol);
        if (pIdx >= 0) DISCOVERY_STATE.pool[pIdx] = coin;

        if (coin.setup_state === "INVALID" || coin.setup_state === "COOLDOWN") {
          removedReasons.set(coin.symbol, coin.invalid_reason || coin.setup_state.toLowerCase());
          continue;
        }
        keptItems.push(_toPriorityEntry(coin, res.item.rank, res.item, res.item.promoted_from_rank, evalBarTs || barTs));
        if (candidate && !_wasBarSent(candidate.symbol, candidate.direction, evalBarTs || barTs)) {
          confirmedCandidates.push({ cand: candidate, barTs: evalBarTs || barTs });
        }
      }
    }

    keptItems.sort((a, b) => b.opportunity_score - a.opportunity_score || b.discovery_score - a.discovery_score);
    WATCHLIST_STATE.items = keptItems.slice(0, _topN(S)).map((item, idx) => ({ ...item, rank: idx + 1 }));
    WATCHLIST_STATE.last_5m_bar_ts = barTs;
    WATCHLIST_STATE.ts = nowMs();

    // Stage 4: replace invalid coins from the pool right away
    await replaceInvalidPriorityItems(removedReasons, S, ctx, barTs);

    // Stage 5: signals - only after 5M confirmation, best score first, max active signals, no duplicates
    confirmedCandidates.sort((a, b) => b.cand.score - a.cand.score);
    const free = Math.max(0, S.max_active_signals - openSignals().length);
    let added = 0;
    for (const item of confirmedCandidates) {
      if (added >= free) break;
      let cand = item.cand;
      const key = cand.pullback_key || "";
      const dup = () =>
        ctx.openSyms.has(cand.symbol) ||
        openSignals().some((s) => s.symbol === cand.symbol && s.direction === cand.direction) ||
        inCooldown(cand.symbol, S) ||
        _wasBarSent(cand.symbol, cand.direction, item.barTs) ||
        (key !== "" && pullbackSeen(key));
      if (dup()) {
        rejected.duplicate += 1;
        continue;
      }
      if (S.auto_trade_enabled && (await _exchangeHasPosition(cand.symbol))) {
        rejected.cooldown_or_open += 1;
        _markSentBar(cand.symbol, cand.direction, item.barTs);
        continue;
      }
      const refreshed = await _refreshEntry(cand, S);
      if (!refreshed) {
        rejected.rr_or_sl += 1;
        continue;
      }
      cand = refreshed;
      // Re-check after the awaits above, then reserve the pullback before the signal is published
      if (dup() || openSignals().length >= S.max_active_signals) {
        rejected.duplicate += 1;
        continue;
      }
      cand.auto_trade = Boolean(S.auto_trade_enabled);
      if (key) markPullback(key);
      _markSentBar(cand.symbol, cand.direction, item.barTs);
      addSignal(cand);
      ctx.openSyms.add(cand.symbol);
      added += 1;
      log.info(`[SIGNAL] ${cand.symbol} ${cand.direction} ${cand.setup} @ ${cand.entry} SL ${cand.sl} TP ${cand.tp} Score ${cand.score}`);

      const wIdx = WATCHLIST_STATE.items.findIndex((w) => w.symbol === cand.symbol);
      if (wIdx >= 0) {
        WATCHLIST_STATE.items[wIdx].setup_state = "SIGNALED";
        WATCHLIST_STATE.items[wIdx].history.push({
          ts: nowMs(),
          price: cand.entry,
          score: cand.score,
          setup_type: "PULLBACK",
          setup_state: "SIGNALED",
          note: `Signal opened (${cand.direction})`,
        });
      }
    }

    RT.watchlist = WATCHLIST_STATE.items;
    saveWatchlistState();
    saveDiscoveryState();

    RT.last_scan = nowMs();
    const stats: ScanFunnelStats = {
      ts: RT.last_scan,
      duration_ms: RT.last_scan - t0,
      universe_count: DISCOVERY_STATE.universe_count || _UNIVERSE_CACHE.symbols.size,
      watchlist_count: WATCHLIST_STATE.items.length,
      candidates_found: confirmedCandidates.length,
      signals_opened: added,
      rejected,
    };
    DIAG.last_scan_stats = stats;
    return stats;
  } finally {
    _scanRunning = false;
    _monitorRunning = false;
    emitUpdate("scan_done");
  }
}

export async function scanLoop(): Promise<void> {
  startMarketStream();
  // Initial boot run
  if (RT.scanning) {
    await scanOnce(true).catch((e) => log.error("initial scan:", e));
  }
  while (true) {
    await sleep(10_000);
    try {
      if (RT.scanning) {
        await scanOnce(false);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      log.error("scan_loop:", msg);
      recordDiagnostic("scanner", "error", `scan_loop crashed: ${msg}`);
    }
  }
}

export const BE_BUFFER_PCT = 0.1; // break-even stop sits this % beyond entry, on the profit side, to cover fees
const _BE_TRY = new Map<string, number>();

/** Move every open signal's stop to its entry once price is `breakeven_at_pct` % of the way to TP. */
async function _breakevenCheck(): Promise<void> {
  const pct = Number(getSettings().breakeven_at_pct || 0);
  if (!(pct > 0)) return;
  const todo = openSignals().filter((x) => !x.be_moved);
  if (!todo.length) return;
  let marks: Map<string, { markPrice: number; fundingRate: number }>;
  try {
    marks = await allMarkPricesCached(2);
  } catch {
    return;
  }
  for (const sig of todo) {
    const m = Number(marks.get(sig.symbol)?.markPrice);
    if (!Number.isFinite(m) || m <= 0) continue;
    const span = Math.abs(Number(sig.tp) - Number(sig.entry));
    if (!(span > 0)) continue;
    const gain = sig.direction === "LONG" ? m - sig.entry : sig.entry - m;
    if ((gain / span) * 100 < pct) continue;
    if (nowMs() - (_BE_TRY.get(sig.id) ?? 0) < 15_000) continue;
    _BE_TRY.set(sig.id, nowMs());
    try {
      await _moveToBreakeven(sig, m);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      log.warning("break-even failed", sig.symbol, msg);
      recordDiagnostic("binance", "warn", `Break-even failed: ${msg}`, sig.symbol);
    }
  }
}

async function _moveToBreakeven(sig: SignalRecord, mark: number): Promise<void> {
  const long_ = sig.direction === "LONG";
  // Users' own positions are independent of the admin's exchange state
  if (HOOKS.onBreakeven) {
    try {
      HOOKS.onBreakeven(sig);
    } catch (e) {
      log.warning("onBreakeven hook failed:", e instanceof Error ? e.message : String(e));
    }
  }
  let beLevel = Number(sig.entry) * (long_ ? 1 + BE_BUFFER_PCT / 100 : 1 - BE_BUFFER_PCT / 100);
  if (long_ ? beLevel >= mark : beLevel <= mark) return; // market is not far enough past entry yet
  const live = sig.auto_trade && sig.order_ids && Object.keys(sig.order_ids).length > 0;
  if (live) {
    const client = sig.testnet === undefined ? getClient() : new BinanceFuturesClient(Boolean(sig.testnet));
    if (!client.hasKeys()) throw new Error("no API keys");
    const flt = await _symbolFilters(client, sig.symbol);
    if (!flt) throw new Error("no symbol filters");
    const bePx = _quantize(beLevel, flt.tick, long_ ? "up" : "down");
    beLevel = Number(bePx);
    // the new stop must sit on the safe side of the market or Binance triggers it at once
    if (long_ ? Number(bePx) >= mark : Number(bePx) <= mark) return;
    const slOld = _quantize(sig.sl, flt.tick, long_ ? "down" : "up");
    const hedge = await _isHedge(client);
    const S = getSettings();
    const common: Record<string, unknown> = {
      symbol: sig.symbol,
      side: long_ ? "SELL" : "BUY",
      closePosition: "true",
      workingType: S.trigger_on_last_price ? "CONTRACT_PRICE" : "MARK_PRICE",
      priceProtect: S.trigger_on_last_price ? "FALSE" : "TRUE",
    };
    if (hedge) common.positionSide = sig.direction;
    const oldId = sig.order_ids.sl;
    beBusyMark(sig.id);
    if (oldId) await client.cancelAlgoOrder(oldId); // throws on failure: nothing has changed yet
    let placed: any;
    try {
      placed = await client.newAlgoOrder({ type: "STOP_MARKET", triggerPrice: bePx, ...common });
    } catch (e1) {
      // never leave the position without a stop: put the original one back
      try {
        const back = await client.newAlgoOrder({ type: "STOP_MARKET", triggerPrice: slOld, ...common });
        sig.order_ids.sl = back.algoId;
        saveJson(F_SIGNALS, STATE.signals);
      } catch {
        const qty = await _positionQty(client, sig.symbol, hedge ? sig.direction : null).catch(() => 0);
        if (qty > 0) await _flatten(client, sig.symbol, sig.direction, hedge, qty, flt.step).catch(() => undefined);
        notifyAdmin(`🆘 ${escHtml(stripUsdt(sig.symbol))}: break-even swap failed and the stop could not be restored; position was closed.`);
      }
      throw e1;
    }
    sig.order_ids.sl = placed.algoId;
  }
  sig.sl_orig = sig.sl;
  sig.sl = beLevel;
  sig.be_moved = true;
  saveJson(F_SIGNALS, STATE.signals);
  log.info("break-even set", sig.symbol, sig.entry);
  _notify(`🔒 ${escHtml(stripUsdt(sig.symbol))}: stop moved to entry (break-even)`);
  emitUpdate("signal_update");
}

export async function closeMonitorLoop(): Promise<void> {
  while (true) {
    try {
      if (openSignals().length > 0) {
        await _closePriceCheck();
        await _breakevenCheck();
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      log.error("close_monitor_loop:", msg);
      recordDiagnostic("scanner", "error", `close_monitor_loop: ${msg}`);
    }
    await sleep(3000);
  }
}

// ---------------------------------------------------------------------------
// Exact Decimal Quantization & Auto-Trade
// ---------------------------------------------------------------------------
interface SymbolFilter {
  tick: string;
  step: string;
  min_qty: string;
  max_qty: string | null;
  min_notional: string;
}

const _FILTER_CACHE = new Map<boolean, { ts: number; sym: Map<string, SymbolFilter> }>();
const _AUTH_ERRORS = new Set([-2014, -2015, -1022, -2017]);
const _ALGO_HIT = new Set(["TRIGGERED", "FINISHED"]);
export const _ALGO_DEAD = new Set(["CANCELED", "CANCELLED", "EXPIRED", "REJECTED"]);

let _tradeLockChain: Promise<void> = Promise.resolve();

export function withTradeLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = _tradeLockChain.then(fn, fn);
  _tradeLockChain = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function parseDecimal(val: number | string): { int: bigint; scale: number } {
  let str = typeof val === "number" ? val.toString() : String(val).trim();
  const neg = str.startsWith("-");
  if (neg || str.startsWith("+")) str = str.slice(1);
  let exp = 0;
  const eIdx = str.toLowerCase().indexOf("e");
  if (eIdx !== -1) {
    exp = parseInt(str.slice(eIdx + 1), 10);
    str = str.slice(0, eIdx);
  }
  const dotIdx = str.indexOf(".");
  let fracLen = 0;
  let digits = str;
  if (dotIdx !== -1) {
    fracLen = str.length - dotIdx - 1;
    digits = str.slice(0, dotIdx) + str.slice(dotIdx + 1);
  }
  digits = digits.replace(/^0+/, "") || "0";
  let scale = fracLen - exp;
  if (scale < 0) {
    digits += "0".repeat(-scale);
    scale = 0;
  }
  let int = BigInt(digits);
  if (neg && int !== 0n) int = -int;
  return { int, scale };
}

function formatDecimal(int: bigint, scale: number): string {
  if (int === 0n) return "0";
  const neg = int < 0n;
  let digits = (neg ? -int : int).toString();
  if (scale > 0) {
    if (digits.length <= scale) {
      digits = "0".repeat(scale - digits.length + 1) + digits;
    }
    const split = digits.length - scale;
    const frac = digits.slice(split).replace(/0+$/, "");
    const whole = digits.slice(0, split);
    digits = frac ? `${whole}.${frac}` : whole;
  }
  return neg ? `-${digits}` : digits;
}

export function _quantize(
  value: number | string,
  step: number | string,
  rounding: "down" | "up" = "down"
): string {
  const v = parseDecimal(value);
  const st = parseDecimal(step);
  if (st.int === 0n) return formatDecimal(v.int, v.scale);
  const scale = Math.max(v.scale, st.scale);
  const vScaled = v.int * 10n ** BigInt(scale - v.scale);
  const sScaled = st.int * 10n ** BigInt(scale - st.scale);
  let q = vScaled / sScaled;
  const rem = vScaled % sScaled;
  if (rounding === "up" && rem !== 0n && vScaled > 0n) {
    q += 1n;
  }
  return formatDecimal(q * sScaled, scale);
}

export async function _symbolFilters(client: BinanceFuturesClient, symbol: string): Promise<SymbolFilter | undefined> {
  const nowSec = Date.now() / 1000;
  const cached = _FILTER_CACHE.get(client.testnet);
  if (!cached || nowSec - cached.ts > 3600 || !cached.sym.has(symbol)) {
    const info = await client.exchangeInfo();
    const out = new Map<string, SymbolFilter>();
    for (const s of info.symbols || []) {
      let tick: string | null = null;
      let step: string | null = null;
      let minQty: string | null = null;
      let lotMax: number | null = null;
      let mktMax: number | null = null;
      let minNotional = "5";
      for (const f of s.filters || []) {
        const ft = f.filterType;
        if (ft === "PRICE_FILTER") {
          tick = String(f.tickSize);
        } else if (ft === "LOT_SIZE") {
          step = String(f.stepSize);
          minQty = String(f.minQty);
          lotMax = Number(f.maxQty);
        } else if (ft === "MARKET_LOT_SIZE" && f.maxQty) {
          mktMax = Number(f.maxQty);
        } else if (ft === "MIN_NOTIONAL") {
          minNotional = String(f.notional ?? "5");
        }
      }
      if (tick && step) {
        const caps = [lotMax, mktMax].filter((x): x is number => x !== null && Number.isFinite(x) && x > 0);
        out.set(s.symbol, {
          tick,
          step,
          min_qty: minQty || step,
          max_qty: caps.length ? String(Math.min(...caps)) : null,
          min_notional: minNotional,
        });
      }
    }
    _FILTER_CACHE.set(client.testnet, { ts: nowSec, sym: out });
    return out.get(symbol);
  }
  return cached.sym.get(symbol);
}

function _markAutoFailed(sigId: string, reason: unknown): void {
  for (const s of STATE.signals) {
    if (s.id === sigId) {
      s.auto_trade = false;
      s.order_ids = {};
      s.exec_error = String(reason).slice(0, 200);
    }
  }
  saveJson(F_SIGNALS, STATE.signals);
}

function _abortTrade(sig: SignalRecord, reason: unknown): void {
  const msg = String(reason);
  log.warning("auto-trade skipped", sig.symbol, msg);
  DIAG.trade.failures += 1;
  DIAG.trade.last_error = `${sig.symbol}: ${msg}`.slice(0, 200);
  recordDiagnostic("binance", "warn", `Auto-trade skipped: ${msg}`, sig.symbol);
  _markAutoFailed(sig.id, msg);
}

async function _cancelProtectiveOrders(symbol: string, testnet?: boolean): Promise<void> {
  try {
    const client = testnet === undefined ? getClient() : new BinanceFuturesClient(Boolean(testnet));
    if (client.hasKeys()) {
      await client.cancelAllAlgoOrders(symbol);
    }
  } catch (e) {
    log.debug("cancel protective orders", symbol, e instanceof Error ? e.message : e);
  }
}

async function _isHedge(client: BinanceFuturesClient): Promise<boolean> {
  try {
    return await client.positionMode();
  } catch (e) {
    if (e instanceof BinanceError && e.code !== null && _AUTH_ERRORS.has(e.code)) {
      throw e;
    }
    log.warning("position mode check failed:", e);
    return false;
  }
}

export async function _positionQty(
  client: BinanceFuturesClient,
  symbol: string,
  posSide: string | null = null
): Promise<number> {
  let rows = await client.positionRisk(symbol);
  if (rows && !Array.isArray(rows)) rows = [rows];
  let total = 0;
  for (const r of rows || []) {
    if (r.symbol !== symbol) continue;
    if (posSide && !["BOTH", posSide].includes(r.positionSide || "BOTH")) continue;
    total += Math.abs(Number(r.positionAmt || 0));
  }
  return total;
}

async function _applyLeverage(
  client: BinanceFuturesClient,
  symbol: string,
  wanted: number
): Promise<number> {
  const candidates = [wanted, ...[20, 10, 5, 3, 2, 1].filter((x) => x < wanted)];
  for (const lev of candidates) {
    try {
      await client.setLeverage(symbol, lev);
      return lev;
    } catch (e) {
      if (e instanceof BinanceError && e.code === -4028) continue;
      throw e;
    }
  }
  throw new Error("no valid leverage for this symbol");
}

export async function _flatten(
  client: BinanceFuturesClient,
  symbol: string,
  direction: "LONG" | "SHORT",
  hedge: boolean,
  qtyHint: string | number | null = null,
  step?: string
): Promise<void> {
  try {
    await client.cancelAllAlgoOrders(symbol);
  } catch (e) {
    log.error("could not cancel SL/TP for", symbol, e);
  }
  let qty: number | null = null;
  try {
    qty = await _positionQty(client, symbol, hedge ? direction : null);
  } catch (e) {
    log.error("position lookup failed for", symbol, e);
  }
  if (qty === null) {
    qty = qtyHint ? Number(qtyHint) : 0;
  }
  if (qty <= 0) return;

  // Quantize to exchange LOT_SIZE step so floating-point precision never fails with -1111
  const flt = step ? null : await _symbolFilters(client, symbol).catch(() => undefined);
  const effStep = step || flt?.step;
  const qtyStr = effStep ? _quantize(qty, effStep, "down") : String(qty);
  if (Number(qtyStr) <= 0) return;

  const params: Record<string, unknown> = {
    symbol,
    side: direction === "LONG" ? "SELL" : "BUY",
    type: "MARKET",
    quantity: qtyStr,
  };
  if (hedge) {
    params.positionSide = direction;
  } else {
    params.reduceOnly = "true";
  }

  let last: unknown = null;
  for (let i = 0; i < 3; i++) {
    try {
      await client.newOrder(params);
      return;
    } catch (e) {
      if (e instanceof BinanceError && e.code === -2022) return;
      last = e;
      await sleep(1000);
    }
  }
  throw last;
}

async function _marketEntry(
  client: BinanceFuturesClient,
  sig: SignalRecord,
  qtyStr: string,
  hedge: boolean
): Promise<[any, boolean]> {
  const direction = sig.direction;
  for (let attempt = 0; attempt < 2; attempt++) {
    const params: Record<string, unknown> = {
      symbol: sig.symbol,
      side: direction === "LONG" ? "BUY" : "SELL",
      type: "MARKET",
      quantity: qtyStr,
      newOrderRespType: "RESULT",
    };
    if (hedge) params.positionSide = direction;
    try {
      const res = await client.newOrder(params);
      return [res, hedge];
    } catch (e) {
      if (e instanceof BinanceError && e.code === -4061 && attempt === 0) {
        hedge = !hedge;
        continue;
      }
      if (e instanceof BinanceError && e.ambiguous) {
        let held = 0;
        try {
          held = await _positionQty(client, sig.symbol, hedge ? direction : null);
        } catch {
          held = 0;
        }
        if (held > 0) {
          return [{ executedQty: String(held) }, hedge];
        }
      }
      throw e;
    }
  }
  throw new Error("market entry failed");
}

export interface TradeDone {
  entry: number;
  sl: number;
  tp: number;
  qty: string;
  leverage: number;
  hedge: boolean;
  testnet: boolean;
  orderIds: Record<string, unknown>;
}

export interface TradeCtx {
  client: BinanceFuturesClient;
  isUser: boolean;
  liveCount: () => number;
  dayPnl: () => number;
  abort: (reason: string) => void;
  fail: (reason: string) => void;
  alert: (text: string) => void;
  done: (r: TradeDone) => void;
}

function _adminCtx(sig: SignalRecord): TradeCtx {
  return {
    client: getClient(),
    isUser: false,
    liveCount: () =>
      STATE.signals.filter(
        (x) => x.order_ids && Object.keys(x.order_ids).length > 0 && x.status === "OPEN" && x.id !== sig.id
      ).length,
    dayPnl: () => {
      const cutoff = nowMs() - 86_400_000;
      return STATE.signals
        .filter((x) => x.order_ids && Object.keys(x.order_ids).length > 0 && x.closed_ts && x.closed_ts > cutoff)
        .reduce((acc, x) => acc + (x.pnl_usdt || 0), 0);
    },
    abort: (reason) => _abortTrade(sig, reason),
    fail: (reason) => _markAutoFailed(sig.id, reason),
    alert: (text) => _notify(text),
    done: (r) => {
      for (const x of STATE.signals) {
        if (x.id === sig.id) {
          x.entry = r.entry;
          x.sl = r.sl;
          x.tp = r.tp;
          x.qty = r.qty;
          x.leverage = r.leverage;
          x.testnet = r.testnet;
          x.hedge = r.hedge;
          x.exec_ts = nowMs();
          delete x.exec_error;
          x.order_ids = r.orderIds;
        }
      }
      saveJson(F_SIGNALS, STATE.signals);
    },
  };
}

export async function _runTrade(sig: SignalRecord, S: Settings, ctx: TradeCtx = _adminCtx(sig)): Promise<void> {
  if (!ctx.isUser) {
    DIAG.trade.attempts += 1;
    DIAG.trade.last_exec_ts = nowMs();
  }

  const symbol = sig.symbol;
  const direction = sig.direction;
  const long_ = direction === "LONG";
  const base = stripUsdt(symbol);
  const closeSide = long_ ? "SELL" : "BUY";
  const client = ctx.client;
  const mode = client.testnet ? "testnet" : "LIVE";

  if (!client.hasKeys()) {
    ctx.abort(`no API key/secret set for ${mode} mode`);
    return;
  }

  const dayPnl = ctx.dayPnl();
  if (ctx.liveCount() >= S.max_open_positions) {
    ctx.abort("max open positions reached");
    return;
  }
  if (S.daily_loss_limit_usdt > 0 && dayPnl <= -Number(S.daily_loss_limit_usdt)) {
    ctx.abort("daily loss limit reached");
    return;
  }

  const flt = await _symbolFilters(client, symbol);
  if (!flt) {
    ctx.abort(`${symbol} is not tradable on ${mode}`);
    return;
  }

  let hedge = await _isHedge(client);

  // Guard against double-entering an already-open exchange position on the same symbol
  try {
    const existingQty = await _positionQty(client, symbol, hedge ? direction : null);
    if (existingQty > 0) {
      ctx.abort(`exchange already has an open ${symbol} position (${existingQty})`);
      return;
    }
  } catch (e) {
    if (e instanceof BinanceError && e.code !== null && _AUTH_ERRORS.has(e.code)) {
      throw e;
    }
  }

  const mark = Number((await client.markPrice(symbol)).markPrice);
  const entryRef = Number(sig.entry);
  const slRef = Number(sig.sl);
  const refRisk = Math.abs(entryRef - slRef);
  if (!Number.isFinite(mark) || mark <= 0 || entryRef <= 0 || refRisk <= 0) {
    ctx.abort("invalid price data");
    return;
  }
  if (!client.testnet && Math.abs(mark - entryRef) > 0.5 * refRisk) {
    ctx.abort("price moved too far from the signal entry");
    return;
  }

  const ratio = mark / entryRef;
  const slF = slRef * ratio;
  const tpF = Number(sig.tp) * ratio;
  const stopDistance = Math.abs(mark - slF);

  try {
    await client.setMarginType(symbol, "ISOLATED");
  } catch (e) {
    if (e instanceof BinanceError && e.code !== null && _AUTH_ERRORS.has(e.code)) {
      throw e;
    }
    if (!(e instanceof BinanceError && e.code === -4046)) {
      log.info("margin type", symbol, e);
    }
  }
  const lev = await _applyLeverage(client, symbol, Math.trunc(S.leverage));

  const rawQty = S.sizing_by_margin
    ? (Number(S.margin_usdt) * lev) / mark
    : Number(S.risk_usdt) / stopDistance;
  let qtyStr = _quantize(rawQty, flt.step, "down");
  if (flt.max_qty && Number(qtyStr) > Number(flt.max_qty)) {
    qtyStr = _quantize(flt.max_qty, flt.step, "down");
  }
  const qtyNum = Number(qtyStr);
  const notional = qtyNum * mark;
  if (qtyNum < Number(flt.min_qty) || notional < Number(flt.min_notional)) {
    ctx.abort(
      `size too small (notional ${notional.toFixed(2)} < min ${flt.min_notional}); raise margin or leverage`
    );
    return;
  }

  const need = notional / lev;
  let avail: number | null = null;
  try {
    const rows = await client.accountBalance();
    const row = rows.find((b: any) => b.asset === "USDT");
    avail = row ? Number(row.availableBalance || 0) : null;
  } catch (e) {
    if (e instanceof BinanceError && e.code !== null && _AUTH_ERRORS.has(e.code)) {
      throw e;
    }
    log.warning("balance check failed:", e);
  }
  if (avail !== null && avail < need * 1.05) {
    ctx.abort(`insufficient margin (need ~${need.toFixed(2)} USDT, available ${avail.toFixed(2)})`);
    return;
  }

  const rnd: "down" | "up" = long_ ? "down" : "up";
  let slPx = _quantize(slF, flt.tick, rnd);
  let tpPx = _quantize(tpF, flt.tick, rnd);
  const slNum = Number(slPx);
  const tpNum = Number(tpPx);
  if ((long_ && !(slNum < mark && mark < tpNum)) || (!long_ && !(tpNum < mark && mark < slNum))) {
    ctx.abort("stop/target too close to the market price");
    return;
  }

  let entered = false;
  let qtyFilled = qtyStr;
  let entryOrder: any;
  let slOrder: any;
  let tpOrder: any;

  try {
    [entryOrder, hedge] = await _marketEntry(client, sig, qtyStr, hedge);
    entered = true;
    const filled = Number(entryOrder.executedQty || qtyStr);
    if (Number.isFinite(filled) && filled > 0) {
      qtyFilled = _quantize(filled, flt.step, "down") || qtyStr;
    }

    // Re-read current mark after entry fill to ensure SL/TP won't trigger -2021 immediately
    let postMark = mark;
    try {
      const m2 = Number((await client.markPrice(symbol)).markPrice);
      if (Number.isFinite(m2) && m2 > 0) postMark = m2;
    } catch {
      // keep mark
    }
    if (long_ && Number(slPx) >= postMark) {
      slPx = _quantize(postMark - Math.max(stopDistance, postMark * 0.002), flt.tick, "down");
    } else if (!long_ && Number(slPx) <= postMark) {
      slPx = _quantize(postMark + Math.max(stopDistance, postMark * 0.002), flt.tick, "up");
    }
    if (long_ && Number(tpPx) <= postMark) {
      tpPx = _quantize(postMark + Math.max(stopDistance * S.min_rr, postMark * 0.003), flt.tick, "down");
    } else if (!long_ && Number(tpPx) >= postMark) {
      tpPx = _quantize(postMark - Math.max(stopDistance * S.min_rr, postMark * 0.003), flt.tick, "up");
    }

    const common: Record<string, unknown> = {
      symbol,
      side: closeSide,
      closePosition: "true",
      workingType: S.trigger_on_last_price ? "CONTRACT_PRICE" : "MARK_PRICE",
      priceProtect: S.trigger_on_last_price ? "FALSE" : "TRUE",
    };
    if (hedge) common.positionSide = direction;
    slOrder = await client.newAlgoOrder({ type: "STOP_MARKET", triggerPrice: slPx, ...common });
    tpOrder = await client.newAlgoOrder({ type: "TAKE_PROFIT_MARKET", triggerPrice: tpPx, ...common });
  } catch (e) {
    const errMsg = e instanceof Error ? e.message : String(e);
    log.error("auto-trade failed for", symbol, errMsg);
    if (!ctx.isUser) {
      DIAG.trade.failures += 1;
      DIAG.trade.last_error = `${symbol}: ${errMsg}`.slice(0, 200);
      recordDiagnostic("binance", "error", `Auto-trade failed: ${errMsg}`, symbol);
    }
    if (!entered) throw e;
    try {
      await _flatten(client, symbol, direction, hedge, qtyFilled, flt.step);
      ctx.alert(`🆘 EMERGENCY CLOSE ${escHtml(base)}: protective order failed - ${escHtml(errMsg)}`);
    } catch (closeExc) {
      const cMsg = closeExc instanceof Error ? closeExc.message : String(closeExc);
      log.critical("CRITICAL: position may be unprotected for", symbol, cMsg);
      recordDiagnostic("binance", "error", `CRITICAL emergency close failed: ${cMsg}`, symbol);
      ctx.alert(
        `🆘 CRITICAL: ${escHtml(base)} may be OPEN WITHOUT SL/TP. Check Binance immediately.\n${escHtml(cMsg)}`
      );
    }
    ctx.fail(errMsg);
    return;
  }

  const avg = Number(entryOrder.avgPrice || 0) || mark;
  ctx.done({
    entry: round8(avg),
    sl: Number(slPx),
    tp: Number(tpPx),
    qty: qtyFilled,
    leverage: lev,
    hedge,
    testnet: client.testnet,
    orderIds: { entry: entryOrder.orderId, sl: slOrder.algoId, tp: tpOrder.algoId },
  });
  if (!ctx.isUser) DIAG.trade.successes += 1;
  log.info(
    `auto-trade opened ${base} ${direction} qty=${qtyFilled} ${lev}x entry ${fmtPx(avg)} SL ${fmtPx(slPx)} TP ${fmtPx(tpPx)} (${mode}${ctx.isUser ? ", user" : ""})`
  );
}

async function _executeTrade(sig: SignalRecord): Promise<void> {
  await withTradeLock(async () => {
    const S = getSettings();
    if (!S.auto_trade_enabled) {
      _markAutoFailed(sig.id, "auto-trade disabled");
      return;
    }
    try {
      await _runTrade(sig, S);
    } catch (e) {
      if (e instanceof BinanceError) {
        _abortTrade(sig, e.message);
      } else {
        log.error("auto-trade crashed for", sig.symbol, e);
        const name = e instanceof Error ? e.name : "Error";
        _abortTrade(sig, `${name}: ${e}`);
      }
    }
  });
}

export function _algoHit(order: any): boolean {
  if (!order) return false;
  if (_ALGO_HIT.has(String(order.algoStatus || "").toUpperCase())) return true;
  const ap = Number(order.actualPrice || 0);
  if (Number.isFinite(ap) && ap > 0) return true;
  // Some responses fill the order without actualPrice: a child (actual) order id also means it fired
  const child = order.actualOrderId;
  return child !== undefined && child !== null && String(child) !== "" && String(child) !== "0";
}

/** TP/SL decided from price alone: used when the exchange position is gone but no algo hit was seen. */
export function outcomeFromPrice(
  direction: string,
  sl: number,
  tp: number,
  price: number
): "TP" | "SL" | null {
  if (!Number.isFinite(price) || price <= 0) return null;
  if (direction === "LONG") {
    if (price >= tp) return "TP";
    if (price <= sl) return "SL";
  } else {
    if (price <= tp) return "TP";
    if (price >= sl) return "SL";
  }
  return null;
}

/**
 * The admin's own auto-trade ended without a detected SL/TP (closed by hand, or a fill we missed).
 * The signal belongs to everyone, so it is NOT closed: auto-trade is detached and normal
 * price tracking (mark + 1m wick since creation) decides TP/SL for all users.
 */
function _detachAutoTrade(s: SignalRecord, why: string): void {
  const orig = STATE.signals.find((x) => x.id === s.id);
  if (!orig || orig.status !== "OPEN") return;
  orig.auto_trade = false;
  orig.order_ids = {};
  saveJson(F_SIGNALS, STATE.signals);
  log.info("auto-trade detached", s.symbol, why);
  recordDiagnostic("binance", "warn", `Auto-trade detached (${why}); signal stays open`, s.symbol);
  notifyAdmin(
    `ℹ️ ${escHtml(stripUsdt(s.symbol))}: your Binance position was closed before TP/SL ` +
      `(${escHtml(why)}). The signal stays open for users and will close at TP/SL.`
  );
  emitUpdate("signal_update");
}

async function _lastPrice(client: BinanceFuturesClient, s: SignalRecord): Promise<number> {
  try {
    return Number((await client.markPrice(s.symbol)).markPrice);
  } catch {
    return Number(s.entry);
  }
}

/** TP/SL touched by any 1m candle since the signal opened (same data the chart shows). */
async function _wickOutcome(s: SignalRecord, price: number): Promise<"TP" | "SL" | null> {
  const from = Math.floor(Number(s.created_ts) / 60_000) * 60_000;
  let rows: any[] = [];
  const m1 = WS.connected ? WS.m1.get(s.symbol) : undefined;
  const m1Start = m1 && m1.size ? Math.min(...m1.keys()) : Infinity;
  if (m1 && m1Start <= from) {
    rows = [...m1.entries()].filter(([t]) => t >= from).map(([t, v]) => [t, 0, v.high, v.low]);
  } else {
    try {
      rows = await MARKET.request<any[]>(
        "GET",
        "/fapi/v1/klines",
        { symbol: s.symbol, interval: "1m", startTime: from, limit: 1000 },
        { retries: 0, timeout: 6 }
      );
    } catch {
      return null;
    }
  }
  if (!Array.isArray(rows)) return null;
  const long_ = s.direction === "LONG";
  let tp = false;
  let sl = false;
  for (const r of rows) {
    const high = Number(r[2]);
    const low = Number(r[3]);
    if (long_ ? high >= s.tp : low <= s.tp) tp = true;
    if (long_ ? low <= s.sl : high >= s.sl) sl = true;
  }
  if (tp && !sl) return "TP";
  if (sl && !tp) return "SL";
  if (tp && sl) {
    // Both touched: the exchange position is the truth, use the price it ended near
    return Math.abs(price - s.tp) <= Math.abs(price - s.sl) ? "TP" : "SL";
  }
  return null;
}

async function _reconcileSignal(s: SignalRecord): Promise<void> {
  const client = new BinanceFuturesClient(Boolean(s.testnet ?? true));
  if (!client.hasKeys()) return;
  const ids = s.order_ids || {};
  const oidSl = ids.sl;
  const oidTp = ids.tp;

  let slO: any = null;
  let tpO: any = null;
  try {
    slO = oidSl ? await client.getAlgoOrder(oidSl) : null;
    tpO = oidTp ? await client.getAlgoOrder(oidTp) : null;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log.debug("reconcile", s.symbol, msg);
    recordDiagnostic("binance", "warn", `Reconcile getAlgoOrder failed: ${msg}`, s.symbol);
    return;
  }

  let hit: string | null = null;
  let order: any = null;
  let level = 0;
  if (_algoHit(slO)) {
    hit = "SL";
    order = slO;
    level = s.sl;
  } else if (_algoHit(tpO)) {
    hit = "TP";
    order = tpO;
    level = s.tp;
  }
  if (hit) {
    const ap = Number(order?.actualPrice || 0);
    const px = Number.isFinite(ap) && ap > 0 ? ap : Number(level);
    closeSignal(s.id, hit, px, "(auto-trade)");
    return;
  }

  if (nowMs() - Number(s.exec_ts || 0) < 20_000) return;

  const hedge = Boolean(s.hedge);
  let qty: number;
  try {
    qty = await _positionQty(client, s.symbol, hedge ? s.direction : null);
  } catch (e) {
    log.debug("reconcile position", s.symbol, e instanceof Error ? e.message : e);
    return;
  }
  if (qty <= 0) {
    // Position gone with no algo hit seen. Most often the bot's own TP/SL filled but Binance
    // returned no fill price, so check price first and then the 1m wicks since the signal opened.
    const px = await _lastPrice(client, s);
    const out = outcomeFromPrice(s.direction, s.sl, s.tp, px) ?? (await _wickOutcome(s, px));
    if (out) {
      closeSignal(s.id, out, out === "TP" ? Number(s.tp) : Number(s.sl), "(position gone, level reached)");
    } else {
      _detachAutoTrade(s, "position closed on exchange");
    }
    return;
  }

  if (_ALGO_DEAD.has(slO?.algoStatus) && !_BE_BUSY.has(s.id)) {
    try {
      await _flatten(client, s.symbol, s.direction, hedge, qty);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      log.critical("CRITICAL: stop lost and flatten failed for", s.symbol, msg);
      recordDiagnostic("binance", "error", `CRITICAL SL lost & flatten failed: ${msg}`, s.symbol);
      _notify(
        `🆘 CRITICAL: ${escHtml(stripUsdt(s.symbol))} stop-loss is gone and the position could not be closed. ` +
          `Check Binance immediately.\n${escHtml(msg)}`
      );
      return;
    }
    _detachAutoTrade(s, "stop order lost, position flattened");
    return;
  }

  // Recover missing TP algo order if it was externally canceled/expired while position is still open
  if (oidTp && _ALGO_DEAD.has(tpO?.algoStatus)) {
    try {
      const flt = await _symbolFilters(client, s.symbol);
      if (flt) {
        const tpPx = _quantize(s.tp, flt.tick, s.direction === "LONG" ? "down" : "up");
        const common: Record<string, unknown> = {
          symbol: s.symbol,
          side: s.direction === "LONG" ? "SELL" : "BUY",
          closePosition: "true",
          workingType: getSettings().trigger_on_last_price ? "CONTRACT_PRICE" : "MARK_PRICE",
          priceProtect: getSettings().trigger_on_last_price ? "FALSE" : "TRUE",
        };
        if (hedge) common.positionSide = s.direction;
        const newTp = await client.newAlgoOrder({ type: "TAKE_PROFIT_MARKET", triggerPrice: tpPx, ...common });
        const orig = STATE.signals.find((x) => x.id === s.id);
        if (orig) {
          orig.order_ids.tp = newTp.algoId;
          saveJson(F_SIGNALS, STATE.signals);
        }
        recordDiagnostic("binance", "warn", `TP algo order was lost and automatically re-placed (${tpPx})`, s.symbol);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      recordDiagnostic("binance", "warn", `TP algo order lost and re-place failed: ${msg}`, s.symbol);
    }
  }
}

export async function reconcileOrdersLoop(): Promise<void> {
  while (true) {
    try {
      const live = STATE.signals.filter(
        (x) => x.status === "OPEN" && x.order_ids && Object.keys(x.order_ids).length > 0
      );
      if (live.length > 0) {
        DIAG.trade.last_reconcile_ts = nowMs();
        for (const s of live) {
          await _reconcileSignal({ ...s });
        }
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      log.error("_reconcile_orders_loop:", msg);
      recordDiagnostic("binance", "error", `_reconcile_orders_loop: ${msg}`);
    }
    await sleep(4_000);
  }
}

// ---------------------------------------------------------------------------
// Users & API Views
// ---------------------------------------------------------------------------
export interface UserRecord {
  name: string;
  status: "approved" | "pending" | "blocked";
  joined_ts: number;
}

export function getUsers(): Record<string, UserRecord> {
  return loadJson<Record<string, UserRecord>>(F_USERS, {});
}

export function upsertUser(chatId: string, name = ""): UserRecord {
  const id = String(chatId);
  const users = getUsers();
  if (!users[id]) {
    const status =
      id === TELEGRAM_ADMIN_ID || !getSettings().require_approval ? "approved" : "pending";
    users[id] = { name, status, joined_ts: nowMs() };
    saveJson(F_USERS, users);
  }
  return users[id];
}

export function setUserStatus(chatId: string, status: string): boolean {
  const id = String(chatId);
  if (status !== "approved" && status !== "pending" && status !== "blocked") return false;
  const users = getUsers();
  if (!users[id]) return false;
  users[id].status = status;
  saveJson(F_USERS, users);
  return true;
}

export function userStatus(chatId: string): string {
  const id = String(chatId);
  if (TELEGRAM_ADMIN_ID && id === TELEGRAM_ADMIN_ID) return "approved";
  return getUsers()[id]?.status || "unknown";
}

export function isAdmin(chatId: string): boolean {
  return Boolean(TELEGRAM_ADMIN_ID) && String(chatId) === TELEGRAM_ADMIN_ID;
}

export function getStatus() {
  const S = getSettings();
  return {
    build: BUILD,
    strategy: STRATEGY.id,
    scanning: RT.scanning,
    scanning_now: _scanRunning,
    scan_interval_s: S.scan_interval_s,
    last_scan: RT.last_scan,
    started_ts: RT.started_ts,
    watchlist_count: WATCHLIST_STATE.items.length,
    discovery_count: DISCOVERY_STATE.pool.length,
    last_discovery_ts: DISCOVERY_STATE.ts,
    last_reeval_ts: DISCOVERY_STATE.last_reeval_ts,
    last_5m_bar_ts: WATCHLIST_STATE.last_5m_bar_ts,
    open_count: openSignals().length,
    max_active_signals: S.max_active_signals,
    auto_trade_enabled: S.auto_trade_enabled,
    users_auto_trade_enabled: S.users_auto_trade_enabled,
    testnet: S.testnet,
    keys_ok: new BinanceFuturesClient(Boolean(S.testnet)).hasKeys(),
  };
}

export interface EnrichedSignalRecord extends SignalRecord {
  mark_price?: number;
  live_pnl_pct?: number;
}

export function getSignals(limit = 50): EnrichedSignalRecord[] {
  const cutoff = nowMs() - 86_400_000;
  const recent = STATE.signals.filter((s) => Number(s.created_ts || 0) >= cutoff);
  return recent
    .slice(-limit)
    .reverse()
    .map((s) => {
      if (s.status !== "OPEN") return s;
      const m = _MARK_CACHE.map.get(s.symbol);
      if (!m || !Number.isFinite(m.markPrice) || m.markPrice <= 0 || !s.entry) return s;
      const rawPnl =
        s.direction === "LONG"
          ? ((m.markPrice - s.entry) / s.entry) * 100
          : ((s.entry - m.markPrice) / s.entry) * 100;
      return {
        ...s,
        mark_price: m.markPrice,
        live_pnl_pct: Math.round(rawPnl * 1000) / 1000,
      };
    });
}

export async function getSignalsLive(limit = 50): Promise<EnrichedSignalRecord[]> {
  if (openSignals().length > 0) {
    await allMarkPricesCached(5).catch(() => undefined);
  }
  return getSignals(limit);
}

export async function getWatchlist(): Promise<PriorityWatchlistEntry[]> {
  const rows = WATCHLIST_STATE.items.map((r) => ({ ...r }));
  let live: Record<string, any> = {};
  try {
    const list = await tickersCached(10);
    for (const t of list) live[t.symbol] = t;
  } catch {
    live = {};
  }
  for (const r of rows) {
    const t = live[r.symbol];
    if (!t) continue;
    const lp = Number(t.lastPrice);
    if (!Number.isFinite(lp)) continue;
    r.last_price = r.price = lp;
    r.change_pct = Number(t.priceChangePercent || 0) || 0;
    r.volume_usdt = Number(t.quoteVolume || r.volume_usdt) || r.volume_usdt;
    if (r.setup_bias === "NEUTRAL") {
      r.direction = r.change_pct >= 0 ? "BUY" : "SELL";
    }
  }
  return rows;
}

export async function getSignalChart(sigId: string) {
  const sig = STATE.signals.find((x) => x.id === sigId);
  if (!sig) return null;
  const ms = 300_000;
  let start = Math.floor(Number(sig.created_ts) / ms) * ms - 45 * ms;
  const end = Number(sig.closed_ts || nowMs()) + 12 * ms;
  if (Math.floor((end - start) / ms) > 240) {
    start = end - 240 * ms;
  }
  const raw = await MARKET.request<any[]>("GET", "/fapi/v1/klines", {
    symbol: sig.symbol,
    interval: "5m",
    startTime: start,
    endTime: end,
    limit: 250,
  });
  return {
    symbol: sig.symbol,
    direction: sig.direction,
    status: sig.status,
    entry: sig.entry,
    sl: sig.sl,
    tp: sig.tp,
    score: sig.score,
    created_ts: sig.created_ts,
    closed_ts: sig.closed_ts,
    close_price: sig.close_price,
    pnl_pct: sig.pnl_pct,
    candles: raw.map((r: any[]) => [
      Number(r[0]),
      Number(r[1]),
      Number(r[2]),
      Number(r[3]),
      Number(r[4]),
    ]),
  };
}

const _BTC_CACHE = { ts: 0, data: null as any };

export async function getBtc() {
  const nowSec = Date.now() / 1000;
  if (_BTC_CACHE.data && (nowSec - _BTC_CACHE.ts < 10 || Date.now() < BinanceFuturesClient.rateLimitedUntil())) {
    return _BTC_CACHE.data;
  }
  try {
    const wsT = wsTickersFresh() ? WS.tickers.get("BTCUSDT") : null;
    const t = wsT ?? (await MARKET.request<any>("GET", "/fapi/v1/ticker/24hr", { symbol: "BTCUSDT" }));
    const price = Number(t.lastPrice);
    const high = Number(t.highPrice);
    const low = Number(t.lowPrice);
    const data = {
      symbol: "BTCUSDT",
      price,
      high,
      low,
      open: Number(t.openPrice || price),
      change_pct: Number(t.priceChangePercent || 0),
      volume_usdt: Number(t.quoteVolume || 0),
      range_pos: high > low ? Math.round(((price - low) / (high - low)) * 1000) / 10 : 50.0,
      ts: nowMs(),
    };
    _BTC_CACHE.ts = nowSec;
    _BTC_CACHE.data = data;
    return data;
  } catch (e) {
    log.warning("get_btc:", e instanceof Error ? e.message : e);
    return _BTC_CACHE.data;
  }
}

export async function binanceCheck() {
  const client = getClient();
  const mode = client.testnet ? "TESTNET" : "LIVE";
  if (!client.hasKeys()) {
    return { ok: false, mode, error: "API key/secret missing for this mode" };
  }
  try {
    const rows = await client.accountBalance();
    const usdt = rows.find((b: any) => b.asset === "USDT") || {};
    return {
      ok: true,
      mode,
      hedge_mode: await client.positionMode(),
      available_usdt: Number(usdt.availableBalance || 0),
    };
  } catch (e) {
    if (e instanceof BinanceError) {
      return {
        ok: false,
        mode,
        error: `${e.code !== null ? e.code : e.status}: ${e.msg}`,
      };
    }
    return { ok: false, mode, error: e instanceof Error ? e.name : "Error" };
  }
}

export async function runFullDiagnostics(liveProbe = false) {
  const S = getSettings();
  const checks: Array<{ name: string; ok: boolean; detail: string }> = [];

  // 1. Public Binance Market Data check
  let marketOk = _UNIVERSE_CACHE.symbols.size > 0;
  let marketDetail = marketOk
    ? `${_UNIVERSE_CACHE.symbols.size} USDT-perp symbols cached`
    : "Universe cache empty";
  if (liveProbe) {
    try {
      const t0 = nowMs();
      const btc = await MARKET.markPrice("BTCUSDT");
      const latency = nowMs() - t0;
      const mp = Number(btc?.markPrice || 0);
      marketOk = mp > 0;
      marketDetail = marketOk
        ? `OK (${latency}ms) · BTC mark $${mp.toFixed(2)}`
        : "Empty response from Binance";
    } catch (e) {
      marketOk = false;
      marketDetail = e instanceof Error ? e.message : String(e);
    }
  }
  checks.push({ name: "Binance Public Market API", ok: marketOk, detail: marketDetail });

  // 2. Binance Futures Order / Account check
  const client = getClient();
  const mode = client.testnet ? "TESTNET" : "LIVE";
  if (!client.hasKeys()) {
    checks.push({
      name: `Binance Trading Keys (${mode})`,
      ok: false,
      detail: `Not configured (${mode} API key/secret empty)`,
    });
  } else if (liveProbe) {
    const b = await binanceCheck();
    checks.push({
      name: `Binance Trading Account (${mode})`,
      ok: b.ok,
      detail: b.ok
        ? `${b.hedge_mode ? "Hedge" : "One-way"} mode · ${Number(b.available_usdt).toFixed(2)} USDT available`
        : String(b.error),
    });
  } else {
    checks.push({
      name: `Binance Trading Keys (${mode})`,
      ok: true,
      detail: `Keys present for ${mode} (run live probe to verify signature & balance)`,
    });
  }

  // 3. Telegram Bot check
  if (!TELEGRAM_BOT_TOKEN) {
    checks.push({
      name: "Telegram Bot",
      ok: false,
      detail: "TELEGRAM_BOT_TOKEN not set — notifications & bot commands disabled",
    });
  } else if (liveProbe) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/getMe`, {
        signal: AbortSignal.timeout(8000),
      });
      const raw = await res.text();
      let j: any = null;
      try {
        j = JSON.parse(raw);
      } catch {
        j = { ok: false, description: `Non-JSON response (HTTP ${res.status})` };
      }
      checks.push({
        name: "Telegram Bot",
        ok: Boolean(j?.ok),
        detail: j?.ok
          ? `@${j.result?.username} · Admin ID: ${TELEGRAM_ADMIN_ID || "NOT SET"}`
          : String(j?.description || "getMe failed"),
      });
    } catch (e) {
      checks.push({
        name: "Telegram Bot",
        ok: false,
        detail: e instanceof Error ? e.message : String(e),
      });
    }
  } else {
    checks.push({
      name: "Telegram Bot",
      ok: Boolean(TELEGRAM_ADMIN_ID),
      detail: TELEGRAM_ADMIN_ID
        ? `Token set · Admin ID ${TELEGRAM_ADMIN_ID}`
        : "Token set, but TELEGRAM_ADMIN_ID is missing",
    });
  }

  // 4. EMA 9/15/200 strategy configuration sanity check
  const cfgOk = S.min_rr >= 1 && S.min_score >= 0 && S.priority_watchlist_size <= S.discovery_pool_size;
  checks.push({
    name: "Scanner & Strategy Config",
    ok: cfgOk,
    detail: cfgOk
      ? `${STRATEGY.label} · 15M→5M · score>=${S.min_score} · R:R>=${S.min_rr} · pool ${S.discovery_pool_size} → shortlist ${S.priority_watchlist_size}`
      : "Invalid strategy configuration (check min R:R, score and pool/shortlist sizes)",
  });

  return {
    ts: nowMs(),
    build: BUILD,
    scanning: RT.scanning,
    checks,
    scan_stats: DIAG.last_scan_stats,
    telegram: DIAG.telegram,
    trade: DIAG.trade,
    events: DIAG.events.slice(0, 30),
  };
}

export function recoverInterrupted(): void {
  let changed = false;
  for (const s of STATE.signals) {
    if (s.status === "OPEN" && s.auto_trade && (!s.order_ids || !Object.keys(s.order_ids).length)) {
      s.auto_trade = false;
      s.exec_error = "interrupted by restart";
      changed = true;
    }
  }
  if (changed) {
    saveJson(F_SIGNALS, STATE.signals);
    _notify("⚠️ A restart interrupted an auto-trade order. Check your Binance positions.");
  }
}
