import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";

export const EVENTS = new EventEmitter();
EVENTS.setMaxListeners(100);
export function emitUpdate(reason: string): void {
  EVENTS.emit("update", { reason, ts: Date.now() });
}

export const BUILD = "barax-pullback-4.0";

export const TELEGRAM_BOT_TOKEN = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
export const TELEGRAM_ADMIN_ID = (process.env.TELEGRAM_ADMIN_ID || "").trim();
export const WEBAPP_URL = (process.env.WEBAPP_URL || process.env.RENDER_EXTERNAL_URL || "").trim();
export const PORT = Number(process.env.PORT || "3000") || 3000;

const BINANCE_API_KEY = (process.env.BINANCE_API_KEY || "").trim();
const BINANCE_API_SECRET = (process.env.BINANCE_API_SECRET || "").trim();
const BINANCE_TESTNET_API_KEY = (process.env.BINANCE_TESTNET_API_KEY || "").trim();
const BINANCE_TESTNET_API_SECRET = (process.env.BINANCE_TESTNET_API_SECRET || "").trim();

export const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), "data");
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
  discovery_pool_count: number;
  shortlist_count: number;
  candidates_found: number;
  signals_opened: number;
  rejected: {
    cooldown_or_open: number;
    dir_4h: number;
    trend_1h: number;
    pullback_15m: number;
    confirm_5m: number;
    volume_confirm: number;
    funding_or_btc: number;
    rr_or_sl: number;
    low_score: number;
    duplicate: number;
    error: number;
  };
}

export const DIAG = {
  events: [] as DiagEvent[],
  last_scan_stats: null as ScanFunnelStats | null,
  api: {
    requests: 0,
    cache_hits: 0,
    cache_misses: 0,
    retries: 0,
    rate_limits: 0,
    errors: 0,
    used_weight_1m: 0,
    avg_latency_ms: 0,
  },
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
// Settings (Single-Strategy Architecture: EMA Pullback 9 / 21 / 50)
// ---------------------------------------------------------------------------
export const SETTINGS_VER = 8;

export interface Settings {
  settings_ver: number;
  strategy: "EMA_PULLBACK";

  // Smart Coin Scanner (Top 100 active USDT-M futures -> Best 30 shortlist)
  discovery_interval_hours: number;
  discovery_pool_size: number;
  priority_watchlist_size: number;
  watchlist_top_n: number;
  reeval_interval_min: number;
  opportunity_ttl_min: number;
  scan_concurrency: number;
  enable_major: boolean;
  enable_altcoin: boolean;
  enable_meme: boolean;
  enable_ai: boolean;
  min_volume_usdt: number;
  max_spread_pct: number;
  max_active_signals: number;
  scan_interval_s: number;
  cooldown_minutes: number;
  prevent_duplicate_signals: boolean;

  // Multi-Timeframe Structure: 4H -> 1H -> 15M -> 5M
  tf_direction: string; // 4h
  tf_trend: string;     // 1h
  tf_pullback: string;  // 15m
  tf_entry: string;     // 5m

  // Shared Indicators: EMA 9 / 21 / 50, RSI 14, ATR 14, Volume SMA 20
  ema_fast: number;          // 9
  ema_pullback: number;      // 21
  ema_slow: number;          // 50
  rsi_period: number;        // 14
  atr_period: number;        // 14
  volume_sma_period: number; // 20

  // EMA Pullback Strategy Filters & Risk Management
  pullback_tol_atr: number;
  rsi_long_min: number;
  rsi_long_max: number;
  rsi_short_min: number;
  rsi_short_max: number;
  min_atr_pct_15m: number;
  max_atr_pct_15m: number;
  volume_mult_min: number;
  use_btc_filter: boolean;
  max_funding_rate_pct: number;
  sl_atr_mult: number;
  min_sl_pct: number;
  max_sl_pct: number;
  min_rr: number;
  min_score: number;

  // Auto-Trade & Safety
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
  strategy: "EMA_PULLBACK",

  discovery_interval_hours: 4,
  discovery_pool_size: 100,
  priority_watchlist_size: 30,
  watchlist_top_n: 30,
  reeval_interval_min: 15,
  opportunity_ttl_min: 120,
  scan_concurrency: 5,
  enable_major: true,
  enable_altcoin: true,
  enable_meme: true,
  enable_ai: true,
  min_volume_usdt: 5_000_000,
  max_spread_pct: 0.08,
  max_active_signals: 3,
  scan_interval_s: 30,
  cooldown_minutes: 20,
  prevent_duplicate_signals: true,

  tf_direction: "4h",
  tf_trend: "1h",
  tf_pullback: "15m",
  tf_entry: "5m",

  ema_fast: 9,
  ema_pullback: 21,
  ema_slow: 50,
  rsi_period: 14,
  atr_period: 14,
  volume_sma_period: 20,

  pullback_tol_atr: 0.65,
  rsi_long_min: 35.0,
  rsi_long_max: 68.0,
  rsi_short_min: 32.0,
  rsi_short_max: 65.0,
  min_atr_pct_15m: 0.12,
  max_atr_pct_15m: 3.5,
  volume_mult_min: 1.15,
  use_btc_filter: true,
  max_funding_rate_pct: 0.06,
  sl_atr_mult: 1.2,
  min_sl_pct: 0.15,
  max_sl_pct: 3.0,
  min_rr: 2.0,
  min_score: 80,

  auto_trade_enabled: false,
  users_auto_trade_enabled: true,
  testnet: true,
  leverage: 5,
  sizing_by_margin: true,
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
    for (const k of Object.keys(DEFAULTS)) {
      if (k in raw) {
        s[k] = raw[k];
      }
    }
    const oldVer = Number(raw.settings_ver || 0);
    if (oldVer < SETTINGS_VER) {
      s.strategy = "EMA_PULLBACK";
      s.discovery_pool_size = 100;
      s.priority_watchlist_size = 30;
      s.watchlist_top_n = 30;
      s.max_active_signals = 3;
      s.tf_direction = "4h";
      s.tf_trend = "1h";
      s.tf_pullback = "15m";
      s.tf_entry = "5m";
      s.ema_fast = 9;
      s.ema_pullback = 21;
      s.ema_slow = 50;
      s.rsi_period = 14;
      s.atr_period = 14;
      s.volume_sma_period = 20;
      s.rsi_long_min = DEFAULTS.rsi_long_min;
      s.rsi_long_max = DEFAULTS.rsi_long_max;
      s.rsi_short_min = DEFAULTS.rsi_short_min;
      s.rsi_short_max = DEFAULTS.rsi_short_max;
      if (Number(s.min_rr || 0) < 2.0) s.min_rr = 2.0;
      if (Number(s.min_score || 0) < 80) s.min_score = 80;
      s.prevent_duplicate_signals = true;
      s.settings_ver = SETTINGS_VER;
      saveJson(F_SETTINGS, s);
    }
  }
  cachedSettings = { ...s };
  return { ...s };
}

const _VALIDATORS: Record<string, ["int" | "float", number, number]> = {
  discovery_interval_hours: ["float", 0.5, 24],
  discovery_pool_size: ["int", 30, 200],
  priority_watchlist_size: ["int", 5, 60],
  watchlist_top_n: ["int", 5, 60],
  reeval_interval_min: ["int", 5, 120],
  opportunity_ttl_min: ["int", 15, 720],
  scan_concurrency: ["int", 1, 12],
  min_volume_usdt: ["float", 0, 1_000_000_000],
  max_spread_pct: ["float", 0.01, 1.0],
  max_active_signals: ["int", 1, 5],
  scan_interval_s: ["int", 10, 600],
  cooldown_minutes: ["int", 0, 240],
  ema_fast: ["int", 3, 50],
  ema_pullback: ["int", 5, 100],
  ema_slow: ["int", 15, 200],
  rsi_period: ["int", 5, 50],
  atr_period: ["int", 5, 50],
  volume_sma_period: ["int", 5, 100],
  pullback_tol_atr: ["float", 0.1, 2.5],
  rsi_long_min: ["float", 15, 55],
  rsi_long_max: ["float", 45, 85],
  rsi_short_min: ["float", 15, 55],
  rsi_short_max: ["float", 45, 85],
  min_atr_pct_15m: ["float", 0.01, 5],
  max_atr_pct_15m: ["float", 0.2, 20],
  volume_mult_min: ["float", 0.5, 10],
  max_funding_rate_pct: ["float", 0.01, 1.0],
  sl_atr_mult: ["float", 0.3, 5],
  min_sl_pct: ["float", 0.05, 2],
  max_sl_pct: ["float", 0.3, 15],
  min_rr: ["float", 1.0, 10],
  min_score: ["float", 50, 100],
  leverage: ["int", 1, 50],
  risk_usdt: ["float", 1, 100_000],
  margin_usdt: ["float", 1, 1_000_000],
  max_open_positions: ["int", 1, 10],
  daily_loss_limit_usdt: ["float", 0, 1_000_000],
};

const _BOOL_KEYS = new Set([
  "prevent_duplicate_signals",
  "auto_trade_enabled",
  "users_auto_trade_enabled",
  "testnet",
  "require_approval",
  "enable_major",
  "enable_altcoin",
  "enable_meme",
  "enable_ai",
  "sizing_by_margin",
  "use_btc_filter",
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
    if (k === "strategy" || k === "tf_direction" || k === "tf_trend" || k === "tf_pullback" || k === "tf_entry") {
      continue; // Locked to EMA_PULLBACK 4H -> 1H -> 15M -> 5M
    }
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
  if (s.ema_fast >= s.ema_pullback || s.ema_pullback >= s.ema_slow) {
    errors.push("EMA periods must satisfy ema_fast < ema_pullback < ema_slow");
  }
  if (!errors.length) {
    s.watchlist_top_n = s.priority_watchlist_size;
    cachedSettings = { ...s };
    saveJson(F_SETTINGS, s);
    emitUpdate("settings");
  }
  return [getSettings(), errors];
}

// ---------------------------------------------------------------------------
// Binance Futures Client (with Retries, Exponential Backoff & Weight Tracking)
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
      headers: { "User-Agent": "BaraxBot/4.0" },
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

  async request<T = any>(
    method: string,
    reqPath: string,
    params: Record<string, unknown> = {},
    opts: { signed?: boolean; timeout?: number; retries?: number; retryDelayMs?: number } = {}
  ): Promise<T> {
    const signed = Boolean(opts.signed);
    const timeout = (opts.timeout ?? 10) * 1000;
    const retries = opts.retries ?? 2;
    const retryBaseMs = opts.retryDelayMs ?? 500;

    const cleanParams: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) cleanParams[k] = v;
    }

    const headers: Record<string, string> = { "User-Agent": "BaraxBot/4.0" };
    if (this.apiKey) headers["X-MBX-APIKEY"] = this.apiKey;
    const baseUrl = this.base + reqPath;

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
      const reqStart = nowMs();
      if (!signed && DIAG.api.used_weight_1m > 1800) {
        await sleep(250);
      }
      DIAG.api.requests += 1;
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
        DIAG.api.errors += 1;
        lastExc = new BinanceError(method, reqPath, {
          msg: `network error (${name})`,
          ambiguous: true,
        });
        attempt += 1;
        if (attempt <= retries) {
          DIAG.api.retries += 1;
          await sleep(retryBaseMs * attempt);
        }
        continue;
      }

      const lat = Math.max(1, nowMs() - reqStart);
      DIAG.api.avg_latency_ms = DIAG.api.avg_latency_ms
        ? Math.round(DIAG.api.avg_latency_ms * 0.85 + lat * 0.15)
        : lat;
      const usedWeight = Number(resp.headers?.get("x-mbx-used-weight-1m") || "0");
      if (Number.isFinite(usedWeight) && usedWeight > 0) {
        DIAG.api.used_weight_1m = usedWeight;
      }

      const text = await resp.text();
      if (resp.status === 200) {
        try {
          return JSON.parse(text) as T;
        } catch {
          DIAG.api.errors += 1;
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

      if (transient) {
        lastExc = err;
        attempt += 1;
        const retryAfterSec = Number(resp.headers?.get("retry-after") || "0");
        const backoffMs =
          isRateLimit && retryAfterSec > 0
            ? Math.min(15_000, retryAfterSec * 1000)
            : (isRateLimit ? retryBaseMs * 4 : retryBaseMs * 2) * attempt;
        if (isRateLimit) {
          DIAG.api.rate_limits += 1;
          log.warning(`Binance rate limit (${resp.status}) on ${reqPath}, backing off ${backoffMs}ms`);
          recordDiagnostic("binance", "warn", `Rate limit ${resp.status} on ${reqPath}`);
        }
        if (attempt <= retries) {
          DIAG.api.retries += 1;
          await sleep(backoffMs);
        }
        continue;
      }

      DIAG.api.errors += 1;
      throw err;
    }

    DIAG.api.errors += 1;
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
// Coin Classification & Market Data (Cached, Singleflight, Sanitized)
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
const _KLINE_CACHE = new Map<string, { ts: number; candles: Candle[] }>();
const _INFLIGHT_KLINES = new Map<string, Promise<Candle[]>>();
let _INFLIGHT_UNIVERSE: Promise<Set<string>> | null = null;
const _KLINE_TTL: Record<string, number> = { "1m": 45, "5m": 45, "15m": 120, "1h": 300, "4h": 600, "1d": 1800 };
const _INTERVAL_MS: Record<string, number> = {
  "1m": 60_000,
  "5m": 300_000,
  "15m": 900_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
};

export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const limit = Math.max(1, Math.trunc(concurrency));
  const out = new Array<R>(items.length);
  let nextIdx = 0;
  const worker = async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) break;
      out[idx] = await fn(items[idx], idx);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return out;
}

export function sanitizeCandles(rawRows: unknown): Candle[] {
  if (!Array.isArray(rawRows)) return [];
  const out: Candle[] = [];
  for (const row of rawRows) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const time = Number(row[0]);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    const volume = Number(row[5]);
    if (
      !Number.isFinite(time) || time <= 0 ||
      !Number.isFinite(open) || open <= 0 ||
      !Number.isFinite(high) || high <= 0 ||
      !Number.isFinite(low) || low <= 0 ||
      !Number.isFinite(close) || close <= 0 ||
      !Number.isFinite(volume) || volume < 0 ||
      high < low
    ) {
      continue;
    }
    out.push({ time, open, high, low, close, volume });
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}

export function validateCandles(candles: Candle[] | null | undefined, minLength: number): candles is Candle[] {
  if (!Array.isArray(candles) || candles.length < minLength) return false;
  for (let i = Math.max(0, candles.length - minLength); i < candles.length; i++) {
    const c = candles[i];
    if (
      !c ||
      !Number.isFinite(c.time) || c.time <= 0 ||
      !Number.isFinite(c.open) || c.open <= 0 ||
      !Number.isFinite(c.high) || c.high <= 0 ||
      !Number.isFinite(c.low) || c.low <= 0 ||
      !Number.isFinite(c.close) || c.close <= 0 ||
      !Number.isFinite(c.volume) || c.volume < 0 ||
      c.high < c.low
    ) {
      return false;
    }
  }
  return true;
}

export async function universeSymbols(force = false): Promise<Set<string>> {
  const nowSec = Date.now() / 1000;
  if (!force && nowSec - _UNIVERSE_CACHE.ts < 300 && _UNIVERSE_CACHE.symbols.size > 0) {
    DIAG.api.cache_hits += 1;
    return _UNIVERSE_CACHE.symbols;
  }
  if (_INFLIGHT_UNIVERSE) return _INFLIGHT_UNIVERSE;
  _INFLIGHT_UNIVERSE = (async () => {
    DIAG.api.cache_misses += 1;
    try {
      const info = await MARKET.exchangeInfo();
      const out = new Set<string>();
      for (const s of info?.symbols || []) {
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
        _UNIVERSE_CACHE.ts = Date.now() / 1000;
      }
      return _UNIVERSE_CACHE.symbols.size > 0 ? _UNIVERSE_CACHE.symbols : out;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      log.warning("universe_symbols:", msg);
      recordDiagnostic("scanner", "error", `exchangeInfo failed: ${msg}`);
      return _UNIVERSE_CACHE.symbols;
    } finally {
      _INFLIGHT_UNIVERSE = null;
    }
  })();
  return _INFLIGHT_UNIVERSE;
}

export async function fetchKlines(symbol: string, interval: string, limit = 150): Promise<Candle[]> {
  const key = `${symbol}:${interval}`;
  const ttl = _KLINE_TTL[interval] ?? 60;
  const nowSec = Date.now() / 1000;
  const cached = _KLINE_CACHE.get(key);
  if (cached && nowSec - cached.ts < ttl && cached.candles.length >= limit) {
    const lastC = cached.candles[cached.candles.length - 1];
    const closeAt = lastC ? lastC.time + (_INTERVAL_MS[interval] ?? 60_000) : 0;
    const closedSinceFetch = Boolean(lastC) && cached.ts * 1000 < closeAt && nowMs() >= closeAt;
    if (!closedSinceFetch) {
      DIAG.api.cache_hits += 1;
      return cached.candles.slice(-limit);
    }
  }
  const inflight = _INFLIGHT_KLINES.get(key);
  if (inflight) {
    const c = await inflight;
    return c.slice(-limit);
  }
  const p = (async () => {
    DIAG.api.cache_misses += 1;
    const raw = await MARKET.klines(symbol, interval, Math.max(limit, 120));
    const candles = sanitizeCandles(raw);
    if (candles.length > 0) {
      _KLINE_CACHE.set(key, { ts: Date.now() / 1000, candles });
    }
    return candles;
  })();
  _INFLIGHT_KLINES.set(key, p);
  try {
    const candles = await p;
    return candles.slice(-limit);
  } finally {
    _INFLIGHT_KLINES.delete(key);
  }
}

export function dropUnclosedCandle(candles: Candle[], interval: string, refNowMs = nowMs()): Candle[] {
  if (!candles.length) return [];
  const intervalMs = _INTERVAL_MS[interval] ?? 300_000;
  const last = candles[candles.length - 1];
  // Strictly prevent look-ahead bias: exclude any candle whose close time has not elapsed
  if (refNowMs < last.time + intervalMs) {
    return candles.slice(0, -1);
  }
  return candles;
}

export async function closedCandles(symbol: string, interval: string, limit = 150): Promise<Candle[]> {
  const k = await fetchKlines(symbol, interval, limit + 1);
  return dropUnclosedCandle(k, interval).slice(-limit);
}

// ---------------------------------------------------------------------------
// Shared Technical Indicators (EMA 9/21/50, RSI 14, ATR 14, Volume SMA 20)
// ---------------------------------------------------------------------------
export function sma(values: number[], period: number): number {
  if (!values.length || period <= 0) return 0;
  const n = Math.min(values.length, period);
  let sum = 0;
  for (let i = values.length - n; i < values.length; i++) {
    sum += values[i];
  }
  return sum / n;
}

export function volumeSma(candles: Candle[], period = 20, excludeLast = true): number {
  if (!candles.length) return 0;
  const end = excludeLast ? candles.length - 1 : candles.length;
  const start = Math.max(0, end - period);
  const count = end - start;
  if (count <= 0) return 0;
  let sum = 0;
  for (let i = start; i < end; i++) {
    sum += candles[i].volume;
  }
  return sum / count;
}

export function emaSeries(values: number[], period: number): number[] {
  if (!values.length) return [];
  if (values.length < period) {
    const k = 2.0 / (period + 1);
    const out = [values[0]];
    for (let i = 1; i < values.length; i++) out.push(values[i] * k + out[out.length - 1] * (1 - k));
    return out;
  }
  const initSma = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  const k = 2.0 / (period + 1);
  const out = new Array<number>(values.length);
  for (let i = 0; i < period - 1; i++) out[i] = values[i];
  out[period - 1] = initSma;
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

export interface TimeframeMetrics {
  close: number;
  ema9: number;
  ema21: number;
  ema50: number;
  ema9Series: number[];
  ema21Series: number[];
  ema50Series: number[];
  rsi14: number;
  atr14: number;
  atrPct: number;
  volSma20: number;
  volRatio: number;
}

export function computeTimeframeMetrics(
  candles: Candle[],
  S: Pick<Settings, "ema_fast" | "ema_pullback" | "ema_slow" | "rsi_period" | "atr_period" | "volume_sma_period">
): TimeframeMetrics | null {
  const minNeeded = Math.max(S.ema_slow, S.rsi_period, S.atr_period, S.volume_sma_period, 50) + 5;
  if (!validateCandles(candles, minNeeded)) return null;

  const closes = candles.map((c) => c.close);
  const ema9Series = emaSeries(closes, S.ema_fast);
  const ema21Series = emaSeries(closes, S.ema_pullback);
  const ema50Series = emaSeries(closes, S.ema_slow);
  const lastIdx = closes.length - 1;
  const close = closes[lastIdx];
  const ema9 = ema9Series[lastIdx];
  const ema21 = ema21Series[lastIdx];
  const ema50 = ema50Series[lastIdx];
  const rsi14 = rsi(closes, S.rsi_period);
  const atr14 = atr(candles, S.atr_period);
  const atrPct = close > 0 ? (atr14 / close) * 100 : 0;
  const volSma20 = volumeSma(candles, S.volume_sma_period, true);
  const volRatio = volSma20 > 0 ? candles[lastIdx].volume / volSma20 : 0;

  return {
    close,
    ema9,
    ema21,
    ema50,
    ema9Series,
    ema21Series,
    ema50Series,
    rsi14,
    atr14,
    atrPct,
    volSma20,
    volRatio,
  };
}

// ---------------------------------------------------------------------------
// EMA Pullback Strategy (EMA 9 / 21 / 50): 4H -> 1H -> 15M -> 5M
// ---------------------------------------------------------------------------
export interface Direction4hResult {
  direction: "LONG" | "SHORT" | null;
  metrics: TimeframeMetrics | null;
  reason?: string;
}

export function evaluate4hDirection(k4h: Candle[], S: Settings): Direction4hResult {
  const m = computeTimeframeMetrics(k4h, S);
  if (!m) {
    return { direction: null, metrics: null, reason: "insufficient 4H history" };
  }
  const bullish = m.close > m.ema50 && m.ema9 > m.ema21 && m.ema21 > m.ema50;
  const bearish = m.close < m.ema50 && m.ema9 < m.ema21 && m.ema21 < m.ema50;
  if (bullish) return { direction: "LONG", metrics: m };
  if (bearish) return { direction: "SHORT", metrics: m };
  return { direction: null, metrics: m, reason: "4H EMA 9/21/50 neutral or mixed" };
}

export interface Trend1hResult {
  aligned: boolean;
  trendQuality: number;
  metrics: TimeframeMetrics | null;
  reason?: string;
}

export function evaluate1hTrend(
  k1h: Candle[],
  direction: "LONG" | "SHORT",
  S: Settings
): Trend1hResult {
  const m = computeTimeframeMetrics(k1h, S);
  if (!m || m.atr14 <= 0) {
    return { aligned: false, trendQuality: 0, metrics: null, reason: "insufficient 1H history" };
  }
  const emaSepAtr = Math.abs(m.ema9 - m.ema21) / m.atr14;
  const ema50SepAtr = Math.abs(m.ema21 - m.ema50) / m.atr14;
  const trendQuality = clamp01((emaSepAtr * 0.6 + ema50SepAtr * 0.4) / 1.5);

  if (direction === "LONG") {
    if (!(m.ema9 > m.ema21 && m.close > m.ema50 && m.ema21 > m.ema50)) {
      return { aligned: false, trendQuality, metrics: m, reason: "1H EMA 9/21/50 not bullish" };
    }
    return { aligned: true, trendQuality, metrics: m };
  }

  if (!(m.ema9 < m.ema21 && m.close < m.ema50 && m.ema21 < m.ema50)) {
    return { aligned: false, trendQuality, metrics: m, reason: "1H EMA 9/21/50 not bearish" };
  }
  return { aligned: true, trendQuality, metrics: m };
}

export interface Pullback15mResult {
  valid: boolean;
  metrics: TimeframeMetrics | null;
  pullbackId: string;
  structureLevel: number;
  pullbackAnchorPrice: number;
  distanceToEma21Atr: number;
  pullbackQuality: number;
  reason?: string;
}

export function detect15mPullback(
  symbol: string,
  k15: Candle[],
  direction: "LONG" | "SHORT",
  S: Settings
): Pullback15mResult {
  const m = computeTimeframeMetrics(k15, S);
  if (!m || m.atr14 <= 0) {
    return {
      valid: false,
      metrics: null,
      pullbackId: "",
      structureLevel: 0,
      pullbackAnchorPrice: 0,
      distanceToEma21Atr: 99,
      pullbackQuality: 0,
      reason: "insufficient 15M history",
    };
  }

  if (m.atrPct < S.min_atr_pct_15m || m.atrPct > S.max_atr_pct_15m) {
    return {
      valid: false,
      metrics: m,
      pullbackId: "",
      structureLevel: 0,
      pullbackAnchorPrice: m.ema21,
      distanceToEma21Atr: 99,
      pullbackQuality: 0,
      reason: `15M ATR% (${m.atrPct.toFixed(2)}%) out of band`,
    };
  }

  const n = k15.length;
  const recentWindow = k15.slice(-5); // recent pullback zone
  const priorWindow = k15.slice(-26, -5); // prior swing impulse + structure anchor
  const tolAtr = Math.max(0.15, S.pullback_tol_atr || 0.65);

  if (direction === "LONG") {
    // Bullish structure must stay intact: EMA 21 > EMA 50 and price above EMA 50
    if (m.ema21 <= m.ema50 || m.close <= m.ema50) {
      return {
        valid: false,
        metrics: m,
        pullbackId: "",
        structureLevel: m.ema50,
        pullbackAnchorPrice: m.ema21,
        distanceToEma21Atr: 99,
        pullbackQuality: 0,
        reason: "15M bullish EMA50/21 structure invalid",
      };
    }

    // Prior impulse must have traded meaningfully above EMA 21 before pulling back
    let impulsePeak = -Infinity;
    let impulsePeakTs = priorWindow[0]?.time ?? k15[n - 6].time;
    let priorSwingLow = Infinity;
    for (let i = Math.max(0, n - 26); i < n - 4; i++) {
      const c = k15[i];
      if (c.high > impulsePeak) {
        impulsePeak = c.high;
        impulsePeakTs = c.time;
      }
      if (c.low < priorSwingLow) {
        priorSwingLow = c.low;
      }
    }

    let pullbackLow = Infinity;
    let minEma21DistAtr = Infinity;
    for (let i = n - recentWindow.length; i < n; i++) {
      const c = k15[i];
      const e21 = m.ema21Series[i];
      const e50 = m.ema50Series[i];
      if (c.low < pullbackLow) pullbackLow = c.low;
      // Market structure invalidation: closed decisively below EMA 50
      if (c.close < e50 * 0.998) {
        return {
          valid: false,
          metrics: m,
          pullbackId: "",
          structureLevel: priorSwingLow,
          pullbackAnchorPrice: m.ema21,
          distanceToEma21Atr: 99,
          pullbackQuality: 0,
          reason: "15M pullback broke below EMA 50",
        };
      }
      const distAtr = (c.low - e21) / m.atr14;
      if (distAtr < minEma21DistAtr) {
        minEma21DistAtr = distAtr;
      }
    }

    // Pullback must not break prior major swing low (bullish higher-low structure)
    if (pullbackLow < priorSwingLow * 0.998) {
      return {
        valid: false,
        metrics: m,
        pullbackId: "",
        structureLevel: priorSwingLow,
        pullbackAnchorPrice: m.ema21,
        distanceToEma21Atr: Math.max(0, minEma21DistAtr),
        pullbackQuality: 0,
        reason: "15M bullish higher-low structure invalidated",
      };
    }

    // Must actually pull back from a prior swing high toward EMA 21 (not flat or chasing far above)
    const hadImpulse = impulsePeak >= m.ema21 + 0.35 * m.atr14 && impulsePeak > m.close * 1.0005;
    const touchedEma21Zone = minEma21DistAtr <= tolAtr && m.close >= m.ema50 && m.close <= m.ema21 + 1.5 * m.atr14;
    if (!hadImpulse || !touchedEma21Zone) {
      return {
        valid: false,
        metrics: m,
        pullbackId: "",
        structureLevel: Math.max(priorSwingLow, pullbackLow),
        pullbackAnchorPrice: m.ema21,
        distanceToEma21Atr: Math.max(0, minEma21DistAtr),
        pullbackQuality: 0,
        reason: !hadImpulse ? "no prior bullish impulse above EMA 21" : "15M price not in EMA 21 pullback zone",
      };
    }

    const touchTightness = clamp01(1 - Math.max(0, minEma21DistAtr) / tolAtr);
    const ema50Buffer = clamp01(((pullbackLow - m.ema50) / m.atr14 + 0.25) / 1.25);
    const rsiReset = clamp01(1 - Math.abs(m.rsi14 - 48) / 22);
    const pullbackQuality = clamp01(touchTightness * 0.45 + ema50Buffer * 0.35 + rsiReset * 0.2);

    return {
      valid: true,
      metrics: m,
      pullbackId: `${symbol}:LONG:${impulsePeakTs}`,
      structureLevel: pullbackLow,
      pullbackAnchorPrice: m.ema21,
      distanceToEma21Atr: Math.max(0, minEma21DistAtr),
      pullbackQuality,
    };
  }

  // SHORT logic (exact opposite)
  if (m.ema21 >= m.ema50 || m.close >= m.ema50) {
    return {
      valid: false,
      metrics: m,
      pullbackId: "",
      structureLevel: m.ema50,
      pullbackAnchorPrice: m.ema21,
      distanceToEma21Atr: 99,
      pullbackQuality: 0,
      reason: "15M bearish EMA50/21 structure invalid",
    };
  }

  let impulseTrough = Infinity;
  let impulseTroughTs = priorWindow[0]?.time ?? k15[n - 6].time;
  let priorSwingHigh = -Infinity;
  for (let i = Math.max(0, n - 26); i < n - 4; i++) {
    const c = k15[i];
    if (c.low < impulseTrough) {
      impulseTrough = c.low;
      impulseTroughTs = c.time;
    }
    if (c.high > priorSwingHigh) {
      priorSwingHigh = c.high;
    }
  }

  let pullbackHigh = -Infinity;
  let minEma21DistAtr = Infinity;
  for (let i = n - recentWindow.length; i < n; i++) {
    const c = k15[i];
    const e21 = m.ema21Series[i];
    const e50 = m.ema50Series[i];
    if (c.high > pullbackHigh) pullbackHigh = c.high;
    if (c.close > e50 * 1.002) {
      return {
        valid: false,
        metrics: m,
        pullbackId: "",
        structureLevel: priorSwingHigh,
        pullbackAnchorPrice: m.ema21,
        distanceToEma21Atr: 99,
        pullbackQuality: 0,
        reason: "15M pullback broke above EMA 50",
      };
    }
    const distAtr = (e21 - c.high) / m.atr14;
    if (distAtr < minEma21DistAtr) {
      minEma21DistAtr = distAtr;
    }
  }

  if (pullbackHigh > priorSwingHigh * 1.002) {
    return {
      valid: false,
      metrics: m,
      pullbackId: "",
      structureLevel: priorSwingHigh,
      pullbackAnchorPrice: m.ema21,
      distanceToEma21Atr: Math.max(0, minEma21DistAtr),
      pullbackQuality: 0,
      reason: "15M bearish lower-high structure invalidated",
    };
  }

  const hadImpulse = impulseTrough <= m.ema21 - 0.35 * m.atr14 && impulseTrough < m.close * 0.9995;
  const touchedEma21Zone = minEma21DistAtr <= tolAtr && m.close <= m.ema50 && m.close >= m.ema21 - 1.5 * m.atr14;
  if (!hadImpulse || !touchedEma21Zone) {
    return {
      valid: false,
      metrics: m,
      pullbackId: "",
      structureLevel: Math.min(priorSwingHigh, pullbackHigh),
      pullbackAnchorPrice: m.ema21,
      distanceToEma21Atr: Math.max(0, minEma21DistAtr),
      pullbackQuality: 0,
      reason: !hadImpulse ? "no prior bearish impulse below EMA 21" : "15M price not in EMA 21 pullback zone",
    };
  }

  const touchTightness = clamp01(1 - Math.max(0, minEma21DistAtr) / tolAtr);
  const ema50Buffer = clamp01(((m.ema50 - pullbackHigh) / m.atr14 + 0.25) / 1.25);
  const rsiReset = clamp01(1 - Math.abs(m.rsi14 - 52) / 22);
  const pullbackQuality = clamp01(touchTightness * 0.45 + ema50Buffer * 0.35 + rsiReset * 0.2);

  return {
    valid: true,
    metrics: m,
    pullbackId: `${symbol}:SHORT:${impulseTroughTs}`,
    structureLevel: pullbackHigh,
    pullbackAnchorPrice: m.ema21,
    distanceToEma21Atr: Math.max(0, minEma21DistAtr),
    pullbackQuality,
  };
}

export interface Entry5mResult {
  confirmed: boolean;
  metrics: TimeframeMetrics | null;
  candleQuality: number;
  structureExtreme: number;
  reason?: string;
}

export function detect5mEntryConfirmation(
  k5: Candle[],
  direction: "LONG" | "SHORT",
  S: Settings
): Entry5mResult {
  const m = computeTimeframeMetrics(k5, S);
  if (!m || m.atr14 <= 0 || m.volSma20 <= 0) {
    return { confirmed: false, metrics: null, candleQuality: 0, structureExtreme: 0, reason: "insufficient 5M history" };
  }

  const n = k5.length;
  const last = k5[n - 1];
  const prev = k5[n - 2];
  const rng = Math.max(last.high - last.low, 1e-12);
  const body = Math.abs(last.close - last.open);
  const bodyRatio = body / rng;

  if (m.volRatio < S.volume_mult_min) {
    return {
      confirmed: false,
      metrics: m,
      candleQuality: 0,
      structureExtreme: direction === "LONG" ? Math.min(last.low, prev.low) : Math.max(last.high, prev.high),
      reason: `weak 5M volume (${m.volRatio.toFixed(2)}x < ${S.volume_mult_min}x SMA20)`,
    };
  }

  if (direction === "LONG") {
    const closePos = (last.close - last.low) / rng;
    const candleOk =
      last.close > last.open &&
      last.close > prev.close &&
      bodyRatio >= 0.32 &&
      closePos >= 0.58;
    const emaOk = last.close > m.ema50 && last.close >= m.ema9 * 0.999 && last.close >= m.ema21 * 0.9985;
    const rsiOk = m.rsi14 >= S.rsi_long_min && m.rsi14 <= S.rsi_long_max;
    const candleQuality = clamp01(bodyRatio * 0.55 + closePos * 0.45);
    const structureExtreme = Math.min(...k5.slice(-5).map((c) => c.low));

    if (!candleOk || !emaOk || !rsiOk) {
      return {
        confirmed: false,
        metrics: m,
        candleQuality,
        structureExtreme,
        reason: !candleOk
          ? "no bullish 5M confirmation candle"
          : !emaOk
          ? "5M close did not reclaim EMA 9/21/50"
          : `5M RSI (${m.rsi14.toFixed(1)}) outside LONG band`,
      };
    }
    return { confirmed: true, metrics: m, candleQuality, structureExtreme };
  }

  // SHORT confirmation
  const closePos = (last.high - last.close) / rng;
  const candleOk =
    last.close < last.open &&
    last.close < prev.close &&
    bodyRatio >= 0.32 &&
    closePos >= 0.58;
  const emaOk = last.close < m.ema50 && last.close <= m.ema9 * 1.001 && last.close <= m.ema21 * 1.0015;
  const rsiOk = m.rsi14 >= S.rsi_short_min && m.rsi14 <= S.rsi_short_max;
  const candleQuality = clamp01(bodyRatio * 0.55 + closePos * 0.45);
  const structureExtreme = Math.max(...k5.slice(-5).map((c) => c.high));

  if (!candleOk || !emaOk || !rsiOk) {
    return {
      confirmed: false,
      metrics: m,
      candleQuality,
      structureExtreme,
      reason: !candleOk
        ? "no bearish 5M confirmation candle"
        : !emaOk
        ? "5M close did not reject below EMA 9/21/50"
        : `5M RSI (${m.rsi14.toFixed(1)}) outside SHORT band`,
    };
  }
  return { confirmed: true, metrics: m, candleQuality, structureExtreme };
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export interface SignalScoreBreakdown {
  trend_4h_1h: number;
  pullback_15m: number;
  confirm_5m: number;
  volume_confirm: number;
  risk_volatility: number;
}

export function scorePullbackDetailed(params: {
  direction: "LONG" | "SHORT";
  m4h: TimeframeMetrics;
  t1h: Trend1hResult;
  p15: Pullback15mResult;
  e5: Entry5mResult;
  rr: number;
  btcAligned: boolean;
  S: Settings;
}): { score: number; breakdown: SignalScoreBreakdown } {
  const { direction, m4h, t1h, p15, e5, rr, btcAligned, S } = params;
  const m1h = t1h.metrics!;
  const m15 = p15.metrics!;
  const m5 = e5.metrics!;

  // 1. 4H + 1H Trend Alignment & EMA Separation (0-25)
  const sep4h = m4h.atr14 > 0 ? clamp01((Math.abs(m4h.ema9 - m4h.ema21) / m4h.atr14) / 1.2) : 0.5;
  const trend4h1h = 12.5 * sep4h + 12.5 * clamp01(t1h.trendQuality);

  // 2. 15M Pullback Quality & Structure (0-25)
  const pullback15m = 25 * clamp01(p15.pullbackQuality);

  // 3. 5M Confirmation Candle & Momentum (0-20)
  const targetRsi = direction === "LONG" ? 54 : 46;
  const rsiScore = clamp01(1 - Math.abs(m5.rsi14 - targetRsi) / 22);
  const confirm5m = 14 * clamp01(e5.candleQuality) + 6 * rsiScore;

  // 4. Volume Confirmation vs Volume SMA 20 (0-15)
  const volQ = clamp01((m5.volRatio - Math.max(0.85, S.volume_mult_min * 0.85)) / 1.15);
  const volumeConfirm = 15 * volQ;

  // 5. Risk/Reward & Volatility/BTC Alignment (0-15)
  const rrQ = clamp01((rr - 1.5) / 1.0);
  const midAtr = (S.min_atr_pct_15m + S.max_atr_pct_15m) / 2;
  const halfAtr = Math.max((S.max_atr_pct_15m - S.min_atr_pct_15m) / 2, 0.05);
  const volBandQ = clamp01(1 - Math.abs(m15.atrPct - midAtr) / halfAtr);
  const riskVol = 7 * rrQ + 4 * volBandQ + 4 * (btcAligned && m1h.atrPct > 0 ? 1.0 : 0.45);

  const total = Math.round(Math.max(0, Math.min(100, trend4h1h + pullback15m + confirm5m + volumeConfirm + riskVol)) * 10) / 10;

  return {
    score: total,
    breakdown: {
      trend_4h_1h: Math.round(trend4h1h * 10) / 10,
      pullback_15m: Math.round(pullback15m * 10) / 10,
      confirm_5m: Math.round(confirm5m * 10) / 10,
      volume_confirm: Math.round(volumeConfirm * 10) / 10,
      risk_volatility: Math.round(riskVol * 10) / 10,
    },
  };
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
  score_breakdown?: SignalScoreBreakdown;
  pullback_id?: string;
  bar_ts?: number;
  setup: string;
  atr_pct_15m: number;
  htf_4h?: string;
  htf_1h?: string;
  status: string;
  created_ts: number;
  closed_ts: number | null;
  close_price: number | null;
  pnl_pct: number | null;
  pnl_usdt?: number | null;
  auto_trade: boolean;
  order_ids: Record<string, unknown>;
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

export interface PullbackEvalResult {
  candidate: SignalRecord | null;
  dir4h: "LONG" | "SHORT" | null;
  trend1h: "LONG" | "SHORT" | "NEUTRAL";
  pullback15m: Pullback15mResult | null;
  entry5m: Entry5mResult | null;
  atrPct15m: number;
  rsi5m: number | null;
  volRatio5m: number | null;
  rejectReason?: string;
}

export function evaluatePullbackFromCandles(
  symbol: string,
  k4h: Candle[],
  k1h: Candle[],
  k15: Candle[],
  k5: Candle[],
  btcBias4h: "LONG" | "SHORT" | "NEUTRAL",
  fundingRate: number,
  S: Settings,
  rejected?: ScanFunnelStats["rejected"]
): PullbackEvalResult {
  const d4 = evaluate4hDirection(k4h, S);
  if (!d4.direction || !d4.metrics) {
    if (rejected) rejected.dir_4h += 1;
    return {
      candidate: null,
      dir4h: null,
      trend1h: "NEUTRAL",
      pullback15m: null,
      entry5m: null,
      atrPct15m: 0,
      rsi5m: null,
      volRatio5m: null,
      rejectReason: d4.reason || "4H trend not established",
    };
  }
  const direction = d4.direction;

  const t1h = evaluate1hTrend(k1h, direction, S);
  if (!t1h.aligned) {
    if (rejected) rejected.trend_1h += 1;
    return {
      candidate: null,
      dir4h: direction,
      trend1h: "NEUTRAL",
      pullback15m: null,
      entry5m: null,
      atrPct15m: 0,
      rsi5m: null,
      volRatio5m: null,
      rejectReason: t1h.reason || "1H does not confirm 4H",
    };
  }

  const frPct = fundingRate * 100;
  const fundingOk = !(
    (direction === "LONG" && frPct > S.max_funding_rate_pct) ||
    (direction === "SHORT" && frPct < -S.max_funding_rate_pct)
  );
  const btcAligned = symbol === "BTCUSDT" || btcBias4h === "NEUTRAL" || btcBias4h === direction;
  const btcOk = !(S.use_btc_filter && symbol !== "BTCUSDT" && !btcAligned);
  if (!fundingOk || !btcOk) {
    if (rejected) rejected.funding_or_btc += 1;
    return {
      candidate: null,
      dir4h: direction,
      trend1h: direction,
      pullback15m: null,
      entry5m: null,
      atrPct15m: 0,
      rsi5m: null,
      volRatio5m: null,
      rejectReason: !fundingOk ? `funding crowded (${frPct.toFixed(3)}%)` : `conflicts BTC 4H (${btcBias4h})`,
    };
  }

  const p15 = detect15mPullback(symbol, k15, direction, S);
  const atrPct15m = p15.metrics?.atrPct ?? 0;
  if (!p15.valid || !p15.metrics) {
    if (rejected) rejected.pullback_15m += 1;
    return {
      candidate: null,
      dir4h: direction,
      trend1h: direction,
      pullback15m: p15,
      entry5m: null,
      atrPct15m,
      rsi5m: null,
      volRatio5m: null,
      rejectReason: p15.reason || "no valid 15M pullback",
    };
  }

  const e5 = detect5mEntryConfirmation(k5, direction, S);
  const rsi5m = e5.metrics ? Math.round(e5.metrics.rsi14 * 10) / 10 : null;
  const volRatio5m = e5.metrics ? Math.round(e5.metrics.volRatio * 100) / 100 : null;
  if (!e5.confirmed || !e5.metrics) {
    if (rejected) {
      if (e5.reason?.includes("volume")) rejected.volume_confirm += 1;
      else rejected.confirm_5m += 1;
    }
    return {
      candidate: null,
      dir4h: direction,
      trend1h: direction,
      pullback15m: p15,
      entry5m: e5,
      atrPct15m,
      rsi5m,
      volRatio5m,
      rejectReason: e5.reason || "awaiting 5M confirmation candle",
    };
  }

  // Risk Management: Structure + ATR stop-loss & Risk/Reward target (default 1:2)
  const last5 = k5[k5.length - 1];
  const entry = last5.close;
  const atr5 = e5.metrics.atr14;
  if (!Number.isFinite(entry) || entry <= 0 || atr5 <= 0) {
    if (rejected) rejected.rr_or_sl += 1;
    return {
      candidate: null,
      dir4h: direction,
      trend1h: direction,
      pullback15m: p15,
      entry5m: e5,
      atrPct15m,
      rsi5m,
      volRatio5m,
      rejectReason: "invalid entry or ATR",
    };
  }

  let sl: number;
  let risk: number;
  let tp: number;

  if (direction === "LONG") {
    const swingAnchor = Math.min(e5.structureExtreme, p15.structureLevel);
    const structSl = swingAnchor - 0.35 * atr5;
    sl = Math.min(structSl, entry - S.sl_atr_mult * atr5);
    // Keep SL bounded by EMA 50 or swing structure when valid; validate placement strictly below entry
    risk = entry - sl;
    if (!Number.isFinite(sl) || sl <= 0 || risk <= 0) {
      if (rejected) rejected.rr_or_sl += 1;
      return {
        candidate: null,
        dir4h: direction,
        trend1h: direction,
        pullback15m: p15,
        entry5m: e5,
        atrPct15m,
        rsi5m,
        volRatio5m,
        rejectReason: "invalid LONG stop-loss placement",
      };
    }
    tp = entry + risk * S.min_rr;
  } else {
    const swingAnchor = Math.max(e5.structureExtreme, p15.structureLevel);
    const structSl = swingAnchor + 0.35 * atr5;
    sl = Math.max(structSl, entry + S.sl_atr_mult * atr5);
    risk = sl - entry;
    if (!Number.isFinite(sl) || sl <= 0 || risk <= 0) {
      if (rejected) rejected.rr_or_sl += 1;
      return {
        candidate: null,
        dir4h: direction,
        trend1h: direction,
        pullback15m: p15,
        entry5m: e5,
        atrPct15m,
        rsi5m,
        volRatio5m,
        rejectReason: "invalid SHORT stop-loss placement",
      };
    }
    tp = entry - risk * S.min_rr;
  }

  const slPct = (risk / entry) * 100;
  if (slPct < S.min_sl_pct || slPct > S.max_sl_pct) {
    if (rejected) rejected.rr_or_sl += 1;
    return {
      candidate: null,
      dir4h: direction,
      trend1h: direction,
      pullback15m: p15,
      entry5m: e5,
      atrPct15m,
      rsi5m,
      volRatio5m,
      rejectReason: `stop distance (${slPct.toFixed(2)}%) outside [${S.min_sl_pct}%, ${S.max_sl_pct}%]`,
    };
  }

  const rr = Math.abs(tp - entry) / risk;
  if (rr < S.min_rr - 1e-6) {
    if (rejected) rejected.rr_or_sl += 1;
    return {
      candidate: null,
      dir4h: direction,
      trend1h: direction,
      pullback15m: p15,
      entry5m: e5,
      atrPct15m,
      rsi5m,
      volRatio5m,
      rejectReason: `R:R (${rr.toFixed(2)}) < ${S.min_rr}`,
    };
  }

  const { score, breakdown } = scorePullbackDetailed({
    direction,
    m4h: d4.metrics,
    t1h,
    p15,
    e5,
    rr: S.min_rr,
    btcAligned,
    S,
  });
  if (score < S.min_score) {
    if (rejected) rejected.low_score += 1;
    return {
      candidate: null,
      dir4h: direction,
      trend1h: direction,
      pullback15m: p15,
      entry5m: e5,
      atrPct15m,
      rsi5m,
      volRatio5m,
      rejectReason: `score (${score}) < ${S.min_score}`,
    };
  }

  const cand: SignalRecord = {
    id: crypto.randomUUID(),
    symbol,
    direction,
    entry: round8(entry),
    sl: round8(sl),
    tp: round8(tp),
    rr: S.min_rr,
    score,
    score_breakdown: breakdown,
    pullback_id: p15.pullbackId,
    bar_ts: last5.time,
    setup: "EMA_PULLBACK",
    atr_pct_15m: Math.round(atrPct15m * 1000) / 1000,
    htf_4h: direction,
    htf_1h: direction,
    status: "OPEN",
    created_ts: nowMs(),
    closed_ts: null,
    close_price: null,
    pnl_pct: null,
    auto_trade: false,
    order_ids: {},
  };

  return {
    candidate: cand,
    dir4h: direction,
    trend1h: direction,
    pullback15m: p15,
    entry5m: e5,
    atrPct15m,
    rsi5m,
    volRatio5m,
  };
}

// ---------------------------------------------------------------------------
// Smart Coin Scanner: Top 100 Active -> Best 30 Shortlist -> 4H/1H/15M/5M Eval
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

export type OpportunityState =
  | "READY"
  | "APPROACHING"
  | "BUILDING"
  | "INVALID"
  | "EXPIRED"
  | "COOLDOWN"
  | "SIGNALED";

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
  setup_bias: "LONG" | "SHORT" | "NEUTRAL";
  setup_type: "EMA_PULLBACK" | "NONE";
  setup_state: OpportunityState;
  entry_level: number | null;
  sl_est: number | null;
  tp_est: number | null;
  proximity_pct: number | null;
  dir_4h: "LONG" | "SHORT" | "NEUTRAL";
  trend_1h: "LONG" | "SHORT" | "NEUTRAL";
  rsi_5m: number | null;
  atr_pct_15m: number | null;
  volume_ratio: number | null;
  invalid_reason?: string;
  last_eval_ts: number;
}

export interface DiscoveryState {
  ts: number;
  last_reeval_ts: number;
  universe_count: number;
  pool: DiscoveryCoin[];
}

export interface PriorityWatchlistEntry extends WatchlistRow {
  rank: number;
  discovery_score: number;
  opportunity_score: number;
  setup_bias: "LONG" | "SHORT" | "NEUTRAL";
  setup_type: "EMA_PULLBACK" | "NONE";
  setup_state: OpportunityState;
  entry_level: number | null;
  sl_est: number | null;
  tp_est: number | null;
  proximity_pct: number | null;
  dir_4h: "LONG" | "SHORT" | "NEUTRAL";
  trend_1h: "LONG" | "SHORT" | "NEUTRAL";
  rsi_5m: number | null;
  atr_pct_15m: number | null;
  volume_ratio: number | null;
  added_ts: number;
  last_checked_ts: number;
  last_bar_ts: number;
  promoted_from_rank?: number;
}

export interface PriorityWatchlistState {
  ts: number;
  last_5m_bar_ts: number;
  last_replacement_ts: number;
  items: PriorityWatchlistEntry[];
}

const _TICKER_CACHE = { ts: 0, rows: [] as any[] };
const _MARK_CACHE = { ts: 0, map: new Map<string, { markPrice: number; fundingRate: number }>() };
let _INFLIGHT_TICKERS: Promise<any[]> | null = null;
let _INFLIGHT_MARK: Promise<Map<string, { markPrice: number; fundingRate: number }>> | null = null;

export async function tickersCached(ttl = 10): Promise<any[]> {
  const nowSec = Date.now() / 1000;
  if (nowSec - _TICKER_CACHE.ts < ttl && _TICKER_CACHE.rows.length > 0) {
    DIAG.api.cache_hits += 1;
    return _TICKER_CACHE.rows;
  }
  if (_INFLIGHT_TICKERS) return _INFLIGHT_TICKERS;
  _INFLIGHT_TICKERS = (async () => {
    DIAG.api.cache_misses += 1;
    try {
      const rows = await MARKET.ticker24hr();
      if (Array.isArray(rows)) {
        _TICKER_CACHE.ts = Date.now() / 1000;
        _TICKER_CACHE.rows = rows;
      }
      return _TICKER_CACHE.rows;
    } finally {
      _INFLIGHT_TICKERS = null;
    }
  })();
  return _INFLIGHT_TICKERS;
}

export async function allMarkPricesCached(
  ttl = 3
): Promise<Map<string, { markPrice: number; fundingRate: number }>> {
  const nowSec = Date.now() / 1000;
  if (nowSec - _MARK_CACHE.ts < ttl && _MARK_CACHE.map.size > 0) {
    DIAG.api.cache_hits += 1;
    return _MARK_CACHE.map;
  }
  if (_INFLIGHT_MARK) return _INFLIGHT_MARK;
  _INFLIGHT_MARK = (async () => {
    DIAG.api.cache_misses += 1;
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
      _INFLIGHT_MARK = null;
    }
  })();
  return _INFLIGHT_MARK;
}

const _BTC_4H_CACHE = { ts: 0, bias: "NEUTRAL" as "LONG" | "SHORT" | "NEUTRAL" };

async function getBtc4hBias(S: Settings): Promise<"LONG" | "SHORT" | "NEUTRAL"> {
  const nowSec = Date.now() / 1000;
  if (nowSec - _BTC_4H_CACHE.ts < 60) {
    return _BTC_4H_CACHE.bias;
  }
  try {
    const k4h = await closedCandles("BTCUSDT", S.tf_direction, 80);
    const res = evaluate4hDirection(k4h, S);
    const bias = res.direction || "NEUTRAL";
    _BTC_4H_CACHE.ts = nowSec;
    _BTC_4H_CACHE.bias = bias;
    return bias;
  } catch {
    return _BTC_4H_CACHE.bias;
  }
}

export const DISCOVERY_STATE: DiscoveryState = loadJson<DiscoveryState>(F_DISCOVERY, {
  ts: 0,
  last_reeval_ts: 0,
  universe_count: 0,
  pool: [],
});

export const WATCHLIST_STATE: PriorityWatchlistState = loadJson<PriorityWatchlistState>(F_WATCHLIST, {
  ts: 0,
  last_5m_bar_ts: 0,
  last_replacement_ts: 0,
  items: [],
});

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
  barTs = 0
): PriorityWatchlistEntry {
  const now = nowMs();
  return {
    symbol: coin.symbol,
    category: coin.category,
    volume_usdt: coin.volume_usdt,
    price: coin.price,
    last_price: coin.price,
    direction: coin.setup_bias === "LONG" ? "BUY" : coin.setup_bias === "SHORT" ? "SELL" : coin.change_pct >= 0 ? "BUY" : "SELL",
    change_pct: coin.change_pct,
    range_pct: coin.range_pct,
    movement_score: coin.opportunity_score,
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
    dir_4h: coin.dir_4h,
    trend_1h: coin.trend_1h,
    rsi_5m: coin.rsi_5m,
    atr_pct_15m: coin.atr_pct_15m,
    volume_ratio: coin.volume_ratio,
    added_ts: prev?.added_ts ?? now,
    last_checked_ts: now,
    last_bar_ts: barTs || prev?.last_bar_ts || 0,
    promoted_from_rank: promotedFromRank ?? prev?.promoted_from_rank,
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
      const base = stripUsdt(sym);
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
      if (rangePct < 0.35 || rangePct > 45) continue;

      const fundingPct = (markMap.get(sym)?.fundingRate ?? 0) * 100;
      if (Math.abs(fundingPct) > S.max_funding_rate_pct * 2.5) continue;

      const liqScore = clamp01((Math.log10(Math.max(vol, 1)) - 6.3) / 3.2);
      const spreadScore = spreadPct === null ? 0.7 : clamp01(1 - spreadPct / Math.max(S.max_spread_pct, 0.01));
      const volSweet = clamp01(1 - Math.abs(rangePct - 6.0) / 10.0);
      const moveSweet = clamp01(Math.abs(changePct) / 6.0);
      const fundScore = clamp01(1 - Math.abs(fundingPct) / Math.max(S.max_funding_rate_pct * 2, 0.05));
      const discoveryScore =
        Math.round((liqScore * 45 + spreadScore * 20 + volSweet * 15 + moveSweet * 10 + fundScore * 10) * 10) / 10;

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
        opportunity_score: prev?.opportunity_score ?? Math.round(discoveryScore * 0.6 * 10) / 10,
        setup_bias: prev?.setup_bias ?? (changePct >= 0 ? "LONG" : "SHORT"),
        setup_type: prev?.setup_type ?? "NONE",
        setup_state: prev?.setup_state ?? "BUILDING",
        entry_level: prev?.entry_level ?? null,
        sl_est: prev?.sl_est ?? null,
        tp_est: prev?.tp_est ?? null,
        proximity_pct: prev?.proximity_pct ?? null,
        dir_4h: prev?.dir_4h ?? "NEUTRAL",
        trend_1h: prev?.trend_1h ?? "NEUTRAL",
        rsi_5m: prev?.rsi_5m ?? null,
        atr_pct_15m: prev?.atr_pct_15m ?? null,
        volume_ratio: prev?.volume_ratio ?? null,
        last_eval_ts: prev?.last_eval_ts ?? 0,
      });
    }

    discovered.sort((a, b) => b.discovery_score - a.discovery_score || b.volume_usdt - a.volume_usdt);
    const poolSize = Math.max(30, Math.min(200, Math.trunc(S.discovery_pool_size || 100)));
    DISCOVERY_STATE.pool = discovered.slice(0, poolSize);
    DISCOVERY_STATE.universe_count = universe.size;
    DISCOVERY_STATE.ts = nowMs();
    saveDiscoveryState();
    log.info(`[DISCOVERY] Top ${DISCOVERY_STATE.pool.length} active USDT-perp coins selected from ${universe.size} symbols`);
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
  const topN = Math.max(5, Math.min(60, Math.trunc(S.priority_watchlist_size || S.watchlist_top_n || 30)));
  if (WATCHLIST_STATE.items.length > 0) {
    return WATCHLIST_STATE.items.slice(0, topN);
  }
  return DISCOVERY_STATE.pool.slice(0, topN).map((c, idx) => _toPriorityEntry(c, idx + 1));
}

// ---------------------------------------------------------------------------
// Signals, Persistence, Duplicate/Pullback Guards & Top-3 Rotation
// ---------------------------------------------------------------------------
export const STATE = {
  signals: loadJson<SignalRecord[]>(F_SIGNALS, []),
};

export const RT = {
  last_scan: 0,
  scanning: true,
  started_loop: false,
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
} = { onSignalOpen: null };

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
    log.warning("direct notify failed:", e instanceof Error ? e.message : e);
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
      const label = status === "TP" ? "✅ TP Hit" : status === "SL" ? "❌ SL Hit" : `⚪ ${status}`;
      _notify(`${label} ${escHtml(stripUsdt(s.symbol))}`);
      emitUpdate("signal_close");
      if (openSignals().length < getSettings().max_active_signals) {
        scheduleSlotRotationScan();
      }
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
    const key = s.setup || "EMA_PULLBACK";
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

  await Promise.all(paperOpen.filter((s) => s.status === "OPEN").map((s) => _wickCheck(s)));
}

const _WICK_FROM = new Map<string, number>();

async function _wickCheck(s: SignalRecord): Promise<void> {
  const firstFull = Math.floor(Number(s.created_ts) / 60_000) * 60_000 + 60_000;
  const from = Math.max(firstFull, _WICK_FROM.get(s.id) ?? 0);
  if (nowMs() < from) return;
  let rows: any[];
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
  if (!Array.isArray(rows)) return;
  const long_ = s.direction === "LONG";
  for (const r of rows) {
    const high = Number(r[2]);
    const low = Number(r[3]);
    const slHit = long_ ? low <= s.sl : high >= s.sl;
    const tpHit = long_ ? high >= s.tp : low <= s.tp;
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
  _WICK_FROM.set(s.id, Math.floor(nowMs() / 60_000) * 60_000);
}

async function _refreshEntry(cand: SignalRecord, S: Settings): Promise<SignalRecord | null> {
  let mark: number;
  try {
    const mp = await MARKET.markPrice(cand.symbol);
    mark = Number(mp.markPrice);
  } catch (e) {
    log.debug("mark price", cand.symbol, e instanceof Error ? e.message : e);
    return cand;
  }
  if (!Number.isFinite(mark) || mark <= 0) return null;
  const long_ = cand.direction === "LONG";
  const plannedRisk = Math.abs(cand.entry - cand.sl);
  const risk = long_ ? mark - cand.sl : cand.sl - mark;
  if (risk <= 0 || plannedRisk <= 0 || Math.abs(mark - cand.entry) > 0.5 * plannedRisk) {
    return null;
  }
  const slPct = (risk / mark) * 100;
  if (slPct < S.min_sl_pct || slPct > S.max_sl_pct) return null;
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
const _consumedPullbacks = new Set<string>();

function _currentClosed5mBarTs(): number {
  return Math.floor(nowMs() / 300_000) * 300_000 - 300_000;
}

function _markSentBar(symbol: string, direction: string, barTs: number, pullbackId?: string): void {
  const key = `${symbol}:${direction}:${barTs}`;
  _sentBarKeys.add(key);
  if (_sentBarKeys.size > 500) {
    const first = _sentBarKeys.values().next().value;
    if (first) _sentBarKeys.delete(first);
  }
  if (pullbackId) {
    _consumedPullbacks.add(pullbackId);
    if (_consumedPullbacks.size > 500) {
      const firstPb = _consumedPullbacks.values().next().value;
      if (firstPb) _consumedPullbacks.delete(firstPb);
    }
  }
}

let _slotTimer: ReturnType<typeof setTimeout> | null = null;
export function scheduleSlotRotationScan(): void {
  if (!RT.started_loop || !RT.scanning) return;
  if (_slotTimer) return;
  _slotTimer = setTimeout(() => {
    _slotTimer = null;
    if (RT.scanning && !_scanRunning && !_monitorRunning && openSignals().length < getSettings().max_active_signals) {
      log.info("[ROTATION] Signal slot opened — triggering shortlist re-evaluation");
      void scanOnce(true);
    }
  }, 500);
}

export function hasDuplicateSignal(
  cand: Pick<SignalRecord, "symbol" | "direction" | "bar_ts" | "setup" | "pullback_id">,
  signals: SignalRecord[],
  sentBarKeys: Set<string>,
  preventDuplicate = true,
  consumedPullbacks: Set<string> = _consumedPullbacks
): string | null {
  // Never allow two active signals on the same symbol
  if (signals.some((s) => s.status === "OPEN" && s.symbol === cand.symbol)) {
    return "open_symbol";
  }
  if (!preventDuplicate) return null;

  // Never allow repeated signals from the exact same 15m pullback (even across restarts via signals.json)
  if (cand.pullback_id) {
    if (consumedPullbacks.has(cand.pullback_id)) {
      return "same_pullback";
    }
    if (signals.some((s) => s.pullback_id === cand.pullback_id && s.symbol === cand.symbol && s.direction === cand.direction)) {
      return "same_pullback";
    }
  }

  // Never allow duplicate signals on the same 5m bar
  if (cand.bar_ts) {
    if (sentBarKeys.has(`${cand.symbol}:${cand.direction}:${cand.bar_ts}`)) {
      return "same_candle";
    }
    if (signals.some((s) => s.symbol === cand.symbol && s.bar_ts === cand.bar_ts)) {
      return "same_candle";
    }
  }

  const recentCutoff = nowMs() - 295_000;
  if (
    signals.some(
      (s) =>
        s.symbol === cand.symbol &&
        s.direction === cand.direction &&
        Number(s.created_ts || 0) >= recentCutoff
    )
  ) {
    return "same_candle";
  }
  return null;
}

export function selectRotationCandidates(
  candidates: SignalRecord[],
  existingSignals: SignalRecord[],
  S: Settings,
  sentBarKeys: Set<string> = _sentBarKeys,
  consumedPullbacks: Set<string> = _consumedPullbacks
): { selected: SignalRecord[]; skippedDuplicates: number; skippedSlotCap: number } {
  const bestBySymbol = new Map<string, SignalRecord>();
  let skippedDuplicates = 0;

  for (const c of candidates) {
    if (c.score < S.min_score) continue;
    const prev = bestBySymbol.get(c.symbol);
    if (prev) {
      skippedDuplicates += 1;
      if (c.score > prev.score) {
        bestBySymbol.set(c.symbol, c);
      }
    } else {
      bestBySymbol.set(c.symbol, c);
    }
  }

  const eligible: SignalRecord[] = [];
  for (const cand of bestBySymbol.values()) {
    const dup = hasDuplicateSignal(
      cand,
      existingSignals,
      sentBarKeys,
      S.prevent_duplicate_signals ?? true,
      consumedPullbacks
    );
    if (dup) {
      skippedDuplicates += 1;
      continue;
    }
    eligible.push(cand);
  }

  eligible.sort((a, b) => b.score - a.score);

  const openCount = existingSignals.filter((s) => s.status === "OPEN").length;
  const freeSlots = Math.max(0, Math.trunc(S.max_active_signals || 3) - openCount);
  const selected = eligible.slice(0, freeSlots);
  const skippedSlotCap = Math.max(0, eligible.length - selected.length);

  return { selected, skippedDuplicates, skippedSlotCap };
}

interface EvalOutcome {
  coin: DiscoveryCoin;
  candidate: SignalRecord | null;
  barTs: number;
}

async function evaluateCoinPullback(
  baseCoin: DiscoveryCoin,
  S: Settings,
  btcBias4h: "LONG" | "SHORT" | "NEUTRAL",
  fundingMap: Map<string, number>,
  openSyms: Set<string>,
  rejected?: ScanFunnelStats["rejected"],
  include5m = true
): Promise<EvalOutcome> {
  const now = nowMs();
  const coin: DiscoveryCoin = { ...baseCoin, last_eval_ts: now, invalid_reason: undefined };

  if (openSyms.has(coin.symbol) || inCooldown(coin.symbol, S)) {
    if (rejected) rejected.cooldown_or_open += 1;
    coin.setup_state = "COOLDOWN";
    coin.invalid_reason = openSyms.has(coin.symbol) ? "active signal open" : "in cooldown";
    coin.opportunity_score = 0;
    return { coin, candidate: null, barTs: 0 };
  }

  const [k4h, k1h, k15] = await Promise.all([
    closedCandles(coin.symbol, S.tf_direction, 100),
    closedCandles(coin.symbol, S.tf_trend, 100),
    closedCandles(coin.symbol, S.tf_pullback, 100),
  ]);

  const d4 = evaluate4hDirection(k4h, S);
  if (!d4.direction) {
    if (rejected) rejected.dir_4h += 1;
    coin.dir_4h = "NEUTRAL";
    coin.trend_1h = "NEUTRAL";
    coin.setup_bias = "NEUTRAL";
    coin.setup_type = "NONE";
    coin.setup_state = "INVALID";
    coin.invalid_reason = d4.reason || "4H direction neutral";
    coin.opportunity_score = Math.round(coin.discovery_score * 0.25 * 10) / 10;
    return { coin, candidate: null, barTs: 0 };
  }
  const direction = d4.direction;
  coin.dir_4h = direction;
  coin.setup_bias = direction;

  const t1h = evaluate1hTrend(k1h, direction, S);
  if (!t1h.aligned) {
    if (rejected) rejected.trend_1h += 1;
    coin.trend_1h = "NEUTRAL";
    coin.setup_type = "NONE";
    coin.setup_state = "INVALID";
    coin.invalid_reason = t1h.reason || "1H trend unaligned";
    coin.opportunity_score = Math.round((coin.discovery_score * 0.35 + t1h.trendQuality * 15) * 10) / 10;
    return { coin, candidate: null, barTs: 0 };
  }
  coin.trend_1h = direction;

  const p15 = detect15mPullback(coin.symbol, k15, direction, S);
  if (p15.metrics) {
    coin.atr_pct_15m = Math.round(p15.metrics.atrPct * 1000) / 1000;
    coin.price = p15.metrics.close;
  }

  const frDecimal = fundingMap.get(coin.symbol) ?? coin.funding_rate_pct / 100;
  coin.funding_rate_pct = Math.round(frDecimal * 100 * 10000) / 10000;

  if (!include5m) {
    // Ranking phase across Top 100 pool: rank clean 4H+1H trends + 15M EMA21 proximity + liquidity
    const m15 = p15.metrics;
    const ema21 = m15?.ema21 ?? coin.price;
    const distPct = coin.price > 0 ? (Math.abs(coin.price - ema21) / coin.price) * 100 : 99;
    coin.proximity_pct = Math.round(distPct * 1000) / 1000;
    coin.entry_level = round8(ema21);
    if (m15 && m15.atr14 > 0) {
      const slDist = Math.max(S.sl_atr_mult * m15.atr14, coin.price * (S.min_sl_pct / 100));
      coin.sl_est = round8(direction === "LONG" ? coin.price - slDist : coin.price + slDist);
      coin.tp_est = round8(direction === "LONG" ? coin.price + slDist * S.min_rr : coin.price - slDist * S.min_rr);
    }
    const proxScore = clamp01(1 - distPct / 1.8) * 30;
    const pbBonus = p15.valid ? 25 + p15.pullbackQuality * 15 : Math.max(0, 15 - distPct * 5);
    const liqPart = coin.discovery_score * 0.15;
    const trendPart = t1h.trendQuality * 15;
    coin.setup_type = "EMA_PULLBACK";
    coin.setup_state = p15.valid ? "APPROACHING" : distPct <= 1.2 ? "BUILDING" : "BUILDING";
    coin.opportunity_score = Math.round(Math.min(99, liqPart + trendPart + proxScore + pbBonus) * 10) / 10;
    return { coin, candidate: null, barTs: k15[k15.length - 1]?.time ?? 0 };
  }

  const k5 = await closedCandles(coin.symbol, S.tf_entry, 100);
  if (!validateCandles(k5, 55)) {
    if (rejected) rejected.confirm_5m += 1;
    coin.setup_state = "INVALID";
    coin.invalid_reason = "insufficient 5M history";
    return { coin, candidate: null, barTs: 0 };
  }

  const evalRes = evaluatePullbackFromCandles(
    coin.symbol,
    k4h,
    k1h,
    k15,
    k5,
    btcBias4h,
    frDecimal,
    S,
    rejected
  );

  const last5 = k5[k5.length - 1];
  const barTs = last5.time;
  coin.price = last5.close;
  coin.rsi_5m = evalRes.rsi5m;
  coin.volume_ratio = evalRes.volRatio5m;

  if (evalRes.candidate) {
    const c = evalRes.candidate;
    coin.setup_bias = c.direction;
    coin.setup_type = "EMA_PULLBACK";
    coin.setup_state = "READY";
    coin.opportunity_score = c.score;
    coin.entry_level = c.entry;
    coin.sl_est = c.sl;
    coin.tp_est = c.tp;
    coin.proximity_pct = 0;
    return { coin, candidate: c, barTs };
  }

  const ema21 = p15.metrics?.ema21 ?? last5.close;
  const distPct = last5.close > 0 ? (Math.abs(last5.close - ema21) / last5.close) * 100 : 99;
  coin.entry_level = round8(ema21);
  coin.proximity_pct = Math.round(distPct * 1000) / 1000;

  if (!p15.valid) {
    coin.setup_type = "NONE";
    coin.setup_state = distPct > 2.5 ? "EXPIRED" : "BUILDING";
    coin.invalid_reason = evalRes.rejectReason;
    coin.opportunity_score = Math.round((coin.discovery_score * 0.35 + t1h.trendQuality * 20) * 10) / 10;
    return { coin, candidate: null, barTs };
  }

  // Valid 15M pullback waiting on 5M confirmation candle
  coin.setup_type = "EMA_PULLBACK";
  coin.setup_state = "APPROACHING";
  coin.invalid_reason = evalRes.rejectReason;
  const atr5 = p15.metrics ? p15.metrics.atr14 * 0.5 : last5.close * 0.004;
  coin.sl_est = round8(direction === "LONG" ? p15.structureLevel - 0.35 * atr5 : p15.structureLevel + 0.35 * atr5);
  const riskEst = Math.abs(last5.close - coin.sl_est);
  coin.tp_est = round8(direction === "LONG" ? last5.close + riskEst * S.min_rr : last5.close - riskEst * S.min_rr);
  coin.opportunity_score = Math.round(Math.min(79.5, 45 + p15.pullbackQuality * 25 + t1h.trendQuality * 10) * 10) / 10;
  return { coin, candidate: null, barTs };
}

export async function reevaluatePool(force = false): Promise<PriorityWatchlistEntry[]> {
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

    const [btcBias4h, markMap] = await Promise.all([
      getBtc4hBias(S),
      allMarkPricesCached(8).catch(() => new Map<string, { markPrice: number; fundingRate: number }>()),
    ]);
    const fundingMap = new Map<string, number>();
    for (const [k, v] of markMap.entries()) fundingMap.set(k, v.fundingRate);
    const openSyms = new Set(openSignals().map((s) => s.symbol));

    const concurrency = Math.max(1, Math.min(12, Math.trunc(S.scan_concurrency || 5)));
    const updatedPool = await mapWithConcurrency(DISCOVERY_STATE.pool, concurrency, async (coin) => {
      try {
        const res = await evaluateCoinPullback(coin, S, btcBias4h, fundingMap, openSyms, undefined, false);
        return res.coin;
      } catch (e) {
        log.debug("[RANK] eval failed", coin.symbol, e instanceof Error ? e.message : e);
        return { ...coin, last_eval_ts: nowMs() };
      }
    });

    updatedPool.sort((a, b) => b.opportunity_score - a.opportunity_score || b.discovery_score - a.discovery_score);
    DISCOVERY_STATE.pool = updatedPool;
    DISCOVERY_STATE.last_reeval_ts = nowMs();
    saveDiscoveryState();

    const topN = Math.max(5, Math.min(60, Math.trunc(S.priority_watchlist_size || S.watchlist_top_n || 30)));
    const prevMap = new Map(WATCHLIST_STATE.items.map((it) => [it.symbol, it]));
    const valid = updatedPool.filter(
      (c) => c.setup_state === "READY" || c.setup_state === "APPROACHING" || c.setup_state === "BUILDING"
    );
    const shortlisted = (valid.length >= topN ? valid : updatedPool).slice(0, topN);
    const nextItems = shortlisted.map((c, idx) => {
      const prev = prevMap.get(c.symbol);
      const poolRank = updatedPool.findIndex((p) => p.symbol === c.symbol) + 1;
      return _toPriorityEntry(
        c,
        idx + 1,
        prev,
        prev ? prev.promoted_from_rank : poolRank,
        WATCHLIST_STATE.last_5m_bar_ts
      );
    });

    WATCHLIST_STATE.items = nextItems;
    WATCHLIST_STATE.ts = nowMs();
    RT.watchlist = nextItems;
    saveWatchlistState();
    log.info(`[RANK] Shortlisted best ${nextItems.length} coins from ${updatedPool.length}-coin discovery pool`);
    emitUpdate("reeval");
    return nextItems;
  } finally {
    _reevalRunning = false;
  }
}

async function replaceInvalidShortlistItems(
  removedReasons: Map<string, string>,
  S: Settings,
  btcBias4h: "LONG" | "SHORT" | "NEUTRAL",
  fundingMap: Map<string, number>,
  openSyms: Set<string>,
  barTs: number
): Promise<void> {
  const topN = Math.max(5, Math.min(60, Math.trunc(S.priority_watchlist_size || S.watchlist_top_n || 30)));
  if (WATCHLIST_STATE.items.length >= topN && removedReasons.size === 0) return;

  const activeSet = new Set(WATCHLIST_STATE.items.map((i) => i.symbol));
  const candidatesPool = DISCOVERY_STATE.pool
    .filter(
      (c) =>
        !activeSet.has(c.symbol) &&
        !removedReasons.has(c.symbol) &&
        !openSyms.has(c.symbol) &&
        !inCooldown(c.symbol, S)
    )
    .sort((a, b) => b.opportunity_score - a.opportunity_score || b.discovery_score - a.discovery_score);

  for (let i = 0; i < candidatesPool.length && WATCHLIST_STATE.items.length < topN; i++) {
    const poolCoin = candidatesPool[i];
    let freshCoin = poolCoin;
    if (nowMs() - poolCoin.last_eval_ts > 300_000) {
      try {
        const res = await evaluateCoinPullback(poolCoin, S, btcBias4h, fundingMap, openSyms, undefined, false);
        freshCoin = res.coin;
        const pIdx = DISCOVERY_STATE.pool.findIndex((p) => p.symbol === freshCoin.symbol);
        if (pIdx >= 0) DISCOVERY_STATE.pool[pIdx] = freshCoin;
      } catch {
        continue;
      }
    }
    if (
      freshCoin.setup_state !== "READY" &&
      freshCoin.setup_state !== "APPROACHING" &&
      freshCoin.setup_state !== "BUILDING"
    ) {
      continue;
    }

    const poolRank = DISCOVERY_STATE.pool.findIndex((p) => p.symbol === freshCoin.symbol) + 1;
    const entry = _toPriorityEntry(
      freshCoin,
      WATCHLIST_STATE.items.length + 1,
      undefined,
      poolRank > 0 ? poolRank : undefined,
      barTs
    );
    WATCHLIST_STATE.items.push(entry);
    activeSet.add(entry.symbol);
  }

  WATCHLIST_STATE.items.sort((a, b) => b.opportunity_score - a.opportunity_score);
  WATCHLIST_STATE.items.forEach((item, idx) => {
    item.rank = idx + 1;
  });

  if (removedReasons.size > 0) {
    WATCHLIST_STATE.last_replacement_ts = nowMs();
    saveDiscoveryState();
    saveWatchlistState();
  }
}

export async function scanOnce(forceMonitor = false): Promise<ScanFunnelStats | null> {
  if (_scanRunning || _monitorRunning) return DIAG.last_scan_stats;
  _scanRunning = true;
  _monitorRunning = true;
  emitUpdate("scan_start");
  const t0 = nowMs();
  try {
    const S = getSettings();

    // Stage 1: Smart Coin Scanner — Top 100 active USDT-M Futures
    const discIntervalMs = Math.max(0.5, Number(S.discovery_interval_hours || 4)) * 3_600_000;
    const targetPoolSize = Math.max(30, Math.min(200, Math.trunc(S.discovery_pool_size || 100)));
    const legacyPool =
      DISCOVERY_STATE.pool.length > 0 &&
      (DISCOVERY_STATE.pool.length < Math.min(targetPoolSize, 80) || !("dir_4h" in DISCOVERY_STATE.pool[0]));
    const didDiscovery = !DISCOVERY_STATE.pool.length || legacyPool || nowMs() - DISCOVERY_STATE.ts >= discIntervalMs;
    if (didDiscovery) {
      await runMarketDiscovery(true);
    }

    // Stage 2: Rank and shortlist best 30 coins via 4H -> 1H -> 15M EMA Pullback filters
    const reevalMs = Math.max(5, Number(S.reeval_interval_min || 15)) * 60_000;
    const targetWatchSize = Math.max(5, Math.min(60, Math.trunc(S.priority_watchlist_size || 30)));
    const legacyWatchlist =
      WATCHLIST_STATE.items.length > 0 &&
      (WATCHLIST_STATE.items.length < Math.min(targetWatchSize, DISCOVERY_STATE.pool.length) ||
        !("dir_4h" in WATCHLIST_STATE.items[0]));
    const didReeval =
      didDiscovery ||
      !WATCHLIST_STATE.items.length ||
      legacyWatchlist ||
      nowMs() - DISCOVERY_STATE.last_reeval_ts >= reevalMs;
    if (didReeval) {
      await reevaluatePool(true);
    }

    const barTs = _currentClosed5mBarTs();
    const isNew5mClose = barTs > WATCHLIST_STATE.last_5m_bar_ts;

    if (!forceMonitor && !isNew5mClose && !didReeval && RT.last_scan > 0) {
      return DIAG.last_scan_stats;
    }

    const rejected: ScanFunnelStats["rejected"] = {
      cooldown_or_open: 0,
      dir_4h: 0,
      trend_1h: 0,
      pullback_15m: 0,
      confirm_5m: 0,
      volume_confirm: 0,
      funding_or_btc: 0,
      rr_or_sl: 0,
      low_score: 0,
      duplicate: 0,
      error: 0,
    };

    const [btcBias4h, markMap] = await Promise.all([
      getBtc4hBias(S),
      allMarkPricesCached(8).catch(() => new Map<string, { markPrice: number; fundingRate: number }>()),
    ]);
    const fundingMap = new Map<string, number>();
    for (const [k, v] of markMap.entries()) fundingMap.set(k, v.fundingRate);
    const openSyms = new Set(openSignals().map((s) => s.symbol));

    // Stage 3: Evaluate best 30 shortlist using 4H -> 1H -> 15M -> 5M closed candles
    const keptItems: PriorityWatchlistEntry[] = [];
    const removedReasons = new Map<string, string>();
    const rawCandidates: SignalRecord[] = [];
    const ttlMs = Math.max(15, Number(S.opportunity_ttl_min || 120)) * 60_000;
    const concurrency = Math.max(1, Math.min(12, Math.trunc(S.scan_concurrency || 5)));

    const results = await mapWithConcurrency(WATCHLIST_STATE.items, concurrency, async (item) => {
      if (nowMs() - item.added_ts > ttlMs) {
        return { item, outcome: null as EvalOutcome | null, expired: true };
      }
      const poolCoin: DiscoveryCoin = DISCOVERY_STATE.pool.find((p) => p.symbol === item.symbol) || {
        symbol: item.symbol,
        category: item.category,
        volume_usdt: item.volume_usdt,
        price: item.price,
        change_pct: item.change_pct,
        range_pct: item.range_pct,
        spread_pct: item.spread_pct,
        funding_rate_pct: 0,
        discovery_score: item.discovery_score,
        opportunity_score: item.opportunity_score,
        setup_bias: item.setup_bias,
        setup_type: item.setup_type,
        setup_state: "BUILDING",
        entry_level: item.entry_level,
        sl_est: item.sl_est,
        tp_est: item.tp_est,
        proximity_pct: item.proximity_pct,
        dir_4h: item.dir_4h,
        trend_1h: item.trend_1h,
        rsi_5m: item.rsi_5m,
        atr_pct_15m: item.atr_pct_15m,
        volume_ratio: item.volume_ratio,
        last_eval_ts: item.last_checked_ts,
      };
      try {
        const outcome = await evaluateCoinPullback(poolCoin, S, btcBias4h, fundingMap, openSyms, rejected, true);
        return { item, outcome, expired: false };
      } catch (e) {
        rejected.error += 1;
        const msg = e instanceof Error ? e.message : String(e);
        log.debug("[MONITOR]", item.symbol, msg);
        recordDiagnostic("scanner", "warn", msg, item.symbol);
        return { item, outcome: null, expired: false };
      }
    });

    for (const res of results) {
      if (res.expired) {
        removedReasons.set(res.item.symbol, "shortlist TTL expired");
        continue;
      }
      if (!res.outcome) {
        keptItems.push(res.item);
        continue;
      }
      const { coin, candidate, barTs: evalBarTs } = res.outcome;
      const pIdx = DISCOVERY_STATE.pool.findIndex((p) => p.symbol === coin.symbol);
      if (pIdx >= 0) DISCOVERY_STATE.pool[pIdx] = coin;

      if (coin.setup_state === "INVALID" || coin.setup_state === "EXPIRED" || coin.setup_state === "COOLDOWN") {
        removedReasons.set(coin.symbol, coin.invalid_reason || coin.setup_state.toLowerCase());
      } else {
        keptItems.push(_toPriorityEntry(coin, res.item.rank, res.item, res.item.promoted_from_rank, evalBarTs || barTs));
      }

      if (candidate) {
        candidate.bar_ts = evalBarTs || barTs;
        rawCandidates.push(candidate);
      }
    }

    WATCHLIST_STATE.items = keptItems;
    WATCHLIST_STATE.last_5m_bar_ts = barTs;
    WATCHLIST_STATE.ts = nowMs();

    await replaceInvalidShortlistItems(removedReasons, S, btcBias4h, fundingMap, openSyms, barTs);

    // Stage 4: Top-3 Signal Rotation & Strict Duplicate / Same-Pullback Prevention
    const rotation = selectRotationCandidates(rawCandidates, STATE.signals, S, _sentBarKeys, _consumedPullbacks);
    rejected.duplicate += rotation.skippedDuplicates;

    let added = 0;
    for (let cand of rotation.selected) {
      const cBarTs = cand.bar_ts || barTs;
      const dupCheck = hasDuplicateSignal(cand, STATE.signals, _sentBarKeys, S.prevent_duplicate_signals ?? true, _consumedPullbacks);
      if (dupCheck) {
        rejected.duplicate += 1;
        continue;
      }
      if (S.auto_trade_enabled && (await _exchangeHasPosition(cand.symbol))) {
        rejected.cooldown_or_open += 1;
        _markSentBar(cand.symbol, cand.direction, cBarTs, cand.pullback_id);
        continue;
      }
      const refreshed = await _refreshEntry(cand, S);
      if (!refreshed) {
        rejected.rr_or_sl += 1;
        continue;
      }
      cand = refreshed;
      cand.auto_trade = Boolean(S.auto_trade_enabled);
      addSignal(cand);
      _markSentBar(cand.symbol, cand.direction, cBarTs, cand.pullback_id);
      openSyms.add(cand.symbol);
      added += 1;
      log.info(`[SIGNAL] ${cand.symbol} ${cand.direction} EMA_PULLBACK @ ${cand.entry} SL ${cand.sl} TP ${cand.tp} Score ${cand.score}`);

      const wIdx = WATCHLIST_STATE.items.findIndex((w) => w.symbol === cand.symbol);
      if (wIdx >= 0) {
        WATCHLIST_STATE.items[wIdx].setup_state = "SIGNALED";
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
      discovery_pool_count: DISCOVERY_STATE.pool.length,
      shortlist_count: WATCHLIST_STATE.items.length,
      candidates_found: rawCandidates.length,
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
  RT.started_loop = true;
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

export async function closeMonitorLoop(): Promise<void> {
  RT.started_loop = true;
  while (true) {
    try {
      if (openSignals().length > 0) {
        await _closePriceCheck();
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
  const slPx = _quantize(slF, flt.tick, rnd);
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

    // Check current mark after fill: NEVER widen/move SL farther away to hide a losing position
    let postMark = mark;
    try {
      const m2 = Number((await client.markPrice(symbol)).markPrice);
      if (Number.isFinite(m2) && m2 > 0) postMark = m2;
    } catch {
      // keep mark
    }
    if ((long_ && Number(slPx) >= postMark) || (!long_ && Number(slPx) <= postMark)) {
      throw new Error("mark already breached planned stop-loss; closing immediately instead of widening stop");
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
  if (_ALGO_HIT.has(order.algoStatus)) return true;
  const ap = Number(order.actualPrice || 0);
  return Number.isFinite(ap) && ap > 0;
}

async function _lastPrice(client: BinanceFuturesClient, s: SignalRecord): Promise<number> {
  try {
    return Number((await client.markPrice(s.symbol)).markPrice);
  } catch {
    return Number(s.entry);
  }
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
    closeSignal(s.id, "CLOSED", await _lastPrice(client, s), "(position closed on exchange)");
    return;
  }

  if (_ALGO_DEAD.has(slO?.algoStatus)) {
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
    closeSignal(s.id, "CLOSED", await _lastPrice(client, s), "(stop order lost, position flattened)");
    return;
  }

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
    strategy: S.strategy,
    timeframes: [S.tf_direction, S.tf_trend, S.tf_pullback, S.tf_entry],
    emas: [S.ema_fast, S.ema_pullback, S.ema_slow],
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
    min_score: S.min_score,
    min_rr: S.min_rr,
    auto_trade_enabled: S.auto_trade_enabled,
    users_auto_trade_enabled: S.users_auto_trade_enabled,
    testnet: S.testnet,
    keys_ok: new BinanceFuturesClient(Boolean(S.testnet)).hasKeys(),
    api_used_weight_1m: DIAG.api.used_weight_1m,
    api_cache_hits: DIAG.api.cache_hits,
    api_cache_misses: DIAG.api.cache_misses,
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
    await allMarkPricesCached(2).catch(() => undefined);
  }
  return getSignals(limit);
}

export async function getWatchlist(): Promise<PriorityWatchlistEntry[]> {
  const rows = WATCHLIST_STATE.items.map((r) => ({ ...r }));
  let live: Record<string, any> = {};
  try {
    const list = await tickersCached(3);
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
  if (_BTC_CACHE.data && nowSec - _BTC_CACHE.ts < 2) {
    return _BTC_CACHE.data;
  }
  try {
    const t = await MARKET.request<any>("GET", "/fapi/v1/ticker/24hr", { symbol: "BTCUSDT" });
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

  // 4. EMA Pullback Configuration Check
  const cfgOk = S.ema_fast < S.ema_pullback && S.ema_pullback < S.ema_slow && S.min_rr >= 1.5;
  checks.push({
    name: "EMA Pullback Config",
    ok: cfgOk,
    detail: cfgOk
      ? `EMA ${S.ema_fast}/${S.ema_pullback}/${S.ema_slow} · 4H→1H→15M→5M · Pool:${S.discovery_pool_size}→${S.priority_watchlist_size} · Score≥${S.min_score} · MaxOpen:${S.max_active_signals} · R:R 1:${S.min_rr}`
      : `Invalid EMA order (${S.ema_fast}/${S.ema_pullback}/${S.ema_slow})`,
  });

  return {
    ts: nowMs(),
    build: BUILD,
    strategy: S.strategy,
    scanning: RT.scanning,
    checks,
    scan_stats: DIAG.last_scan_stats,
    api: { ...DIAG.api },
    telegram: DIAG.telegram,
    trade: DIAG.trade,
    events: DIAG.events.slice(0, 30),
  };
}

export function recoverInterrupted(): void {
  // Re-hydrate consumed pullbacks from persisted signals across restarts
  for (const s of STATE.signals) {
    if (s.pullback_id) {
      _consumedPullbacks.add(s.pullback_id);
    }
    if (s.bar_ts) {
      _sentBarKeys.add(`${s.symbol}:${s.direction}:${s.bar_ts}`);
    }
  }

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
