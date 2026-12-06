import crypto from "node:crypto";
import path from "node:path";
import * as APP from "./engine.js";
import { BinanceFuturesClient, BinanceError, type SignalRecord, type Settings } from "./engine.js";

// ---------------------------------------------------------------------------
// Multi-user auto-trade.
// - Each approved user can store their own Binance (LIVE) API keys, encrypted at rest.
// - Signals stay global; every eligible user executes them on their own account.
// - Admin keeps using the env keys + global settings (handled inside engine.ts).
// ---------------------------------------------------------------------------

const F_USER_TRADE = path.join(APP.DATA_DIR, "user_trade.json");
const F_EXECS = path.join(APP.DATA_DIR, "executions.json");
const AUTH_CODES = new Set([-2014, -2015, -1022, -2017, -2018, -2019]);

export interface UserTradeSettings {
  leverage: number;
  sizing_by_margin: boolean;
  margin_usdt: number;
  risk_usdt: number;
  max_open_positions: number;
  daily_loss_limit_usdt: number;
  trigger_on_last_price: boolean;
}

interface UserTrade {
  allow_auto: boolean; // admin gate (LIVE open / closed)
  auto_enabled: boolean; // user's own switch
  keys?: { k: string; s: string; fp: string; hint: string; added_ts: number };
  settings: UserTradeSettings;
}

export interface Execution {
  id: string;
  sig_id: string;
  user: string;
  symbol: string;
  direction: "LONG" | "SHORT";
  setup: string;
  score: number;
  status: string; // PENDING | OPEN | TP | SL | CLOSED | SKIPPED | FAILED
  created_ts: number;
  exec_ts?: number;
  closed_ts: number | null;
  entry: number;
  sl: number;
  tp: number;
  qty?: string;
  leverage?: number;
  hedge?: boolean;
  order_ids: Record<string, unknown>;
  close_price: number | null;
  pnl_pct: number | null;
  pnl_usdt: number | null;
  exec_error?: string;
  be?: boolean; // stop moved to entry (break-even)
}

export const USER_DEFAULTS: UserTradeSettings = {
  leverage: 5,
  sizing_by_margin: true,
  margin_usdt: 10,
  risk_usdt: 10,
  max_open_positions: 3,
  daily_loss_limit_usdt: 0,
  trigger_on_last_price: false,
};

const RANGES: Record<string, ["int" | "float", number, number]> = {
  leverage: ["int", 1, 20],
  margin_usdt: ["float", 1, 100_000],
  risk_usdt: ["float", 0.1, 100_000],
  max_open_positions: ["int", 1, 10],
  daily_loss_limit_usdt: ["float", 0, 1_000_000],
};
const BOOLS = new Set(["sizing_by_margin", "trigger_on_last_price"]);

let UT: Record<string, UserTrade> = APP.loadJson<Record<string, UserTrade>>(F_USER_TRADE, {});
let EXECS: Execution[] = APP.loadJson<Execution[]>(F_EXECS, []);

function saveUT(): void {
  APP.saveJson(F_USER_TRADE, UT);
}
function saveExecs(): void {
  if (EXECS.length > 1500) EXECS = EXECS.slice(-1500);
  APP.saveJson(F_EXECS, EXECS);
}

function ut(id: string): UserTrade {
  const k = String(id);
  if (!UT[k]) {
    UT[k] = { allow_auto: false, auto_enabled: false, settings: { ...USER_DEFAULTS } };
    saveUT();
  }
  return UT[k];
}

// ---- encryption -----------------------------------------------------------
function secretKey(): Buffer | null {
  const s = (process.env.KEYS_SECRET || "").trim();
  if (s.length < 16) return null;
  return crypto.createHash("sha256").update(s).digest();
}
export function keysSecretReady(): boolean {
  return secretKey() !== null;
}
function enc(plain: string): string {
  const key = secretKey();
  if (!key) throw new Error("KEYS_SECRET is not configured on the server");
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}
function dec(blob: string): string {
  const key = secretKey();
  if (!key) throw new Error("KEYS_SECRET is not configured on the server");
  const raw = Buffer.from(blob, "base64");
  const d = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
}
function fingerprint(k: string): string {
  return crypto.createHash("sha256").update(k).digest("hex").slice(0, 24);
}

function clientFor(id: string): BinanceFuturesClient | null {
  const u = UT[id];
  if (!u?.keys) return null;
  try {
    return new BinanceFuturesClient(false, { key: dec(u.keys.k), secret: dec(u.keys.s) });
  } catch (e) {
    APP.log.warning("user key decrypt failed", id, e instanceof Error ? e.message : e);
    return null;
  }
}

// ---- helpers --------------------------------------------------------------
const base = (sym: string) => (sym.endsWith("USDT") ? sym.slice(0, -4) : sym);
const r2 = (n: number) => Math.round(n * 100) / 100;
const signed = (n: number) => `${n >= 0 ? "+" : ""}${r2(n)}`;
const dm = (id: string, text: string) => APP.notifyUser(id, text);
function userName(id: string): string {
  return APP.getUsers()[id]?.name || id;
}

function eligible(id: string): boolean {
  if (APP.isAdmin(id)) return false; // admin trades through the global engine path
  if (APP.userStatus(id) !== "approved") return false;
  const u = UT[id];
  return Boolean(u && u.allow_auto && u.auto_enabled && u.keys);
}

// ---- per-user lock --------------------------------------------------------
const _locks = new Map<string, Promise<void>>();
function withUserLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const prev = _locks.get(id) || Promise.resolve();
  const next = prev.then(fn, fn);
  _locks.set(
    id,
    next.then(
      () => undefined,
      () => undefined
    )
  );
  return next;
}

// ---- execution ------------------------------------------------------------
function settingsFor(id: string): Settings {
  return { ...APP.getSettings(), ...ut(id).settings, testnet: false, auto_trade_enabled: true } as Settings;
}

function finishExec(e: Execution, status: string, reason?: string): void {
  e.status = status;
  if (reason) e.exec_error = reason.slice(0, 200);
  e.order_ids = {};
  saveExecs();
  APP.emitUpdate("exec");
}

async function execForUser(id: string, sig: SignalRecord): Promise<void> {
  if (EXECS.some((x) => x.user === id && x.sig_id === sig.id)) return;
  const rec: Execution = {
    id: `${sig.id}:${id}`,
    sig_id: sig.id,
    user: id,
    symbol: sig.symbol,
    direction: sig.direction,
    setup: sig.setup,
    score: sig.score,
    status: "PENDING",
    created_ts: Date.now(),
    closed_ts: null,
    entry: sig.entry,
    sl: sig.sl,
    tp: sig.tp,
    order_ids: {},
    close_price: null,
    pnl_pct: null,
    pnl_usdt: null,
  };
  EXECS.push(rec);
  saveExecs();

  const client = clientFor(id);
  if (!client) {
    finishExec(rec, "SKIPPED", "API keys unavailable");
    dm(id, `⚪ ${base(sig.symbol)} skipped: API keys unavailable. Re-save your keys in Settings.`);
    return;
  }
  const S = settingsFor(id);
  const B = base(sig.symbol);

  const ctx: APP.TradeCtx = {
    client,
    isUser: true,
    liveCount: () => EXECS.filter((x) => x.user === id && x.status === "OPEN").length,
    dayPnl: () => {
      const cutoff = Date.now() - 86_400_000;
      return EXECS.filter((x) => x.user === id && x.closed_ts && x.closed_ts > cutoff).reduce(
        (a, x) => a + (x.pnl_usdt || 0),
        0
      );
    },
    abort: (reason) => {
      finishExec(rec, "SKIPPED", reason);
      dm(id, `⚪ ${B} ${sig.direction} skipped: ${APP.escHtml(reason)}`);
    },
    fail: (reason) => {
      finishExec(rec, "FAILED", reason);
      dm(id, `❌ ${B} ${sig.direction} failed: ${APP.escHtml(reason)}`);
    },
    alert: (text) => {
      dm(id, text);
      APP.notifyAdmin(`👤 ${APP.escHtml(userName(id))}: ${text}`);
    },
    done: (r) => {
      rec.status = "OPEN";
      rec.entry = r.entry;
      rec.sl = r.sl;
      rec.tp = r.tp;
      rec.qty = r.qty;
      rec.leverage = r.leverage;
      rec.hedge = r.hedge;
      rec.exec_ts = Date.now();
      rec.order_ids = r.orderIds;
      delete rec.exec_error;
      saveExecs();
      dm(id, `🚀 ${B} ${sig.direction} opened · ${r.leverage}x · qty ${r.qty}`);
      APP.emitUpdate("exec");
    },
  };

  try {
    await APP._runTrade(sig, S, ctx);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (rec.status === "PENDING") {
      finishExec(rec, "FAILED", msg);
      dm(id, `❌ ${B} ${sig.direction} failed: ${APP.escHtml(msg.slice(0, 140))}`);
    }
    const code = e instanceof BinanceError ? e.code : null;
    if (code !== null && AUTH_CODES.has(code)) {
      ut(id).auto_enabled = false;
      saveUT();
      dm(id, "⛔ Binance rejected your API key. Auto-trade was switched off. Check the key permissions (Futures enabled) and IP restrictions, then save it again.");
    }
  }
  if (rec.status === "PENDING") finishExec(rec, "FAILED", "no result");
}

function onSignalOpen(sig: SignalRecord): void {
  if (!APP.getSettings().users_auto_trade_enabled) return;
  for (const id of Object.keys(UT)) {
    if (!eligible(id)) continue;
    void withUserLock(id, () => execForUser(id, sig)).catch((e) =>
      APP.log.warning("execForUser", id, e instanceof Error ? e.message : e)
    );
  }
}

// ---- reconcile ------------------------------------------------------------
function closeExec(e: Execution, status: string, px: number, note = ""): void {
  if (status === "SL" && e.be) status = "BE"; // stop was at entry: flat, not a loss
  e.status = status;
  e.closed_ts = Date.now();
  e.close_price = px;
  const long_ = e.direction === "LONG";
  e.pnl_pct = Math.round(((long_ ? px - e.entry : e.entry - px) / e.entry) * 100 * 1000) / 1000;
  e.pnl_usdt = e.qty
    ? Math.round((px - e.entry) * Number(e.qty) * (long_ ? 1 : -1) * 10000) / 10000
    : null;
  saveExecs();
  const B = base(e.symbol);
  const pnl = e.pnl_usdt !== null ? ` · ${signed(e.pnl_usdt)} USDT` : "";
  const label =
    status === "TP" ? "✅ TP Hit" : status === "SL" ? "❌ SL Hit" : status === "BE" ? "🟰 Break-even" : `⚪ ${note || status}`;
  dm(e.user, `${label} ${B}${pnl}`); // only this user; the global signal is untouched
  APP.emitUpdate("exec");
}

/** Break-even for this user's own open trades on a signal (their keys, their stop order). */
async function moveExecsToBreakeven(sig: SignalRecord): Promise<void> {
  for (const e of EXECS.filter((x) => x.sig_id === sig.id && x.status === "OPEN" && !x.be)) {
    try {
      const client = clientFor(e.user);
      if (!client || !e.order_ids?.sl) continue;
      const long_ = e.direction === "LONG";
      const flt = await APP._symbolFilters(client, e.symbol);
      if (!flt) continue;
      const mark = Number((await client.markPrice(e.symbol)).markPrice);
      const bePx = APP._quantize(e.entry * (long_ ? 1 + APP.BE_BUFFER_PCT / 100 : 1 - APP.BE_BUFFER_PCT / 100), flt.tick, long_ ? "up" : "down");
      if (!Number.isFinite(mark) || (long_ ? Number(bePx) >= mark : Number(bePx) <= mark)) continue;
      const slOld = APP._quantize(e.sl, flt.tick, long_ ? "down" : "up");
      const hedge = Boolean(e.hedge);
      const trig = ut(e.user).settings.trigger_on_last_price;
      const common: Record<string, unknown> = {
        symbol: e.symbol,
        side: long_ ? "SELL" : "BUY",
        closePosition: "true",
        workingType: trig ? "CONTRACT_PRICE" : "MARK_PRICE",
        priceProtect: trig ? "FALSE" : "TRUE",
      };
      if (hedge) common.positionSide = e.direction;
      APP.beBusyMark(e.id);
      await client.cancelAlgoOrder(e.order_ids.sl); // throws on failure: nothing changed yet
      let placed: any;
      try {
        placed = await client.newAlgoOrder({ type: "STOP_MARKET", triggerPrice: bePx, ...common });
      } catch (err1) {
        try {
          const back = await client.newAlgoOrder({ type: "STOP_MARKET", triggerPrice: slOld, ...common });
          e.order_ids = { ...e.order_ids, sl: back.algoId };
          saveExecs();
        } catch {
          const qty = await APP._positionQty(client, e.symbol, hedge ? e.direction : null).catch(() => 0);
          if (qty > 0) await APP._flatten(client, e.symbol, e.direction, hedge, qty, flt.step).catch(() => undefined);
          dm(e.user, `🆘 ${base(e.symbol)}: break-even swap failed and your stop could not be restored; position was closed.`);
        }
        throw err1;
      }
      e.order_ids = { ...e.order_ids, sl: placed.algoId };
      e.sl = Number(bePx);
      e.be = true;
      saveExecs();
      dm(e.user, `🔒 ${base(e.symbol)}: stop moved to entry (break-even)`);
      APP.emitUpdate("exec");
    } catch (err) {
      APP.log.debug("user break-even", e.symbol, err instanceof Error ? err.message : err);
    }
  }
}

async function lastPx(client: BinanceFuturesClient, e: Execution): Promise<number> {
  try {
    return Number((await client.markPrice(e.symbol)).markPrice) || e.entry;
  } catch {
    return e.entry;
  }
}

async function reconcileExec(e: Execution): Promise<void> {
  const client = clientFor(e.user);
  if (!client) return;
  const ids = e.order_ids || {};
  let slO: any = null;
  let tpO: any = null;
  try {
    slO = ids.sl ? await client.getAlgoOrder(ids.sl) : null;
    tpO = ids.tp ? await client.getAlgoOrder(ids.tp) : null;
  } catch (err) {
    APP.log.debug("user reconcile", e.symbol, err instanceof Error ? err.message : err);
    return;
  }

  let hit: "SL" | "TP" | null = null;
  let order: any = null;
  let level = 0;
  if (APP._algoHit(slO)) {
    hit = "SL";
    order = slO;
    level = e.sl;
  } else if (APP._algoHit(tpO)) {
    hit = "TP";
    order = tpO;
    level = e.tp;
  }
  if (hit) {
    const ap = Number(order?.actualPrice || 0);
    closeExec(e, hit, Number.isFinite(ap) && ap > 0 ? ap : level);
    try {
      await client.cancelAllAlgoOrders(e.symbol);
    } catch {
      // ignore
    }
    return;
  }

  if (Date.now() - Number(e.exec_ts || 0) < 20_000) return;

  const hedge = Boolean(e.hedge);
  let qty: number;
  try {
    qty = await APP._positionQty(client, e.symbol, hedge ? e.direction : null);
  } catch {
    return;
  }
  if (qty <= 0) {
    // Position gone with no algo hit seen: TP/SL if price is past the level, otherwise the user closed it
    const px = await lastPx(client, e);
    const out = APP.outcomeFromPrice(e.direction, e.sl, e.tp, px);
    if (out) closeExec(e, out, out === "TP" ? e.tp : e.sl);
    else closeExec(e, "CLOSED", px, "Closed manually");
    try {
      await client.cancelAllAlgoOrders(e.symbol);
    } catch {
      // ignore
    }
    return;
  }

  if (APP._ALGO_DEAD.has(slO?.algoStatus) && !APP.beBusy(e.id)) {
    try {
      await APP._flatten(client, e.symbol, e.direction, hedge, qty);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const text = `🆘 CRITICAL: ${base(e.symbol)} stop-loss is gone and the position could not be closed. Check Binance now.`;
      dm(e.user, text);
      APP.notifyAdmin(`👤 ${APP.escHtml(userName(e.user))}: ${text}\n${APP.escHtml(msg)}`);
      return;
    }
    closeExec(e, "CLOSED", await lastPx(client, e), "Closed (stop order lost)");
    return;
  }

  if (ids.tp && APP._ALGO_DEAD.has(tpO?.algoStatus)) {
    try {
      const flt = await APP._symbolFilters(client, e.symbol);
      if (flt) {
        const long_ = e.direction === "LONG";
        const tpPx = APP._quantize(e.tp, flt.tick, long_ ? "down" : "up");
        const common: Record<string, unknown> = {
          symbol: e.symbol,
          side: long_ ? "SELL" : "BUY",
          closePosition: "true",
          workingType: ut(e.user).settings.trigger_on_last_price ? "CONTRACT_PRICE" : "MARK_PRICE",
          priceProtect: ut(e.user).settings.trigger_on_last_price ? "FALSE" : "TRUE",
        };
        if (hedge) common.positionSide = e.direction;
        const n = await client.newAlgoOrder({ type: "TAKE_PROFIT_MARKET", triggerPrice: tpPx, ...common });
        e.order_ids = { ...e.order_ids, tp: n.algoId };
        saveExecs();
      }
    } catch {
      // retry next loop
    }
  }
}

async function reconcileLoop(): Promise<void> {
  while (true) {
    try {
      const open = EXECS.filter((x) => x.status === "OPEN");
      for (const e of open) {
        await withUserLock(e.user, () => reconcileExec(e)).catch(() => undefined);
      }
    } catch (err) {
      APP.log.error("user reconcile loop:", err instanceof Error ? err.message : err);
    }
    await APP.sleep(5_000);
  }
}

// ---- views / stats --------------------------------------------------------
/** Admin "Delete signals data": wipe every user's trade history. Open/in-flight trades are kept
 *  because they are real positions still being managed (their SL/TP must keep working). */
export function resetExecutions(): { deleted: number; kept: number } {
  const keep = EXECS.filter((x) => x.status === "OPEN" || x.status === "PENDING");
  const deleted = EXECS.length - keep.length;
  EXECS = keep;
  saveExecs();
  return { deleted, kept: keep.length };
}

export function userStats(id: string) {
  const mine = EXECS.filter((x) => x.user === id);
  const closed = mine.filter((x) => x.status === "TP" || x.status === "SL" || x.status === "CLOSED");
  const wins = closed.filter((x) => (x.pnl_usdt || 0) > 0);
  const total = closed.reduce((a, x) => a + (x.pnl_usdt || 0), 0);
  const dayCut = Date.now() - 86_400_000;
  const today = closed.filter((x) => (x.closed_ts || 0) > dayCut).reduce((a, x) => a + (x.pnl_usdt || 0), 0);
  return {
    trades: closed.length,
    wins: wins.length,
    losses: closed.length - wins.length,
    win_rate: closed.length ? Math.round((wins.length / closed.length) * 1000) / 10 : null,
    pnl_usdt: r2(total),
    pnl_24h_usdt: r2(today),
    open_count: mine.filter((x) => x.status === "OPEN").length,
    skipped: mine.filter((x) => x.status === "SKIPPED" || x.status === "FAILED").length,
  };
}

export function getMe(id: string) {
  const u = ut(id);
  const G = APP.getSettings();
  return {
    is_admin: APP.isAdmin(id),
    allow_auto: u.allow_auto,
    auto_enabled: u.auto_enabled,
    master_on: G.users_auto_trade_enabled,
    has_keys: Boolean(u.keys),
    key_hint: u.keys?.hint || null,
    keys_secret_ready: keysSecretReady(),
    settings: u.settings,
    stats: userStats(id),
  };
}

export function setMyTrade(id: string, enabled: boolean): { ok: boolean; error?: string } {
  const u = ut(id);
  if (!enabled) {
    u.auto_enabled = false;
    saveUT();
    APP.emitUpdate("user_trade");
    return { ok: true };
  }
  if (!u.allow_auto) return { ok: false, error: "Auto-trade is not enabled for you yet. Ask the admin." };
  if (!u.keys) return { ok: false, error: "Save your Binance API keys first." };
  if (!APP.getSettings().users_auto_trade_enabled) return { ok: false, error: "Auto-trade is paused by the admin." };
  u.auto_enabled = true;
  saveUT();
  APP.emitUpdate("user_trade");
  return { ok: true };
}

export function setMySettings(id: string, patch: unknown): { settings: UserTradeSettings; errors: string[] } {
  const u = ut(id);
  const errors: string[] = [];
  const p = (patch && typeof patch === "object" ? patch : {}) as Record<string, unknown>;
  const next: Record<string, unknown> = { ...u.settings };
  for (const [k, v] of Object.entries(p)) {
    if (BOOLS.has(k)) {
      next[k] = Boolean(v);
    } else if (RANGES[k]) {
      const [type, lo, hi] = RANGES[k];
      const n = Number(v);
      if (!Number.isFinite(n) || n < lo || n > hi) {
        errors.push(`${k}: must be between ${lo} and ${hi}`);
        continue;
      }
      next[k] = type === "int" ? Math.trunc(n) : n;
    }
  }
  u.settings = next as unknown as UserTradeSettings;
  saveUT();
  return { settings: u.settings, errors };
}

export async function saveMyKeys(
  id: string,
  key: string,
  secret: string
): Promise<{ ok: boolean; error?: string; usdt?: number | null }> {
  key = String(key || "").trim();
  secret = String(secret || "").trim();
  if (key.length < 20 || secret.length < 20) return { ok: false, error: "Invalid API key or secret." };
  if (!keysSecretReady()) return { ok: false, error: "Server is not ready for keys (KEYS_SECRET missing)." };
  const fp = fingerprint(key);
  for (const [uid, other] of Object.entries(UT)) {
    if (uid !== id && other.keys?.fp === fp) return { ok: false, error: "This API key is already used by another user." };
  }
  const probe = new BinanceFuturesClient(false, { key, secret });
  let usdt: number | null = null;
  try {
    const rows = await probe.accountBalance();
    const row = Array.isArray(rows) ? rows.find((b: any) => b.asset === "USDT") : null;
    usdt = row ? Number(row.availableBalance || 0) : null;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: `Binance rejected the key: ${msg.slice(0, 160)}` };
  }
  const u = ut(id);
  u.keys = { k: enc(key), s: enc(secret), fp, hint: `${key.slice(0, 4)}…${key.slice(-4)}`, added_ts: Date.now() };
  saveUT();
  APP.emitUpdate("user_trade");
  return { ok: true, usdt };
}

export function deleteMyKeys(id: string): { ok: boolean; error?: string } {
  const u = ut(id);
  if (EXECS.some((x) => x.user === id && x.status === "OPEN")) {
    return { ok: false, error: "You have an open trade. Wait until it closes, then remove the keys." };
  }
  delete u.keys;
  u.auto_enabled = false;
  saveUT();
  APP.emitUpdate("user_trade");
  return { ok: true };
}

export async function testMyKeys(id: string): Promise<{ ok: boolean; error?: string; usdt?: number | null; hedge?: boolean }> {
  const client = clientFor(id);
  if (!client) return { ok: false, error: "No API keys saved." };
  try {
    const rows = await client.accountBalance();
    const row = Array.isArray(rows) ? rows.find((b: any) => b.asset === "USDT") : null;
    const hedge = await client.positionMode().catch(() => false);
    return { ok: true, usdt: row ? Number(row.availableBalance || 0) : null, hedge };
  } catch (e) {
    return { ok: false, error: (e instanceof Error ? e.message : String(e)).slice(0, 200) };
  }
}

export function adminSetAllow(target: string, allow: boolean): boolean {
  if (!APP.getUsers()[target]) return false;
  const u = ut(target);
  u.allow_auto = Boolean(allow);
  if (!allow) u.auto_enabled = false;
  saveUT();
  dm(target, allow ? "✅ Auto-trade is now available for you. Open Settings to turn it on." : "⛔ Auto-trade was turned off for you by the admin.");
  APP.emitUpdate("user_trade");
  return true;
}

/** The admin trades with the env (Render) API keys through the global auto-trade, not per-user execs. */
function adminOwnStats() {
  const S = APP.getSettings();
  // Only trades from the current mode: LIVE stats must not include old testnet trades
  const traded = APP.STATE.signals.filter(
    (s) =>
      s.qty &&
      s.order_ids &&
      Object.keys(s.order_ids).length > 0 &&
      Boolean(s.testnet ?? true) === Boolean(S.testnet)
  );
  const closed = traded.filter((s) => s.status === "TP" || s.status === "SL" || s.status === "CLOSED");
  const wins = closed.filter((s) => (s.pnl_usdt || 0) > 0);
  return {
    has_keys: new BinanceFuturesClient(Boolean(S.testnet)).hasKeys(),
    auto_enabled: Boolean(S.auto_trade_enabled),
    testnet: Boolean(S.testnet),
    open: traded.filter((s) => s.status === "OPEN").length,
    trades: closed.length,
    win_rate: closed.length ? Math.round((wins.length / closed.length) * 1000) / 10 : null,
    pnl_usdt: r2(closed.reduce((a, s) => a + (s.pnl_usdt || 0), 0)),
  };
}

export function adminUsersView() {
  const out: Record<string, unknown> = {};
  for (const [id, rec] of Object.entries(APP.getUsers())) {
    if (APP.isAdmin(id)) {
      out[id] = { ...rec, is_admin: true, allow_auto: true, ...adminOwnStats() };
      continue;
    }
    const u = UT[id];
    const st = userStats(id);
    out[id] = {
      ...rec,
      has_keys: Boolean(u?.keys),
      allow_auto: Boolean(u?.allow_auto),
      auto_enabled: Boolean(u?.auto_enabled),
      open: st.open_count,
      trades: st.trades,
      win_rate: st.win_rate,
      pnl_usdt: st.pnl_usdt,
    };
  }
  return out;
}

const PRIVATE_FIELDS = ["order_ids", "qty", "leverage", "testnet", "hedge", "exec_ts", "exec_error", "pnl_usdt"] as const;

export function userSignals(id: string, signals: APP.EnrichedSignalRecord[]): APP.EnrichedSignalRecord[] {
  const mine = new Map<string, Execution>();
  for (const x of EXECS) if (x.user === id) mine.set(x.sig_id, x);
  return signals.map((s) => {
    const c: any = { ...s, auto_trade: false };
    for (const f of PRIVATE_FIELDS) delete c[f];
    c.order_ids = {};
    const x = mine.get(s.id);
    if (!x || x.status === "PENDING") return c;
    if (x.status === "SKIPPED" || x.status === "FAILED") {
      c.exec_error = x.exec_error;
      return c;
    }
    c.auto_trade = true;
    c.qty = x.qty;
    c.leverage = x.leverage;
    c.entry = x.entry;
    c.sl = x.sl;
    c.tp = x.tp;
    if (x.status !== "OPEN") {
      c.status = x.status;
      c.pnl_usdt = x.pnl_usdt;
      c.pnl_pct = x.pnl_pct;
      c.close_price = x.close_price;
      c.closed_ts = x.closed_ts;
      delete c.live_pnl_pct;
      delete c.mark_price;
    } else {
      c.status = "OPEN";
      c.order_ids = { x: 1 };
    }
    return c;
  });
}

export function userStatusView(id: string, st: ReturnType<typeof APP.getStatus>) {
  const u = ut(id);
  return {
    ...st,
    auto_trade_enabled: Boolean(u.allow_auto && u.auto_enabled && st.users_auto_trade_enabled),
    testnet: false,
    keys_ok: Boolean(u.keys),
  };
}

export function myOpenTrades(id: string) {
  return EXECS.filter((x) => x.user === id && x.status === "OPEN").map((x) => ({
    id: x.id,
    sig_id: x.sig_id,
    symbol: x.symbol,
    direction: x.direction,
    entry: x.entry,
    sl: x.sl,
    tp: x.tp,
    qty: x.qty,
    leverage: x.leverage,
  }));
}

// ---- startup --------------------------------------------------------------
(function boot() {
  let changed = false;
  for (const e of EXECS) {
    if (e.status === "PENDING") {
      e.status = "FAILED";
      e.exec_error = "interrupted by restart";
      changed = true;
      const u = e.user;
      const sym = base(e.symbol);
      setTimeout(() => dm(u, `⚠️ A restart interrupted your ${sym} order. Check your Binance positions.`), 30_000);
    }
  }
  if (changed) saveExecs();
  APP.HOOKS.onSignalOpen = onSignalOpen;
  APP.HOOKS.onBreakeven = (sig) => {
    void moveExecsToBreakeven(sig);
  };
  void reconcileLoop();
  APP.log.info(`[multiuser] ready; keys secret ${keysSecretReady() ? "set" : "MISSING (users cannot save keys)"}`);
})();
