import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";

export const EVENTS = new EventEmitter();
EVENTS.setMaxListeners(100);
export function emitUpdate(reason: string): void {
  EVENTS.emit("update", { reason, ts: Date.now() });
}

export const BUILD = "barax-pullback-3.0";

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
    trend_4h: number;
    trend_1h: number;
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
    cooldown_or_open: 0, trend_4h: 0, trend_1h: 0, volatility: 0, funding: 0, structure: 0,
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
export const SETTINGS_VER = 7;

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

  // EMA Pullback strategy (EMA 9/21/50 on 4H -> 1H -> 15M -> 5M)
  min_score: number;
  min_rr: number;
  sl_atr_mult: number;
  max_sl_pct: number;
  min_atr_pct_15m: number;
  max_atr_pct_15m: number;
  max_funding_rate_pct: number;
  volume_mult_min: number;
  rsi_long_max: number;
  rsi_short_min: number;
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

  discovery_interval_hours: 4,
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

  min_score: 80,
  min_rr: 2.0,
  sl_atr_mult: 0.3,
  max_sl_pct: 3.0,
  min_atr_pct_15m: 0.15,
  max_atr_pct_15m: 3.0,
  max_funding_rate_pct: 0.05,
  volume_mult_min: 1.2,
  rsi_long_max: 60.0,
  rsi_short_min: 40.0,
  pullback_lookback: 6,
  pullback_tol_atr: 0.35,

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
    // Only keys that still exist in DEFAULTS survive: settings of removed strategies are dropped.
    for (const k of Object.keys(DEFAULTS)) {
      if (k in raw) {
        s[k] = raw[k];
      }
    }
    const oldVer = Number(raw.settings_ver || 0);
    if (oldVer < SETTINGS_VER) {
      if (oldVer < 7) {
        // Single-strategy migration: move every strategy value to the EMA Pullback defaults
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
          rsi_long_max: DEFAULTS.rsi_long_max,
          rsi_short_min: DEFAULTS.rsi_short_min,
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
  discovery_interval_hours: ["float", 0.5, 24],
  discovery_pool_size: ["int", 10, 150],
  priority_watchlist_size: ["int", 3, 50],
  reeval_interval_min: ["int", 5, 120],
  opportunity_ttl_min: ["int", 15, 720],
  min_volume_usdt: ["float", 0, 1_000_000_000],
  max_spread_pct: ["float", 0.01, 1.0],
  max_active_signals: ["int", 1, 10],
  scan_interval_s: ["int", 10, 600],
  cooldown_minutes: ["int", 0, 240],
  min_score: ["float", 0, 100],
  min_rr: ["float", 1, 10],
  sl_atr_mult: ["float", 0.05, 3],
  max_sl_pct: ["float", 0.2, 20],
  min_atr_pct_15m: ["float", 0, 5],
  max_atr_pct_15m: ["float", 0.1, 20],
  max_funding_rate_pct: ["float", 0.01, 1.0],
  volume_mult_min: ["float", 0, 10],
  rsi_long_max: ["float", 30, 80],
  rsi_short_min: ["float", 20, 70],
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

      if (transient) {
        lastExc = err;
        attempt += 1;
        const retryAfterSec = Number(resp.headers.get("retry-after") || "0");
        const backoffMs =
          isRateLimit && retryAfterSec > 0
            ? Math.min(15_000, retryAfterSec * 1000)
            : (isRateLimit ? 3000 : 1500) * attempt;
        if (isRateLimit) {
          log.warning(`Binance rate limit (${resp.status}) on ${reqPath}, backing off ${backoffMs}ms`);
          recordDiagnostic("binance", "warn", `Rate limit ${resp.status} on ${reqPath}`);
        }
        await sleep(backoffMs);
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
const _KLINE_CACHE = new Map<string, { ts: number; candles: Candle[] }>();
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
  if (cached && nowSec - cached.ts < ttl && cached.candles.length >= limit) {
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
// EMA PULLBACK STRATEGY (EMA 9 / 21 / 50) - the primary setup in the bot
//   4H  market direction
//   1H  trend confirmation
//   15M pullback toward EMA 21, OR (when no pullback ever forms) a fresh
//       momentum breakout of the recent 15M range in the same direction
//   5M  entry confirmation candle (closed candles only, no look-ahead)
//
// Why the MOMENTUM path exists: EMA21 lags. In a fast, sustained move (e.g. a
// one-directional crash or spike) price can run away from EMA21 for hours
// without ever retracing within `pullback_lookback` candles of it, so the
// pullback-only trigger never fires and the bot stays silent through the
// whole move. MOMENTUM catches that case by entering on a fresh breakout of
// the recent range instead of waiting for a touch of EMA21.
// ---------------------------------------------------------------------------
export const STRATEGY = {
  id: "EMA_PULLBACK",
  label: "EMA Pullback 9/21/50",
  ema: { fast: 9, mid: 21, slow: 50 },
  rsiPeriod: 14,
  atrPeriod: 14,
  volSmaPeriod: 20,
} as const;

export type Frame = "4h" | "1h" | "15m" | "5m";
export const BARS_NEEDED: Record<Frame, number> = { "4h": 70, "1h": 70, "15m": 90, "5m": 60 };
export const FETCH_LIMIT: Record<Frame, number> = { "4h": 100, "1h": 100, "15m": 120, "5m": 80 };

const STRUCT_REF_BARS = 12; // candles before the pullback used as the swing reference
const MAX_RUN_BARS = 40; // longest pullback episode we track
const MIN_RISK_ATR = 0.5; // a stop tighter than this (x 15m ATR) is noise
const CHASE_ATR = 1.2; // pullback entry may not be further than this (x 15m ATR) from the 15m EMA 21
const MIN_BODY_RATIO = 0.4;
const MIN_CLOSE_LOCATION = 0.6;

// Momentum breakout (no-pullback continuation) tuning
const MOM_LOOKBACK = 8; // 15m candles whose range must be broken to count as a fresh move
const MOM_BREAK_ATR = 0.15; // the new extreme must clear that range by this many ATR
const MOM_MAX_RUN_ATR = 3.0; // beyond this distance from EMA21 the move is too extended to chase
const MOM_CHASE_ATR = 2.2; // 5M confirmation may sit this far from the breakout level (continuation, not a touch)

export type Dir = "LONG" | "SHORT";
export type Bias = Dir | "NEUTRAL";

export interface BiasResult {
  bias: Bias;
  strength: number; // 0..1
  reason?: string;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;
const clamp01 = (n: number): number => Math.max(0, Math.min(1, n));

/** 4H market direction: price vs EMA50, EMA21 vs EMA50 and EMA50 slope all agree. */
export function marketBias4h(c: Candle[]): BiasResult {
  if (c.length < BARS_NEEDED["4h"]) return { bias: "NEUTRAL", strength: 0, reason: "insufficient 4H data" };
  const E = STRATEGY.ema;
  const closes = c.map((x) => x.close);
  const e21 = emaSeries(closes, E.mid);
  const e50 = emaSeries(closes, E.slow);
  const n = closes.length - 1;
  const a = atr(c, STRATEGY.atrPeriod);
  const spread = e21[n] - e50[n];
  const slope = e50[n] - e50[n - 5];
  const strength = a > 0 ? clamp01(Math.abs(spread) / (0.6 * a)) : 0;
  if (closes[n] > e50[n] && spread > 0 && slope > 0) return { bias: "LONG", strength };
  if (closes[n] < e50[n] && spread < 0 && slope < 0) return { bias: "SHORT", strength };
  return { bias: "NEUTRAL", strength, reason: "4H trend unclear" };
}

/** 1H trend confirmation: EMA9 > EMA21 > EMA50 with price on the right side of EMA50 (mirrored for shorts). */
export function trendBias1h(c: Candle[]): BiasResult {
  if (c.length < BARS_NEEDED["1h"]) return { bias: "NEUTRAL", strength: 0, reason: "insufficient 1H data" };
  const E = STRATEGY.ema;
  const closes = c.map((x) => x.close);
  const e9 = emaSeries(closes, E.fast);
  const e21 = emaSeries(closes, E.mid);
  const e50 = emaSeries(closes, E.slow);
  const n = closes.length - 1;
  const a = atr(c, STRATEGY.atrPeriod);
  const strength = a > 0 ? clamp01(Math.abs(e9[n] - e50[n]) / a) : 0;
  if (e9[n] > e21[n] && e21[n] > e50[n] && closes[n] > e50[n]) return { bias: "LONG", strength };
  if (e9[n] < e21[n] && e21[n] < e50[n] && closes[n] < e50[n]) return { bias: "SHORT", strength };
  return { bias: "NEUTRAL", strength, reason: "1H trend not confirmed" };
}

export interface PullbackResult {
  ok: boolean;
  reason?: "no_data" | "trend_15m" | "no_pullback" | "structure_broken";
  ema21: number;
  atr: number;
  atrPct: number;
  rsi: number;
  rsiOk: boolean;
  distAtr: number; // |last close - EMA21| in ATR units
  proxPct: number; // same distance in % of price
  start?: number; // open time of the first candle of this pullback episode (identifies the pullback)
  extreme?: number; // pullback low (LONG) / pullback high (SHORT)
  swing?: number; // swing low (LONG) / swing high (SHORT) the pullback must hold
  touchAtr?: number; // closest approach to EMA21 (ATR units, >0 = stopped short of the EMA, <0 = pierced it)
}

/**
 * 15M pullback toward EMA21 inside a valid trend.
 *  - 15M trend still aligned (EMA21 vs EMA50, price vs EMA50)
 *  - within the last `pullback_lookback` candles price came within `pullback_tol_atr` x ATR of EMA21
 *  - no candle of the pullback closed through EMA50 and the pullback held the previous swing low/high
 */
export function detectPullback15m(c15: Candle[], dir: Dir, S: Settings): PullbackResult {
  const empty: PullbackResult = {
    ok: false, reason: "no_data", ema21: 0, atr: 0, atrPct: 0, rsi: 50, rsiOk: false, distAtr: 99, proxPct: 99,
  };
  if (c15.length < BARS_NEEDED["15m"]) return empty;
  const E = STRATEGY.ema;
  const long = dir === "LONG";
  const closes = c15.map((x) => x.close);
  const e21 = emaSeries(closes, E.mid);
  const e50 = emaSeries(closes, E.slow);
  const n = closes.length - 1;
  const price = closes[n];
  const a = atr(c15, STRATEGY.atrPeriod);
  if (!(a > 0) || !(price > 0)) return empty;
  const r = rsi(closes, STRATEGY.rsiPeriod);
  const res: PullbackResult = {
    ok: false,
    ema21: e21[n],
    atr: a,
    atrPct: (a / price) * 100,
    rsi: r,
    rsiOk: long ? r <= S.rsi_long_max : r >= S.rsi_short_min,
    distAtr: Math.abs(price - e21[n]) / a,
    proxPct: (Math.abs(price - e21[n]) / price) * 100,
  };

  const aligned = long ? e21[n] > e50[n] && price > e50[n] : e21[n] < e50[n] && price < e50[n];
  if (!aligned) return { ...res, reason: "trend_15m" };

  const L = Math.max(2, Math.trunc(S.pullback_lookback));
  const tol = S.pullback_tol_atr * a;
  const touch = (i: number): boolean => (long ? c15[i].low <= e21[i] + tol : c15[i].high >= e21[i] - tol);

  let j = -1;
  for (let i = n; i >= n - L + 1; i--) {
    if (touch(i)) {
      j = i;
      break;
    }
  }
  if (j < 0) return { ...res, reason: "no_pullback" };

  // One contiguous run of candles inside the zone = one pullback episode
  let start = j;
  while (start - 1 >= n - MAX_RUN_BARS && touch(start - 1)) start--;

  for (let i = start; i <= n; i++) {
    if (long ? closes[i] <= e50[i] : closes[i] >= e50[i]) return { ...res, reason: "structure_broken" };
  }

  const refFrom = Math.max(0, start - STRUCT_REF_BARS);
  let extreme = long ? Infinity : -Infinity;
  let swing = long ? Infinity : -Infinity;
  for (let i = start; i <= n; i++) extreme = long ? Math.min(extreme, c15[i].low) : Math.max(extreme, c15[i].high);
  for (let i = refFrom; i < start; i++) swing = long ? Math.min(swing, c15[i].low) : Math.max(swing, c15[i].high);
  if (!Number.isFinite(swing) || (long ? extreme <= swing : extreme >= swing)) {
    return { ...res, reason: "structure_broken" };
  }

  // Closest approach to EMA21 across the episode (signed: >0 stopped short of the EMA, <0 pierced it)
  let touchAtr = Infinity;
  for (let i = start; i <= j; i++) {
    const d = long ? (c15[i].low - e21[i]) / a : (e21[i] - c15[i].high) / a;
    if (Math.abs(d) < Math.abs(touchAtr)) touchAtr = d;
  }
  return { ...res, ok: true, reason: undefined, start: c15[start].time, extreme, swing, touchAtr };
}

export interface MomentumResult {
  ok: boolean;
  reason?: "no_data" | "too_extended" | "no_breakout";
  ema21: number;
  atr: number;
  atrPct: number;
  rsi: number;
  distAtr: number; // |last close - EMA21| in ATR units
  proxPct: number; // same distance in % of price
  level?: number; // the recent-range extreme price broke through (the breakout trigger)
  swing?: number; // the opposite extreme of that same range, used as the structural stop
  start?: number; // open time of the breakout candle (identifies this episode)
}

/**
 * 15M momentum continuation: tried only when detectPullback15m finds the trend aligned but
 * no pullback has formed ("no_pullback"). Price must break a fresh extreme beyond the last
 * `MOM_LOOKBACK` candles in the trade direction, and not already be too far from EMA21 to chase.
 */
export function detectMomentum15m(c15: Candle[], dir: Dir, S: Settings): MomentumResult {
  const empty: MomentumResult = {
    ok: false, reason: "no_data", ema21: 0, atr: 0, atrPct: 0, rsi: 50, distAtr: 99, proxPct: 99,
  };
  if (c15.length < BARS_NEEDED["15m"]) return empty;
  const E = STRATEGY.ema;
  const long = dir === "LONG";
  const closes = c15.map((x) => x.close);
  const e21 = emaSeries(closes, E.mid);
  const n = closes.length - 1;
  const price = closes[n];
  const a = atr(c15, STRATEGY.atrPeriod);
  if (!(a > 0) || !(price > 0)) return empty;
  const r = rsi(closes, STRATEGY.rsiPeriod);
  const distAtr = Math.abs(price - e21[n]) / a;
  const res: MomentumResult = {
    ok: false,
    ema21: e21[n],
    atr: a,
    atrPct: (a / price) * 100,
    rsi: r,
    distAtr,
    proxPct: (Math.abs(price - e21[n]) / price) * 100,
  };
  if (!(distAtr <= MOM_MAX_RUN_ATR)) return { ...res, reason: "too_extended" };

  void S; // reserved for future per-user tuning of the momentum gate
  const L = Math.max(3, Math.trunc(MOM_LOOKBACK));
  const from = Math.max(0, n - L);
  let level = long ? -Infinity : Infinity; // extreme in the trade direction = the level to break
  let swing = long ? Infinity : -Infinity; // opposite extreme = structural invalidation point
  for (let i = from; i < n; i++) {
    if (long) {
      level = Math.max(level, c15[i].high);
      swing = Math.min(swing, c15[i].low);
    } else {
      level = Math.min(level, c15[i].low);
      swing = Math.max(swing, c15[i].high);
    }
  }
  if (!Number.isFinite(level) || !Number.isFinite(swing)) return { ...res, reason: "no_breakout" };

  const broke = long ? price > level + MOM_BREAK_ATR * a : price < level - MOM_BREAK_ATR * a;
  if (!broke) return { ...res, reason: "no_breakout" };

  return { ...res, ok: true, reason: undefined, level, swing, start: c15[n].time };
}

export interface ConfirmResult {
  ok: boolean;
  reason?: "no_data" | "candle" | "volume" | "extended";
  price: number;
  low: number;
  high: number;
  barTs: number;
  volRatio: number;
  bodyRatio: number;
  closeLoc: number; // where the close sits inside the candle range, in the trade direction (0..1)
}

/** 5M entry confirmation: a closed candle in the trade direction, with volume, close to the pullback zone. */
export function confirmEntry5m(
  c5: Candle[],
  dir: Dir,
  S: Settings,
  ref: { ema21: number; atr: number },
  maxChaseAtr: number = CHASE_ATR
): ConfirmResult {
  const none: ConfirmResult = { ok: false, reason: "no_data", price: 0, low: 0, high: 0, barTs: 0, volRatio: 0, bodyRatio: 0, closeLoc: 0 };
  if (c5.length < BARS_NEEDED["5m"]) return none;
  const long = dir === "LONG";
  const n = c5.length - 1;
  const last = c5[n];
  const prev = c5[n - 1];
  const closes = c5.map((x) => x.close);
  const e9 = ema(closes, STRATEGY.ema.fast);
  const range = Math.max(last.high - last.low, 1e-12);
  const bodyRatio = Math.abs(last.close - last.open) / range;
  const closeLoc = long ? (last.close - last.low) / range : (last.high - last.close) / range;
  const vSma = volumeSma(c5, STRATEGY.volSmaPeriod);
  const volRatio = vSma > 0 ? last.volume / vSma : 0;
  const base: ConfirmResult = {
    ok: false, price: last.close, low: last.low, high: last.high, barTs: last.time, volRatio, bodyRatio, closeLoc,
  };

  const candleOk = long
    ? last.close > last.open && last.close > prev.close && last.close > e9
    : last.close < last.open && last.close < prev.close && last.close < e9;
  if (!candleOk || bodyRatio < MIN_BODY_RATIO || closeLoc < MIN_CLOSE_LOCATION) return { ...base, reason: "candle" };
  if (!(volRatio >= S.volume_mult_min)) return { ...base, reason: "volume" };
  if (Math.abs(last.close - ref.ema21) > maxChaseAtr * ref.atr) return { ...base, reason: "extended" };
  return { ...base, ok: true };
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
  bias_4h?: string;
  trend_1h?: string;
  pullback_key?: string;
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

export function pullbackKey(symbol: string, dir: Dir, start: number): string {
  return `${symbol}:${dir}:${start}`;
}

export interface SignalContext {
  bias4h: BiasResult;
  trend1h: BiasResult;
  liquidity: number; // discovery score 0..100
}

/**
 * Score 0..100: 4H trend 15 + 1H trend 15 + pullback quality 20 + 5M candle 15 + volume 15 + RSI 10 + liquidity 5 + stop quality 5
 */
export function scorePullback(
  dir: Dir,
  pb: PullbackResult,
  cf: ConfirmResult,
  ctx: SignalContext,
  riskAtr: number,
  S: Settings
): number {
  const touchQ = clamp01(1 - Math.abs((pb.touchAtr ?? 1) - 0.05) / (S.pullback_tol_atr + 0.3));
  const structQ = clamp01((Math.abs((pb.extreme ?? 0) - (pb.swing ?? 0)) / Math.max(pb.atr, 1e-12)) / 1.0);
  const pullbackQ = 0.6 * touchQ + 0.4 * structQ;
  const candleQ = (clamp01((cf.bodyRatio - 0.3) / 0.5) + clamp01((cf.closeLoc - 0.5) / 0.4)) / 2;
  const volQ = clamp01(0.4 + (0.6 * (cf.volRatio - S.volume_mult_min)) / 1.0);
  const rsiTarget = dir === "LONG" ? 48 : 52;
  const rsiQ = clamp01(1 - Math.abs(pb.rsi - rsiTarget) / 25);
  const stopQ = riskAtr >= 0.8 && riskAtr <= 1.6 ? 1 : riskAtr < 0.8 ? clamp01((riskAtr - 0.4) / 0.4) : clamp01(1 - (riskAtr - 1.6) / 1.4);
  const score =
    15 * ctx.bias4h.strength +
    15 * ctx.trend1h.strength +
    20 * pullbackQ +
    15 * candleQ +
    15 * volQ +
    10 * rsiQ +
    5 * clamp01(ctx.liquidity / 100) +
    5 * stopQ;
  return round1(score);
}

export type SignalBuild =
  | { sig: SignalRecord; reason?: undefined; score: number }
  | { sig: null; reason: "rr_or_sl" | "low_score"; score: number };

/** Stop-loss from market structure (pullback extreme / confirmation candle) + ATR buffer, take-profit from the risk/reward ratio. */
export function buildPullbackSignal(
  symbol: string,
  dir: Dir,
  pb: PullbackResult,
  cf: ConfirmResult,
  ctx: SignalContext,
  S: Settings
): SignalBuild {
  const long = dir === "LONG";
  const entry = cf.price;
  const buffer = S.sl_atr_mult * pb.atr;
  const sl = long ? Math.min(pb.extreme ?? cf.low, cf.low) - buffer : Math.max(pb.extreme ?? cf.high, cf.high) + buffer;
  const risk = long ? entry - sl : sl - entry;
  if (!(entry > 0) || !(risk > 0) || !Number.isFinite(risk)) return { sig: null, reason: "rr_or_sl", score: 0 };
  const riskAtr = risk / pb.atr;
  if (riskAtr < MIN_RISK_ATR || (risk / entry) * 100 > S.max_sl_pct) return { sig: null, reason: "rr_or_sl", score: 0 };
  const tp = long ? entry + risk * S.min_rr : entry - risk * S.min_rr;
  const score = scorePullback(dir, pb, cf, ctx, riskAtr, S);
  if (score < S.min_score) return { sig: null, reason: "low_score", score };
  const key = pullbackKey(symbol, dir, pb.start ?? 0);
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
      setup: STRATEGY.id,
      atr_pct_15m: Math.round(pb.atrPct * 1000) / 1000,
      bias_4h: ctx.bias4h.bias,
      trend_1h: ctx.trend1h.bias,
      pullback_key: key,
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

/**
 * Score 0..100 for a MOMENTUM (no-pullback) entry: 4H trend 15 + 1H trend 15 + breakout
 * freshness 20 + 5M candle 15 + volume 15 + RSI-on-side 10 + liquidity 5 + stop quality 5.
 * Mirrors scorePullback but replaces "touch quality" with "how fresh/un-extended the breakout is".
 */
export function scoreMomentum(
  dir: Dir,
  mom: MomentumResult,
  cf: ConfirmResult,
  ctx: SignalContext,
  riskAtr: number,
  S: Settings
): number {
  const freshQ = clamp01(1 - mom.distAtr / MOM_MAX_RUN_ATR);
  const candleQ = (clamp01((cf.bodyRatio - 0.3) / 0.5) + clamp01((cf.closeLoc - 0.5) / 0.4)) / 2;
  const volQ = clamp01(0.4 + (0.6 * (cf.volRatio - S.volume_mult_min)) / 1.0);
  const rsiOnSide = dir === "LONG" ? mom.rsi > 50 : mom.rsi < 50;
  const rsiQ = rsiOnSide ? 1 : 0.3;
  const stopQ = riskAtr >= 0.8 && riskAtr <= 1.6 ? 1 : riskAtr < 0.8 ? clamp01((riskAtr - 0.4) / 0.4) : clamp01(1 - (riskAtr - 1.6) / 1.4);
  const score =
    15 * ctx.bias4h.strength +
    15 * ctx.trend1h.strength +
    20 * freshQ +
    15 * candleQ +
    15 * volQ +
    10 * rsiQ +
    5 * clamp01(ctx.liquidity / 100) +
    5 * stopQ;
  return round1(score);
}

/** Stop-loss from the opposite side of the broken range + ATR buffer, take-profit from the risk/reward ratio. */
export function buildMomentumSignal(
  symbol: string,
  dir: Dir,
  mom: MomentumResult,
  cf: ConfirmResult,
  ctx: SignalContext,
  S: Settings
): SignalBuild {
  const long = dir === "LONG";
  const entry = cf.price;
  const buffer = S.sl_atr_mult * mom.atr;
  const sl = long ? Math.min(mom.swing ?? cf.low, cf.low) - buffer : Math.max(mom.swing ?? cf.high, cf.high) + buffer;
  const risk = long ? entry - sl : sl - entry;
  if (!(entry > 0) || !(risk > 0) || !Number.isFinite(risk)) return { sig: null, reason: "rr_or_sl", score: 0 };
  const riskAtr = risk / mom.atr;
  if (riskAtr < MIN_RISK_ATR || (risk / entry) * 100 > S.max_sl_pct) return { sig: null, reason: "rr_or_sl", score: 0 };
  const tp = long ? entry + risk * S.min_rr : entry - risk * S.min_rr;
  const score = scoreMomentum(dir, mom, cf, ctx, riskAtr, S);
  if (score < S.min_score) return { sig: null, reason: "low_score", score };
  const key = pullbackKey(symbol, dir, mom.start ?? 0);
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
      setup: "EMA_MOMENTUM",
      atr_pct_15m: Math.round(mom.atrPct * 1000) / 1000,
      bias_4h: ctx.bias4h.bias,
      trend_1h: ctx.trend1h.bias,
      pullback_key: key,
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

export type SetupCategory = "PULLBACK" | "MOMENTUM" | "NONE";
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
  bias_4h: Bias;
  trend_1h: Bias;
  rsi_15m: number | null;
  atr_pct_15m: number | null;
  volume_ratio: number | null;
  invalid_reason?: string;
  last_eval_ts: number;
}

export const STATE_VER = 3;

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
  bias_4h: Bias;
  trend_1h: Bias;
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


const _TICKER_CACHE = { ts: 0, rows: [] as any[] };
const _MARK_CACHE = { ts: 0, map: new Map<string, { markPrice: number; fundingRate: number }>() };

export async function tickersCached(ttl = 10): Promise<any[]> {
  const nowSec = Date.now() / 1000;
  if (nowSec - _TICKER_CACHE.ts < ttl && _TICKER_CACHE.rows.length > 0) {
    return _TICKER_CACHE.rows;
  }
  const rows = await MARKET.ticker24hr();
  if (Array.isArray(rows)) {
    _TICKER_CACHE.ts = nowSec;
    _TICKER_CACHE.rows = rows;
  }
  return _TICKER_CACHE.rows;
}

export async function allMarkPricesCached(
  ttl = 3
): Promise<Map<string, { markPrice: number; fundingRate: number }>> {
  const nowSec = Date.now() / 1000;
  if (nowSec - _MARK_CACHE.ts < ttl && _MARK_CACHE.map.size > 0) {
    return _MARK_CACHE.map;
  }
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
    _MARK_CACHE.ts = nowSec;
    _MARK_CACHE.map = map;
  }
  return _MARK_CACHE.map;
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
    bias_4h: coin.bias_4h,
    trend_1h: coin.trend_1h,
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
      // Exclude dead/flat contracts and extreme illiquid blow-offs
      if (rangePct < 0.35 || rangePct > 45) continue;

      const fundingPct = (markMap.get(sym)?.fundingRate ?? 0) * 100;
      if (Math.abs(fundingPct) > S.max_funding_rate_pct * 2.5) continue;

      // Composite Market Discovery Score (0-100): liquidity + tight spread + tradable volatility + healthy funding
      const liqScore = Math.min(1, Math.max(0, (Math.log10(Math.max(vol, 1)) - 6.3) / 3.2)); // ~2M..3B
      const spreadScore = spreadPct === null ? 0.7 : Math.max(0, 1 - spreadPct / Math.max(S.max_spread_pct, 0.01));
      const volSweet = Math.max(0, 1 - Math.abs(rangePct - 6.0) / 10.0);
      const moveSweet = Math.min(1, Math.abs(changePct) / 6.0);
      const fundScore = Math.max(0, 1 - Math.abs(fundingPct) / Math.max(S.max_funding_rate_pct * 2, 0.05));
      const discoveryScore = Math.round(
        (liqScore * 40 + spreadScore * 20 + volSweet * 20 + moveSweet * 10 + fundScore * 10) * 10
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
        bias_4h: prev?.bias_4h ?? "NEUTRAL",
        trend_1h: prev?.trend_1h ?? "NEUTRAL",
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

async function _wickCheck(s: SignalRecord): Promise<void> {
  // Skip the candle the signal was created in: part of it happened before entry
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
    // If both levels were touched inside one candle, assume the stop came first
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
// Coin evaluation (EMA Pullback, with a MOMENTUM breakout fallback - see detectMomentum15m)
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
    bias_4h: item.bias_4h,
    trend_1h: item.trend_1h,
    rsi_15m: item.rsi_15m,
    atr_pct_15m: item.atr_pct_15m,
    volume_ratio: item.volume_ratio,
    last_eval_ts: item.last_checked_ts,
  };
}

/** Ranking score 0..100: trend quality 30 + closeness to the pullback 35 + liquidity/discovery 25 + RSI reset 10. */
function rankScore(coin: DiscoveryCoin, q4: number, q1: number, distAtr: number, pullbackOk: boolean, rsiOk: boolean): number {
  const trend = ((q4 + q1) / 2) * 30;
  const prox = pullbackOk ? 35 : 35 * Math.max(0, 1 - distAtr / 4);
  const liq = Math.min(25, coin.discovery_score * 0.25);
  return Math.round(Math.min(100, trend + prox + liq + (rsiOk ? 10 : 0)) * 10) / 10;
}

/** Ranking score 0..100 for a MOMENTUM candidate: trend quality 30 + freshness of the move 35 + liquidity 25 + 10. */
function rankScoreMomentum(coin: DiscoveryCoin, q4: number, q1: number, mom: MomentumResult, onSide: boolean): number {
  const trend = ((q4 + q1) / 2) * 30;
  const fresh = 35 * Math.max(0, 1 - mom.distAtr / MOM_MAX_RUN_ATR);
  const liq = Math.min(25, coin.discovery_score * 0.25);
  return Math.round(Math.min(100, trend + fresh + liq + (onSide ? 10 : 0)) * 10) / 10;
}

/**
 * mode "rank": 4H -> 1H -> 15M only (cheap, used to rank the 100-coin pool every 15 minutes)
 * mode "full": adds the 5M confirmation candle and builds the signal (used on every 5M close for the shortlist)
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

  // 4H: overall market direction
  const c4 = await closedCandles(sym, "4h", FETCH_LIMIT["4h"]);
  if (c4.length < BARS_NEEDED["4h"] || hasGap(c4, _INTERVAL_MS["4h"])) return invalid("missing 4H candles", "data", 0.1);
  const b4 = marketBias4h(c4);
  coin.bias_4h = b4.bias;
  if (b4.bias === "NEUTRAL") {
    coin.setup_bias = "NEUTRAL";
    coin.trend_1h = "NEUTRAL";
    return invalid(b4.reason || "4H trend unclear", "trend_4h", 0.15);
  }
  const dir: Dir = b4.bias;
  coin.setup_bias = dir;

  // 1H: trend confirmation
  const c1 = await closedCandles(sym, "1h", FETCH_LIMIT["1h"]);
  if (c1.length < BARS_NEEDED["1h"] || hasGap(c1, _INTERVAL_MS["1h"])) return invalid("missing 1H candles", "data", 0.1);
  const t1 = trendBias1h(c1);
  coin.trend_1h = t1.bias;
  if (t1.bias !== dir) return invalid(`1H does not confirm ${dir}`, "trend_1h", 0.25);

  const frPct = (ctx.funding.get(sym) ?? coin.funding_rate_pct / 100) * 100;
  coin.funding_rate_pct = Math.round(frPct * 10000) / 10000;
  if ((dir === "LONG" && frPct > S.max_funding_rate_pct) || (dir === "SHORT" && frPct < -S.max_funding_rate_pct)) {
    return invalid(`funding crowded (${frPct.toFixed(3)}%)`, "funding", 0.25);
  }

  // 15M: pullback toward EMA21
  const c15 = await closedCandles(sym, "15m", FETCH_LIMIT["15m"]);
  if (c15.length < BARS_NEEDED["15m"] || hasGap(c15, _INTERVAL_MS["15m"])) return invalid("missing 15M candles", "data", 0.1);
  const pb = detectPullback15m(c15, dir, S);
  coin.price = c15[c15.length - 1].close;
  if (pb.atrPct < S.min_atr_pct_15m || pb.atrPct > S.max_atr_pct_15m) {
    coin.rsi_15m = Math.round(pb.rsi * 10) / 10;
    coin.atr_pct_15m = Math.round(pb.atrPct * 1000) / 1000;
    return invalid(`15m volatility unsuitable (ATR ${pb.atrPct.toFixed(2)}%)`, "volatility", 0.25);
  }
  if (pb.reason === "structure_broken" || pb.reason === "trend_15m") {
    coin.rsi_15m = Math.round(pb.rsi * 10) / 10;
    coin.atr_pct_15m = Math.round(pb.atrPct * 1000) / 1000;
    return invalid(pb.reason === "trend_15m" ? "15m trend not aligned" : "pullback broke the structure", "structure", 0.3);
  }

  // No pullback has formed (price is running away from EMA21, which is exactly what
  // happens in a fast one-directional move) -> try a momentum-breakout entry instead.
  let mom: MomentumResult | null = null;
  if (!pb.ok && pb.reason === "no_pullback") {
    mom = detectMomentum15m(c15, dir, S);
  }
  const usingMomentum = Boolean(mom && mom.ok);
  const momOnSide = usingMomentum ? (dir === "LONG" ? mom!.rsi > 50 : mom!.rsi < 50) : false;

  coin.setup_type = usingMomentum ? "MOMENTUM" : "PULLBACK";
  coin.rsi_15m = Math.round((usingMomentum ? mom!.rsi : pb.rsi) * 10) / 10;
  coin.atr_pct_15m = Math.round((usingMomentum ? mom!.atrPct : pb.atrPct) * 1000) / 1000;
  coin.entry_level = round8(usingMomentum ? mom!.level ?? mom!.ema21 : pb.ema21);
  coin.proximity_pct = Math.round((usingMomentum ? mom!.proxPct : pb.proxPct) * 1000) / 1000;
  coin.sl_est = null;
  coin.tp_est = null;
  coin.opportunity_score = usingMomentum
    ? rankScoreMomentum(coin, b4.strength, t1.strength, mom!, momOnSide)
    : rankScore(coin, b4.strength, t1.strength, pb.distAtr, pb.ok, pb.rsiOk);

  const ready = usingMomentum || (pb.ok && pb.rsiOk);
  if (!ready) {
    count("pullback");
    coin.setup_state = "BUILDING";
    coin.invalid_reason = !pb.ok ? "waiting for a pullback to EMA21 or a momentum breakout" : `RSI not reset (${pb.rsi.toFixed(1)})`;
    return done();
  }
  if (mode === "rank") {
    coin.setup_state = "APPROACHING";
    return done();
  }

  // 5M: entry confirmation on the last CLOSED candle
  const c5 = await closedCandles(sym, "5m", FETCH_LIMIT["5m"]);
  if (c5.length < BARS_NEEDED["5m"] || hasGap(c5, _INTERVAL_MS["5m"])) return invalid("missing 5M candles", "data", 0.1);
  const confRef = usingMomentum ? { ema21: mom!.level ?? mom!.ema21, atr: mom!.atr } : { ema21: pb.ema21, atr: pb.atr };
  const maxChase = usingMomentum ? MOM_CHASE_ATR : CHASE_ATR;
  const cf = confirmEntry5m(c5, dir, S, confRef, maxChase);
  coin.price = cf.price;
  coin.volume_ratio = Math.round(cf.volRatio * 100) / 100;
  coin.setup_state = "APPROACHING";
  if (!cf.ok) {
    count(cf.reason === "volume" ? "volume" : cf.reason === "extended" ? "pullback" : "confirm_5m");
    coin.invalid_reason = `waiting for 5M confirmation (${cf.reason})`;
    return done(null, cf.barTs);
  }

  const key = pullbackKey(sym, dir, (usingMomentum ? mom!.start : pb.start) ?? 0);
  if (pullbackSeen(key)) {
    count("duplicate");
    coin.setup_state = "SIGNALED";
    coin.invalid_reason = "this setup already produced a signal";
    return done(null, cf.barTs);
  }

  const built = usingMomentum
    ? buildMomentumSignal(sym, dir, mom!, cf, { bias4h: b4, trend1h: t1, liquidity: coin.discovery_score }, S)
    : buildPullbackSignal(sym, dir, pb, cf, { bias4h: b4, trend1h: t1, liquidity: coin.discovery_score }, S);
  if (!built.sig) {
    count(built.reason);
    coin.invalid_reason = built.reason === "low_score" ? `score ${built.score} < ${S.min_score}` : "stop-loss/risk not acceptable";
    return done(null, cf.barTs);
  }
  coin.setup_state = "READY";
  coin.opportunity_score = built.sig.score;
  coin.entry_level = built.sig.entry;
  coin.sl_est = built.sig.sl;
  coin.tp_est = built.sig.tp;
  return done(built.sig, cf.barTs);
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

/** Every 15 minutes: rank the whole pool (cheap 4H/1H/15M pass) and keep the best coins as the Priority Watchlist. */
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

    // Stage 3: evaluate the shortlist with the full strategy on every 5M close
    const keptItems: PriorityWatchlistEntry[] = [];
    const removedReasons = new Map<string, string>();
    const confirmedCandidates: Array<{ cand: SignalRecord; barTs: number }> = [];
    const ttlMs = Math.max(15, Number(S.opportunity_ttl_min || 120)) * 60_000;

    const batchSize = 5;
    const itemsToMonitor = [...WATCHLIST_STATE.items];
    for (let i = 0; i < itemsToMonitor.length; i += batchSize) {
      const batch = itemsToMonitor.slice(i, i + batchSize);
      const results = await Promise.all(
        batch.map(async (item) => {
          if (nowMs() - item.added_ts > ttlMs) {
            return { item, outcome: null as EvalOutcome | null, expired: true };
          }
          const poolCoin = DISCOVERY_STATE.pool.find((p) => p.symbol === item.symbol) || _entryToCoin(item);
          try {
            const outcome = await evaluateCoin(poolCoin, S, "full", ctx, rejected);
            return { item, outcome, expired: false };
          } catch (e) {
            rejected.error += 1;
            const msg = e instanceof Error ? e.message : String(e);
            log.debug("[MONITOR]", item.symbol, msg);
            recordDiagnostic("scanner", "warn", msg, item.symbol);
            return { item, outcome: null, expired: false };
          }
        })
      );

      for (const res of results) {
        if (res.expired) {
          removedReasons.set(res.item.symbol, "opportunity expired");
          continue;
        }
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

    WATCHLIST_STATE.items = keptItems;
    WATCHLIST_STATE.last_5m_bar_ts = barTs;
    WATCHLIST_STATE.ts = nowMs();

    // Stage 4: replace invalid/expired coins from the pool right away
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
export type UserStatus = "pending" | "approved" | "rejected" | "blocked";

export interface UserRecord {
  name: string; // name the user typed when registering (required)
  status: UserStatus;
  joined_ts: number;
  username?: string; // Telegram @username (auto)
  registered_ts?: number;
  decided_ts?: number;
  /** Admin switches. Missing = on, so users created before this feature keep working. */
  alerts?: boolean; // receives Telegram signal alerts
  web?: boolean; // may open the Mini App
}

export function getUsers(): Record<string, UserRecord> {
  return loadJson<Record<string, UserRecord>>(F_USERS, {});
}

export function getUser(chatId: string): UserRecord | null {
  return getUsers()[String(chatId)] || null;
}

export const NAME_MIN = 2;
export const NAME_MAX = 40;

/** Validate a display name typed by a new user. Returns the cleaned name or an error message. */
export function cleanName(raw: unknown): { ok: true; name: string } | { ok: false; error: string } {
  // eslint-disable-next-line no-control-regex
  const s = String(raw ?? "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim();
  if (s.length < NAME_MIN) return { ok: false, error: `Your name is required (at least ${NAME_MIN} characters).` };
  if (s.length > NAME_MAX) return { ok: false, error: `Name is too long (max ${NAME_MAX} characters).` };
  if (!/[\p{L}\p{N}]/u.test(s)) return { ok: false, error: "Please enter a real name using letters." };
  if (s.startsWith("/")) return { ok: false, error: "Please type your name, not a command." };
  return { ok: true, name: s };
}

export type RegisterResult =
  | { ok: true; created: boolean; user: UserRecord }
  | { ok: false; error: string; code: "name" | "exists" };

/**
 * Register a new user. Telegram id (and @username) come from Telegram itself; the name is typed
 * by the user and is mandatory. A user that already has a record is never overwritten.
 */
export function registerUser(chatId: string, rawName: unknown, username = ""): RegisterResult {
  const id = String(chatId);
  const existing = getUsers()[id];
  if (existing) return { ok: false, error: "You are already registered.", code: "exists" };
  const c = cleanName(rawName);
  if (!c.ok) return { ok: false, error: c.error, code: "name" };
  const users = getUsers();
  const auto = id === TELEGRAM_ADMIN_ID || !getSettings().require_approval;
  const now = nowMs();
  const rec: UserRecord = {
    name: c.name,
    status: auto ? "approved" : "pending",
    joined_ts: now,
    registered_ts: now,
    username: String(username || "").replace(/^@/, "").slice(0, 64) || undefined,
    alerts: true,
    web: true,
  };
  if (auto) rec.decided_ts = now;
  users[id] = rec;
  saveJson(F_USERS, users);
  return { ok: true, created: true, user: rec };
}

/** Back-compat helper kept for older callers: registers only when a valid name is given. */
export function upsertUser(chatId: string, name = ""): UserRecord | null {
  const ex = getUser(chatId);
  if (ex) return ex;
  const r = registerUser(chatId, name);
  return r.ok ? r.user : null;
}

export function setUserStatus(chatId: string, status: string): boolean {
  const id = String(chatId);
  if (status !== "approved" && status !== "pending" && status !== "rejected" && status !== "blocked") return false;
  const users = getUsers();
  if (!users[id]) return false;
  users[id].status = status;
  users[id].decided_ts = nowMs();
  if (status === "approved") {
    if (users[id].alerts === undefined) users[id].alerts = true;
    if (users[id].web === undefined) users[id].web = true;
  }
  saveJson(F_USERS, users);
  return true;
}

export function setUserFlags(chatId: string, flags: { alerts?: boolean; web?: boolean }): UserRecord | null {
  const id = String(chatId);
  const users = getUsers();
  if (!users[id]) return null;
  if (typeof flags.alerts === "boolean") users[id].alerts = flags.alerts;
  if (typeof flags.web === "boolean") users[id].web = flags.web;
  saveJson(F_USERS, users);
  return users[id];
}

/** "unregistered" = no record yet (the user must fill in the registration form). */
export function userStatus(chatId: string): string {
  const id = String(chatId);
  if (TELEGRAM_ADMIN_ID && id === TELEGRAM_ADMIN_ID) return "approved";
  return getUsers()[id]?.status || "unregistered";
}

export type AccessReason = "ok" | "unregistered" | "pending" | "rejected" | "blocked" | "web_closed";

/** Single source of truth for "may this person open the Mini App?". */
export function webAccess(chatId: string): { allowed: boolean; reason: AccessReason } {
  const id = String(chatId);
  if (isAdmin(id)) return { allowed: true, reason: "ok" };
  const u = getUsers()[id];
  if (!u) return { allowed: false, reason: "unregistered" };
  if (u.status !== "approved") return { allowed: false, reason: u.status };
  if (u.web === false) return { allowed: false, reason: "web_closed" };
  return { allowed: true, reason: "ok" };
}

/** Does this user receive Telegram signal alerts? */
export function wantsAlerts(chatId: string): boolean {
  const id = String(chatId);
  if (isAdmin(id)) return true;
  const u = getUsers()[id];
  return Boolean(u && u.status === "approved" && u.alerts !== false);
}

export function userProfile(chatId: string) {
  const id = String(chatId);
  const adm = isAdmin(id);
  const u = getUsers()[id];
  return {
    id,
    name: u?.name || (adm ? "Admin" : ""),
    username: u?.username || null,
    role: adm ? "admin" : "user",
    status: adm ? "approved" : u?.status || "unregistered",
    joined_ts: u?.registered_ts || u?.joined_ts || null,
    alerts: adm ? true : u?.alerts !== false,
    web: adm ? true : u?.web !== false,
  };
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

  // 4. Strategy configuration sanity check (single strategy: EMA Pullback)
  const cfgOk = S.min_rr >= 1 && S.min_score >= 0 && S.priority_watchlist_size <= S.discovery_pool_size;
  checks.push({
    name: "Scanner & Strategy Config",
    ok: cfgOk,
    detail: cfgOk
      ? `${STRATEGY.label} + momentum breakout fallback · 4H→1H→15M→5M · score>=${S.min_score} · R:R>=${S.min_rr} · pool ${S.discovery_pool_size} → shortlist ${S.priority_watchlist_size}`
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
