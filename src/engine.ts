import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";

export const EVENTS = new EventEmitter();
EVENTS.setMaxListeners(100);
export function emitUpdate(reason: string): void {
  EVENTS.emit("update", { reason, ts: Date.now() });
}

export const BUILD = "NYC-4H-RANGE-v1";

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
    liquidity: number;
    spread: number;
    range_quality: number;
    range_proximity: number;
    rejection: number;
    rr_or_sl: number;
    duplicate: number;
    data: number;
    error: number;
  };
}

export function newRejected(): ScanFunnelStats["rejected"] {
  return {
    cooldown_or_open: 0, liquidity: 0, spread: 0, range_quality: 0, range_proximity: 0,
    rejection: 0, rr_or_sl: 0, duplicate: 0, data: 0, error: 0,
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
export const SETTINGS_VER = 12;

export interface Settings {
  settings_ver: number;
  // NYC midnight 4H range -> 5M rejection strategy
  range_timeframe: "4h";
  entry_timeframe: "5m";
  range_timezone: "America/New_York";
  range_proximity_pct: number;
  min_range_pct: number;
  max_range_pct: number;
  min_range_atr_ratio: number;
  max_range_atr_ratio: number;
  rejection_wick_ratio: number;
  min_rejection_body_pct: number;
  max_entry_chase_pct: number;
  sl_buffer_atr: number;
  min_rr: number;
  max_sl_pct: number;
  min_volume_usdt: number;
  max_spread_pct: number;
  scan_interval_s: number;
  cooldown_minutes: number;
  max_active_signals: number;
  max_watchlist_items: number;
  max_5m_candidates_per_cycle: number;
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
  range_timeframe: "4h", entry_timeframe: "5m", range_timezone: "America/New_York",
  range_proximity_pct: 0.20, min_range_pct: 0.35, max_range_pct: 8.0,
  min_range_atr_ratio: 0.8, max_range_atr_ratio: 5.0,
  rejection_wick_ratio: 1.35, min_rejection_body_pct: 0.08, max_entry_chase_pct: 0.15,
  sl_buffer_atr: 0.25, min_rr: 1.5, max_sl_pct: 2.5,
  min_volume_usdt: 0, max_spread_pct: 0.12,
  scan_interval_s: 30, cooldown_minutes: 20, max_active_signals: 5,
  max_watchlist_items: 80, max_5m_candidates_per_cycle: 35,
  auto_trade_enabled: false, users_auto_trade_enabled: true, testnet: true,
  leverage: 5, sizing_by_margin: false, margin_usdt: 10, risk_usdt: 10,
  max_open_positions: 3, daily_loss_limit_usdt: 0, trigger_on_last_price: true,
  require_approval: true,

};

let cachedSettings: Settings | null = null;
export function getSettings(): Settings {
  if (cachedSettings) return { ...cachedSettings };
  const raw = loadJson<Record<string, unknown> | null>(F_SETTINGS, null);
  const s: Settings = { ...DEFAULTS };
  // Version 12 is a hard strategy migration: do not carry old EMA/discovery settings forward.
  if (raw && Number(raw.settings_ver || 0) >= SETTINGS_VER) {
    for (const k of Object.keys(DEFAULTS)) if (k in raw) (s as any)[k] = raw[k];
  } else {
    saveJson(F_SETTINGS, s);
    log.info("[MIGRATION] Replaced legacy EMA/discovery settings with NYC 4H Range strategy defaults");
  }
  s.settings_ver = SETTINGS_VER;
  cachedSettings = { ...s };
  return { ...s };
}

const _VALIDATORS: Record<string, ["int" | "float", number, number]> = {
  range_proximity_pct: ["float", 0.02, 2], min_range_pct: ["float", 0.05, 10],
  max_range_pct: ["float", 0.2, 30], min_range_atr_ratio: ["float", 0.1, 10],
  max_range_atr_ratio: ["float", 0.5, 30], rejection_wick_ratio: ["float", 0.5, 5],
  min_rejection_body_pct: ["float", 0, 2], max_entry_chase_pct: ["float", 0.02, 2], sl_buffer_atr: ["float", 0.05, 2],
  min_rr: ["float", 1, 10], max_sl_pct: ["float", 0.1, 15],
  min_volume_usdt: ["float", 0, 1_000_000_000], max_spread_pct: ["float", 0.01, 2],
  scan_interval_s: ["int", 15, 600], cooldown_minutes: ["int", 0, 240],
  max_active_signals: ["int", 1, 20], max_watchlist_items: ["int", 5, 300],
  max_5m_candidates_per_cycle: ["int", 5, 100], leverage: ["int", 1, 50],
  risk_usdt: ["float", 1, 100_000], margin_usdt: ["float", 1, 1_000_000],
  max_open_positions: ["int", 1, 20], daily_loss_limit_usdt: ["float", 0, 1_000_000],
};
const _BOOL_KEYS = new Set(["auto_trade_enabled", "users_auto_trade_enabled", "testnet", "require_approval", "sizing_by_margin", "trigger_on_last_price"]);
export function setSettings(patch: unknown): [Settings, string[]] {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return [getSettings(), ["invalid payload"]];
  const errors: string[] = []; const s = getSettings();
  for (const [k, rawVal] of Object.entries(patch as Record<string, unknown>)) {
    if (!(k in DEFAULTS) || k === "settings_ver" || k === "range_timeframe" || k === "entry_timeframe" || k === "range_timezone") continue;
    const rule = _VALIDATORS[k];
    if (rule) {
      const num = typeof rawVal === "boolean" ? NaN : Number(rawVal);
      if (!Number.isFinite(num)) { errors.push(`${k}: invalid number`); continue; }
      const v = rule[0] === "int" ? Math.trunc(num) : num;
      if (v < rule[1] || v > rule[2]) { errors.push(`${k}: must be between ${rule[1]} and ${rule[2]}`); continue; }
      (s as any)[k] = v;
    } else if (_BOOL_KEYS.has(k)) (s as any)[k] = Boolean(rawVal);
  }
  if (Number(s.min_range_pct) >= Number(s.max_range_pct)) errors.push("min_range_pct must be below max_range_pct");
  if (Number(s.min_range_atr_ratio) >= Number(s.max_range_atr_ratio)) errors.push("min_range_atr_ratio must be below max_range_atr_ratio");
  if (!errors.length) { cachedSettings = { ...s }; saveJson(F_SETTINGS, s); emitUpdate("settings"); }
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
// Binance USDT-M Market Data
// ---------------------------------------------------------------------------
const _LEVERAGED_SUFFIXES = ["UPUSDT", "DOWNUSDT", "BULLUSDT", "BEARUSDT"];
const _STABLE_BASES = new Set(["USDC", "FDUSD", "TUSD", "DAI", "USDP", "BUSD", "EUR"]);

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
//   <sym>@kline_5m      closed candles for near-range watchlist symbols -> closedCandles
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

const WS_URL = process.env.BINANCE_WS_URL || "wss://fstream.binance.com/market/stream";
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

/** Keep 5m watchlist and 1m open-signal subscriptions in sync. */
export async function syncMarketStreams(): Promise<void> {
  const want = new Set<string>();
  for (const c of WATCHLIST_STATE.items) {
    const s = c.symbol.toLowerCase();
    want.add(`${s}@kline_5m`);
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
// NYC 4H Range strategy models and signal records
// ---------------------------------------------------------------------------
export const STRATEGY = {
  id: "NYC_4H_RANGE_5M_REJECTION",
  label: "NYC 4H Range Rejection",
} as const;
export type Dir = "LONG" | "SHORT";
export type Bias = Dir | "NEUTRAL";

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
  atr_pct_5m?: number;
  atr_pct_15m?: number; // legacy historical signal field
  market_context?: string;
  pullback_key?: string; // legacy historical signal field
  setup_key?: string;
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

export type SetupCategory = "RANGE_REJECTION" | "NONE";
export type OpportunityState = "READY" | "APPROACHING" | "BUILDING" | "INVALID" | "COOLDOWN" | "SIGNALED";

export const STATE_VER = 7;

export const DISCOVERY_STATE = { ts: 0, universe_count: 0, pool: [] as unknown[] };

export interface PriorityWatchlistEntry extends WatchlistRow {
  rank: number;
  opportunity_score: number;
  setup_bias: Bias;
  setup_type: SetupCategory;
  setup_state: OpportunityState;
  entry_level: number | null;
  sl_est: number | null;
  tp_est: number | null;
  proximity_pct: number | null;
  range_high: number;
  range_low: number;
  range_day: string;
  range_atr_ratio: number;
  invalid_reason?: string;
  added_ts: number;
  last_checked_ts: number;
  last_bar_ts: number;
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

function _freshWatchlist(): PriorityWatchlistState {
  return { ver: STATE_VER, ts: 0, last_5m_bar_ts: 0, last_replacement_ts: 0, items: [] };
}

const _loadedWatchlist = loadJson<PriorityWatchlistState>(F_WATCHLIST, _freshWatchlist());
export const WATCHLIST_STATE: PriorityWatchlistState =
  _loadedWatchlist && _loadedWatchlist.ver === STATE_VER && Array.isArray(_loadedWatchlist.items) ? _loadedWatchlist : _freshWatchlist();

function saveWatchlistState(): void { saveJson(F_WATCHLIST, WATCHLIST_STATE); }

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
  _notify(`🚨 <b>BARAXBOT · NYC 4H RANGE</b>\n\n<b>${escHtml(stripUsdt(sig.symbol))}</b> · ${escHtml(sig.direction)}\nEntry: <code>${fmtPx(sig.entry)}</code>\nStop: <code>${fmtPx(sig.sl)}</code>\nTarget: <code>${fmtPx(sig.tp)}</code>\nR:R: <b>1:${Number(sig.rr).toFixed(2)}</b>\n\n<em>5M rejection confirmed · Manual review required</em>`);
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
function nyLocalParts(ts: number): { y: number; m: number; d: number; h: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ts));
  const get = (k: string) => Number(parts.find((p) => p.type === k)?.value || 0);
  return { y: get("year"), m: get("month"), d: get("day"), h: get("hour") };
}
export function nyMidnightUtc(ts: number): number {
  const p = nyLocalParts(ts);
  const target = Date.UTC(p.y, p.m - 1, p.d, 0, 0, 0);
  let guess = target;
  for (let i = 0; i < 3; i++) {
    const q = nyLocalParts(guess);
    const represented = Date.UTC(q.y, q.m - 1, q.d, q.h, 0, 0);
    guess += target - represented;
  }
  return guess;
}
function rangeDayKey(ts: number): string {
  const p = nyLocalParts(ts); return `${p.y}-${String(p.m).padStart(2,"0")}-${String(p.d).padStart(2,"0")}`;
}
export function nyOffsetParam(ts: number): string {
  const p = nyLocalParts(ts);
  const localAsUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, 0, 0);
  const offsetMin = Math.round((localAsUtc - ts) / 60_000 / 60) * 60;
  const sign = offsetMin >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMin);
  return `${sign}${String(Math.floor(abs / 60)).padStart(2,"0")}:${String(abs % 60).padStart(2,"0")}`;
}
const _HOUR_MS = 3_600_000;
const _NY_RANGE_CACHE = new Map<string, { ts: number; candle: Candle | null; atr: number }>();

/** Group 1h candles into complete 4h candles aligned to `anchor` (New York midnight in UTC ms). */
export function buildAnchored4h(hourly: Candle[], anchor: number): Candle[] {
  const span = 4 * _HOUR_MS;
  const buckets = new Map<number, Candle[]>();
  for (const c of hourly) {
    const start = anchor + Math.floor((c.time - anchor) / span) * span;
    const list = buckets.get(start);
    if (list) list.push(c);
    else buckets.set(start, [c]);
  }
  return [...buckets.entries()]
    .filter(([, list]) => list.length === 4)
    .sort((a, b) => a[0] - b[0])
    .map(([time, list]) => ({
      time,
      open: list[0].open,
      high: Math.max(...list.map((c) => c.high)),
      low: Math.min(...list.map((c) => c.low)),
      close: list[3].close,
      volume: list.reduce((sum, c) => sum + c.volume, 0),
    }));
}

// Futures klines have no timeZone parameter (4h candles are always UTC aligned),
// so the New York range is built from 1h candles.
async function fetchNyRange(symbol: string, rangeStart: number): Promise<{ candle: Candle | null; atr: number }> {
  const key = `${symbol}:${rangeStart}`;
  const cached = _NY_RANGE_CACHE.get(key);
  // A closed range never changes; only a missing one is retried
  if (cached && (cached.candle || Date.now() - cached.ts < 600_000)) return { candle: cached.candle, atr: cached.atr };
  // limit 99 keeps the request weight at 1 and still covers ATR(14) on 4h
  const raw = await MARKET.request<any[]>("GET", "/fapi/v1/klines", { symbol, interval: "1h", limit: 99 });
  const hourly: Candle[] = raw.map((r: any[]) => ({ time: Number(r[0]), open: Number(r[1]), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]), volume: Number(r[5]) }));
  const candles = buildAnchored4h(hourly, rangeStart);
  const candle = candles.find((c) => c.time === rangeStart) || null;
  const atr = candleAtr(candles.filter((c) => c.time < rangeStart), 14);
  _NY_RANGE_CACHE.set(key, { ts: Date.now(), candle, atr });
  if (_NY_RANGE_CACHE.size > 1500) for (const k of _NY_RANGE_CACHE.keys()) if (!k.endsWith(`:${rangeStart}`)) _NY_RANGE_CACHE.delete(k);
  return { candle, atr };
}
export function candleAtr(c: Candle[], period = 14): number {
  if (c.length < period + 1) return 0;
  const tr = c.slice(-period).map((x, i) => {
    const prev = c[c.length - period + i - 1];
    return Math.max(x.high - x.low, Math.abs(x.high - prev.close), Math.abs(x.low - prev.close));
  });
  return tr.reduce((a,b)=>a+b,0)/tr.length;
}
export function rangeRejection(c: Candle, side: "HIGH" | "LOW", rangeEdge: number, S: Settings = getSettings()): boolean {
  const body = Math.abs(c.close - c.open);
  const span = Math.max(c.high - c.low, Number.EPSILON);
  const upper = c.high - Math.max(c.open, c.close);
  const lower = Math.min(c.open, c.close) - c.low;
  const bodyPct = body / c.close * 100;
  if (bodyPct < S.min_rejection_body_pct) return false;
  if (side === "HIGH") return c.high >= rangeEdge * (1 - S.range_proximity_pct / 100) && c.close < rangeEdge && c.close < c.open && upper / Math.max(body, span * 0.05) >= S.rejection_wick_ratio;
  return c.low <= rangeEdge * (1 + S.range_proximity_pct / 100) && c.close > rangeEdge && c.close > c.open && lower / Math.max(body, span * 0.05) >= S.rejection_wick_ratio;
}
function makeRangeSignal(symbol: string, direction: Dir, entry: number, sl: number, tp: number, atr5: number, rangeHigh: number, rangeLow: number): SignalRecord | null {
  const risk = direction === "LONG" ? entry - sl : sl - entry;
  const reward = direction === "LONG" ? tp - entry : entry - tp;
  if (!(risk > 0 && reward > 0)) return null;
  return {
    id: crypto.randomUUID(), symbol, direction, entry: round8(entry), sl: round8(sl), tp: round8(tp),
    rr: Math.round((reward / risk) * 100) / 100, score: Math.round(Math.min(100, 60 + (reward / risk) * 10)), setup: "NYC_4H_RANGE_REJECTION",
    atr_pct_5m: entry > 0 ? atr5 / entry * 100 : 0, market_context: "NYC_4H_RANGE",
    setup_key: `${symbol}:${direction}:${rangeHigh}:${rangeLow}:${Math.floor(Date.now()/300000)}`,
    status: "OPEN", created_ts: nowMs(), closed_ts: null, close_price: null, pnl_pct: null,
    auto_trade: false, order_ids: {},
  };
}

export async function scanOnce(forceMonitor = false): Promise<ScanFunnelStats | null> {
  if (_scanRunning || _monitorRunning) return DIAG.last_scan_stats;
  if (Date.now() < BinanceFuturesClient.rateLimitedUntil()) return DIAG.last_scan_stats;
  _scanRunning = true; _monitorRunning = true; emitUpdate("scan_start");
  const t0 = nowMs(); const rejected = newRejected();
  try {
    const S = getSettings();
    const symbols = await universeSymbols(false);
    const tickers = await tickersCached(8).catch(() => [] as any[]);
    const tickerMap = new Map<string, any>(tickers.map((t: any) => [String(t.symbol), t] as [string, any]));
    const bookMap = new Map<string, any>();
    try { for (const b of await MARKET.bookTickers()) bookMap.set(String(b.symbol), b); } catch { /* spread filter is skipped only when book data is unavailable */ }
    const dayStart = nyMidnightUtc(nowMs());
    const rangeStart = dayStart;
    const rangeEnd = rangeStart + 4 * 3_600_000;
    const now = nowMs();
    const rangeReady = now >= rangeEnd;
    const dayKey = rangeDayKey(now);
    const candidates: PriorityWatchlistEntry[] = [];
    const confirmed: SignalRecord[] = [];
    const allSymbols = [...symbols];
    const batchSize = 8;
    let processed = 0;

    for (let i = 0; i < allSymbols.length; i += batchSize) {
      const batch = allSymbols.slice(i, i + batchSize);
      const results = await Promise.all(batch.map(async (symbol) => {
        try {
          const t: any = tickerMap.get(symbol);
          const volume = Number(t?.quoteVolume || 0);
          if (volume < S.min_volume_usdt) { rejected.liquidity += 1; return null; }
          const book = bookMap.get(symbol);
          if (book) { const bid = Number(book.bidPrice), ask = Number(book.askPrice); if (bid > 0 && ask >= bid && ((ask-bid)/((ask+bid)/2))*100 > S.max_spread_pct) { rejected.spread += 1; return null; } }
          const last = wsMark(symbol) || Number(t?.lastPrice || 0);
          if (!(last > 0)) return null;
          if (!rangeReady) return null;
          const rangeData = await fetchNyRange(symbol, rangeStart);
          const nyRange = rangeData.candle;
          if (!nyRange) { rejected.data += 1; return null; }
          const rh = nyRange.high, rl = nyRange.low;
          if (last > rh || last < rl) { rejected.range_proximity += 1; return null; } // do not fade a confirmed range breakout
          const rangePct = (rh - rl) / ((rh + rl) / 2) * 100;
          const a4 = rangeData.atr;
          const atrRatio = a4 > 0 ? (rh - rl) / a4 : 0;
          if (rangePct < S.min_range_pct || rangePct > S.max_range_pct || atrRatio < S.min_range_atr_ratio || atrRatio > S.max_range_atr_ratio) { rejected.range_quality += 1; return null; }
          const nearHigh = Math.max(0, (rh - last) / last * 100);
          const nearLow = Math.max(0, (last - rl) / last * 100);
          const nearEdge = Math.min(nearHigh, nearLow);
          if (nearEdge > S.range_proximity_pct * 5) { rejected.range_proximity += 1; return null; }
          const side: "HIGH" | "LOW" = nearHigh <= nearLow ? "HIGH" : "LOW";
          const prox = side === "HIGH" ? nearHigh : nearLow;
          let state: OpportunityState = prox <= S.range_proximity_pct ? "APPROACHING" : "BUILDING";
          let entryLevel = side === "HIGH" ? rh : rl;
          let slEst: number | null = null, tpEst: number | null = null;
          let dir: Dir = side === "HIGH" ? "SHORT" : "LONG";
          const row: any = {
            symbol, category: "USDT-M", volume_usdt: volume, price: last, last_price: last,
            direction: dir === "LONG" ? "BUY" : "SELL", change_pct: Number(t?.priceChangePercent || 0),
            range_pct: rangePct, movement_score: Math.max(0, 100 - prox * 100), spread_pct: null,
            rank: 0, opportunity_score: Math.max(0, 100 - prox * 100),
            setup_bias: dir, setup_type: "RANGE_REJECTION", setup_state: state,
            entry_level: entryLevel, sl_est: slEst, tp_est: tpEst, proximity_pct: prox,
            added_ts: nowMs(), last_checked_ts: nowMs(),
            last_bar_ts: nowMs(), invalid_reason: null,
            range_high: rh, range_low: rl, range_day: dayKey, range_atr_ratio: atrRatio,
          };
          return row as PriorityWatchlistEntry;
        } catch (e) {
          rejected.error += 1;
          recordDiagnostic("scanner", "warn", e instanceof Error ? e.message : String(e), symbol);
          return null;
        }
      }));
      for (const r of results) if (r) candidates.push(r);
      processed += batch.length;
    }

    // Inspect the nearest edge candidates on 5M, rather than checking an arbitrary
    // alphabetical subset of the exchange universe.
    const entryCandidates = [...candidates]
      .filter((x: any) => Number(x.proximity_pct) <= S.range_proximity_pct * 1.8)
      .sort((a: any, b: any) => Number(a.proximity_pct) - Number(b.proximity_pct))
      .slice(0, S.max_5m_candidates_per_cycle);
    for (let i = 0; i < entryCandidates.length; i += 8) {
      const batch = entryCandidates.slice(i, i + 8);
      await Promise.all(batch.map(async (item: any) => {
        try {
          const side: "HIGH" | "LOW" = item.direction === "SELL" ? "HIGH" : "LOW";
          const dir: Dir = item.direction === "SELL" ? "SHORT" : "LONG";
          const edge = side === "HIGH" ? Number(item.range_high) : Number(item.range_low);
          const c5 = await closedCandles(item.symbol, "5m", 35);
          if (c5.length < 16) { rejected.data += 1; return; }
          const lastClosed = c5[c5.length - 1];
          const atr5 = candleAtr(c5, 14);
          if (!(atr5 > 0) || !rangeRejection(lastClosed, side, edge, S)) { rejected.rejection += 1; return; }
          const entry = lastClosed.close;
          const currentPrice = Number(item.last_price || item.price || entry);
          if (Math.abs(currentPrice - entry) / entry * 100 > S.max_entry_chase_pct) { rejected.rr_or_sl += 1; return; }
          const sl = side === "HIGH" ? lastClosed.high + atr5 * S.sl_buffer_atr : lastClosed.low - atr5 * S.sl_buffer_atr;
          const tp = (Number(item.range_high) + Number(item.range_low)) / 2;
          const risk = Math.abs(entry - sl);
          const riskPct = risk / entry * 100;
          const rr = risk > 0 ? Math.abs(tp - entry) / risk : 0;
          if (riskPct > S.max_sl_pct || rr < S.min_rr) { rejected.rr_or_sl += 1; return; }
          if (inCooldown(item.symbol, S) || openSignals().some((x) => x.symbol === item.symbol)) { rejected.duplicate += 1; return; }
          const sig = makeRangeSignal(item.symbol, dir, entry, sl, tp, atr5, Number(item.range_high), Number(item.range_low));
          if (!sig) return;
          confirmed.push(sig);
          item.setup_state = "READY";
          item.entry_level = entry;
          item.sl_est = sl;
          item.tp_est = tp;
          item.opportunity_score = sig.score;
        } catch (e) {
          rejected.error += 1;
          recordDiagnostic("scanner", "warn", e instanceof Error ? e.message : String(e), item.symbol);
        }
      }));
    }

    // Watchlist is dynamic: every qualifying market edge, not a fixed 30-coin shortlist.
    candidates.sort((a: any, b: any) => (a.setup_state === "READY" ? -1 : b.setup_state === "READY" ? 1 : (a.proximity_pct ?? 99) - (b.proximity_pct ?? 99)));
    WATCHLIST_STATE.items = candidates.slice(0, S.max_watchlist_items).map((x, i) => ({ ...x, rank: i + 1 }));
    WATCHLIST_STATE.ts = nowMs(); WATCHLIST_STATE.last_5m_bar_ts = Math.floor(nowMs()/300000)*300000;
    WATCHLIST_STATE.last_replacement_ts = nowMs();
    RT.watchlist = WATCHLIST_STATE.items;

    confirmed.sort((a,b) => b.rr - a.rr);
    let added = 0;
    for (const sig of confirmed) {
      if (added >= Math.max(0, S.max_active_signals - openSignals().length)) break;
      if (openSignals().some((x) => x.symbol === sig.symbol) || inCooldown(sig.symbol, S)) { rejected.duplicate++; continue; }
      if (S.auto_trade_enabled && await _exchangeHasPosition(sig.symbol)) { rejected.cooldown_or_open++; continue; }
      sig.auto_trade = Boolean(S.auto_trade_enabled);
      addSignal(sig); added++;
      const wl = WATCHLIST_STATE.items.find((x: any) => x.symbol === sig.symbol);
      if (wl) wl.setup_state = "SIGNALED";
      log.info(`[RANGE SIGNAL] ${sig.symbol} ${sig.direction} @ ${sig.entry} SL ${sig.sl} TP ${sig.tp} RR ${sig.rr}`);
    }
    saveWatchlistState();
    // Publish the full eligible-contract count; no ranked discovery pool is maintained.
    DISCOVERY_STATE.universe_count = symbols.size; DISCOVERY_STATE.ts = nowMs();
    await syncMarketStreams();
    RT.last_scan = nowMs();
    const stats: ScanFunnelStats = {
      ts: RT.last_scan, duration_ms: RT.last_scan - t0, universe_count: symbols.size,
      watchlist_count: WATCHLIST_STATE.items.length, candidates_found: confirmed.length,
      signals_opened: added, rejected,
    };
    DIAG.last_scan_stats = stats;
    log.info(`[RANGE SCAN] ${processed}/${symbols.size} contracts · ${WATCHLIST_STATE.items.length} watchlist · ${added} signals`);
    return stats;
  } finally { _scanRunning = false; _monitorRunning = false; emitUpdate("scan_done"); }
}

export async function scanLoop(): Promise<void> {
  startMarketStream();
  // Initial boot run
  if (RT.scanning) {
    await scanOnce(true).catch((e) => log.error("initial scan:", e));
  }
  while (true) {
    await sleep(Math.max(15, Number(getSettings().scan_interval_s || 30)) * 1000);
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
    `ℹ️ ${escHtml(stripUsdt(s.symbol))}: your Binance position ended (${escHtml(why)}). ` +
      `The signal stays open for users and will close at TP/SL.`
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
    const px = await _lastPrice(client, s);
    const out = outcomeFromPrice(s.direction, s.sl, s.tp, px);
    if (out) {
      closeSignal(s.id, out, out === "TP" ? Number(s.tp) : Number(s.sl), "(position gone, price past level)");
    } else {
      _detachAutoTrade(s, "position closed on exchange");
    }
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

function universeCountForStatus(): number { return _UNIVERSE_CACHE.symbols.size || DISCOVERY_STATE.universe_count || 0; }

export function getStatus() {
  const S = getSettings();
  return {
    build: BUILD,
    strategy: "NYC_4H_RANGE_5M_REJECTION",
    range_timezone: "America/New_York",
    range_timeframe: "4h",
    entry_timeframe: "5m",
    scanning: RT.scanning,
    scanning_now: _scanRunning,
    scan_interval_s: S.scan_interval_s,
    last_scan: RT.last_scan,
    started_ts: RT.started_ts,
    watchlist_count: WATCHLIST_STATE.items.length,
    universe_count: universeCountForStatus(),
    discovery_count: universeCountForStatus(), // compatibility alias for older dashboard clients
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
  // The stream keeps its own price map; _MARK_CACHE is only filled by the REST fallback
  const marks = wsMarksFresh() ? WS.marks : _MARK_CACHE.map;
  return recent
    .slice(-limit)
    .reverse()
    .map((s) => {
      if (s.status !== "OPEN") return s;
      const m = marks.get(s.symbol);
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

  // 4. NYC 4H range strategy configuration sanity check
  const cfgOk = S.min_rr >= 1 && S.min_range_pct < S.max_range_pct && S.min_range_atr_ratio < S.max_range_atr_ratio;
  checks.push({
    name: "Scanner & Strategy Config",
    ok: cfgOk,
    detail: cfgOk
      ? `${STRATEGY.label} · New York midnight 4H range → closed 5M rejection · R:R>=${S.min_rr} · dynamic all-contract scan`
      : "Invalid NYC range configuration (check range bounds and minimum R:R)",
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
