import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "barax-ema-test-"));
process.env.DATA_DIR = TEST_DATA_DIR;

type EngineModule = typeof import("../src/engine.js");
let engine: EngineModule;

interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}
type Dir = "LONG" | "SHORT";

const T0 = Date.UTC(2026, 1, 10);

/**
 * 15M candles: steady trend (above/below EMA200 with EMA9/15 aligned), or FLAT =
 * long downtrend with a short bounce (price still below EMA200 while EMA9 > EMA15 -> no trade).
 */
function mk15(dir: Dir | "FLAT", n = 300): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i < n; i++) {
    const sgn = dir === "LONG" ? 1 : dir === "SHORT" ? -1 : i < n - 20 ? -1 : 1;
    const base = dir === "FLAT"
      ? (i < n - 20 ? 100 - i * 0.08 : 100 - (n - 20) * 0.08 + (i - (n - 20)) * 0.15)
      : 100 + sgn * i * 0.08 + Math.sin(i * 0.7) * 0.15;
    const o = base - sgn * 0.05;
    const c = base + sgn * 0.05;
    out.push({ time: T0 + i * 900_000, open: o, high: Math.max(o, c) + 0.25, low: Math.min(o, c) - 0.25, close: c, volume: 1000 });
  }
  return out;
}

interface Mk5Opts {
  pattern?: "ENGULFING" | "PIN_BAR" | "NONE";
  entryVol?: number;
  entry?: boolean; // false = no break candle yet
  deep?: boolean; // pullback closes far through the EMA zone
  chase?: boolean; // entry candle runs far away from EMA9
}

/**
 * 5M candles (LONG; SHORT is mirrored around 120):
 *   uptrend -> 4 pullback candles into EMA 9/15 -> neutral candle -> signal candle (n-1) -> entry candle (n)
 */
function mk5(dir: Dir, opts: Mk5Opts = {}, n = 100): Candle[] {
  const pattern = opts.pattern ?? "ENGULFING";
  const sg = dir === "LONG" ? 1 : -1;
  const M = (x: number) => 120 + sg * (x - 120);
  const bar = (o: number, h: number, l: number, c: number, v = 1000) =>
    sg === 1 ? { open: o, high: h, low: l, close: c, volume: v } : { open: M(o), high: M(l), low: M(h), close: M(c), volume: v };
  const raw: Omit<Candle, "time">[] = [];
  const pullbackBars = opts.deep ? 6 : 4;
  const up = n - pullbackBars - 4;
  for (let i = 0; i < up; i++) {
    const b = 110 + i * 0.12;
    raw.push(bar(b - 0.04, b + 0.12, b - 0.1, b + 0.06));
  }
  let last = 110 + (up - 1) * 0.12 + 0.06;
  for (let k = 0; k < pullbackBars; k++) {
    const c = last - (opts.deep ? 0.9 : 0.13);
    raw.push(bar(last, last + 0.05, c - 0.06, c, 900));
    last = c;
  }
  raw.push(bar(last, last + 0.08, last - 0.1, last - 0.03, 900));
  last -= 0.03;
  raw.push(bar(last, last + 0.06, last - 0.08, last - 0.02, 900));
  last -= 0.02;
  let signalHigh: number;
  if (pattern === "ENGULFING") {
    const o = last - 0.02;
    const c = last + 0.12;
    raw.push(bar(o, c + 0.03, o - 0.1, c, 1300));
    signalHigh = c + 0.03;
    last = c;
  } else if (pattern === "PIN_BAR") {
    const c = last + 0.03;
    raw.push(bar(last, c + 0.02, last - 0.35, c, 1300));
    signalHigh = c + 0.02;
    last = c;
  } else {
    raw.push(bar(last, last + 0.05, last - 0.07, last - 0.03, 900));
    signalHigh = last + 0.05;
    last -= 0.03;
  }
  if (opts.entry === false) raw.push(bar(last, last + 0.02, last - 0.06, last - 0.01, 900));
  else if (opts.chase) raw.push(bar(last + 0.01, signalHigh + 1.6, last - 0.01, signalHigh + 1.55, opts.entryVol ?? 1800));
  else raw.push(bar(last + 0.01, signalHigh + 0.17, last - 0.01, signalHigh + 0.15, opts.entryVol ?? 1800));
  return raw.map((b, i) => ({ time: T0 + i * 300_000, ...b }));
}

function coin(symbol: string) {
  return {
    symbol, category: "Altcoin", volume_usdt: 50_000_000, price: 120, change_pct: 3, range_pct: 4, spread_pct: 0.02,
    funding_rate_pct: 0.01, discovery_score: 80, opportunity_score: 0, setup_bias: "NEUTRAL" as const,
    setup_type: "NONE" as const, setup_state: "BUILDING" as const, entry_level: null, sl_est: null, tp_est: null,
    proximity_pct: null, trend_15m: "NEUTRAL" as const, rsi_15m: null, atr_pct_15m: null, volume_ratio: null, last_eval_ts: 0,
  };
}

/** Serve synthetic klines through a mocked Binance REST endpoint. */
function mockKlines(bySymbol: Record<string, { "15m": Candle[]; "5m": Candle[] }>): () => void {
  const orig = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const sym = url.searchParams.get("symbol") || "";
    const iv = url.searchParams.get("interval") as "15m" | "5m";
    const rows = (bySymbol[sym]?.[iv] ?? []).map((c) => [c.time, String(c.open), String(c.high), String(c.low), String(c.close), String(c.volume)]);
    return new Response(JSON.stringify(rows), { status: 200 });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = orig;
  };
}

describe("BaraxBot EMA 9/15/200 strategy", () => {
  before(async () => {
    engine = await import("../src/engine.js");
  });
  after(() => {
    try {
      fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  it("1. Strategy config: EMA 9/15/200, 15M trend + 5M entry, min R:R 1:2, old settings removed", () => {
    assert.deepEqual({ ...engine.STRATEGY.ema }, { fast: 9, mid: 15, trend: 200 });
    assert.equal(engine.STRATEGY.id, "EMA_9_15_200");
    assert.deepEqual(Object.keys(engine.BARS_NEEDED).sort(), ["15m", "5m"]);
    assert.ok(engine.FETCH_LIMIT["15m"] > 200, "EMA200 needs enough 15M history");
    const D = engine.DEFAULTS as Record<string, unknown>;
    assert.equal(D.min_rr, 2.0);
    assert.equal(D.max_active_signals, 3);
    assert.equal(D.rsi_long_max, undefined);
    assert.equal(D.rsi_short_min, undefined);
    const mod = engine as Record<string, unknown>;
    for (const gone of ["marketBias4h", "trendBias1h", "detectPullback15m", "detectMomentum15m", "confirmEntry5m", "confirmMomentum5m", "buildPullbackSignal"]) {
      assert.equal(mod[gone], undefined, `${gone} should be removed`);
    }
  });

  it("2. 15M trend: LONG above EMA200 with EMA9 > EMA15, SHORT mirrored, flat market neutral", () => {
    assert.equal(engine.trend15m(mk15("LONG")).bias, "LONG");
    assert.equal(engine.trend15m(mk15("SHORT")).bias, "SHORT");
    assert.equal(engine.trend15m(mk15("FLAT")).bias, "NEUTRAL");
    assert.equal(engine.trend15m(mk15("LONG", 100)).bias, "NEUTRAL", "not enough candles for EMA200");
  });

  for (const dir of ["LONG", "SHORT"] as const) {
    it(`3. ${dir}: pullback to EMA 9/15 + engulfing + 5M close beyond signal candle -> signal with 1:2`, () => {
      const S = engine.getSettings();
      const st = engine.detectSetup5m(mk5(dir), dir, S);
      assert.equal(st.ok, true, `rejected: ${st.reason}`);
      assert.equal(st.pattern, "ENGULFING");
      const b = engine.buildSignal("ETHUSDT", dir, st, { trend: engine.trend15m(mk15(dir)), liquidity: 80 }, S);
      assert.ok(b.sig, `build failed: ${b.reason} score ${b.score}`);
      const s = b.sig!;
      assert.equal(s.setup, "ENGULFING");
      assert.ok(s.score >= S.min_score);
      if (dir === "LONG") assert.ok(s.sl < st.extreme! && s.sl < s.entry && s.entry < s.tp, "SL below swing low");
      else assert.ok(s.sl > st.extreme! && s.sl > s.entry && s.entry > s.tp, "SL above swing high");
      const rr = Math.abs(s.tp - s.entry) / Math.abs(s.entry - s.sl);
      assert.ok(Math.abs(rr - 2) < 1e-3, `R:R ${rr}`);
      assert.ok(s.pullback_key?.startsWith(`ETHUSDT:${dir}:`));
    });
  }

  it("4. Recognises a pin bar (hammer) signal candle", () => {
    const st = engine.detectSetup5m(mk5("LONG", { pattern: "PIN_BAR" }), "LONG", engine.getSettings());
    assert.equal(st.ok, true, `rejected: ${st.reason}`);
    assert.equal(st.pattern, "PIN_BAR");
  });

  it("5. No signal before the break: pattern waits for a 5M close beyond the signal candle", () => {
    const st = engine.detectSetup5m(mk5("LONG", { entry: false }), "LONG", engine.getSettings());
    assert.equal(st.ok, false);
    assert.equal(st.stage, "pattern");
    assert.equal(st.reason, "no_break");
    assert.ok(st.breakLevel && st.breakLevel > st.price);
  });

  it("6. Rejects: weak volume, chasing far from EMA9, and a pullback that closes through the zone", () => {
    const S = engine.getSettings();
    assert.equal(engine.detectSetup5m(mk5("LONG", { entryVol: 300 }), "LONG", { ...S, volume_mult_min: 1.5 }).reason, "volume");
    assert.equal(engine.detectSetup5m(mk5("LONG", { chase: true }), "LONG", S).reason, "extended");
    const deep = engine.detectSetup5m(mk5("LONG", { deep: true }), "LONG", S);
    assert.equal(deep.ok, false);
    assert.equal(deep.reason, "structure_broken");
  });

  it("7. Never trades against the 15M trend: SHORT 5M setup is ignored when 15M is LONG", async () => {
    const restore = mockKlines({ AAAUSDT: { "15m": mk15("LONG"), "5m": mk5("SHORT") } });
    try {
      const out = await engine.evaluateCoin(coin("AAAUSDT"), engine.getSettings(), "full", { funding: new Map(), openSyms: new Set() });
      assert.equal(out.candidate, null);
      assert.equal(out.coin.setup_bias, "LONG");
    } finally {
      restore();
    }
  });

  it("8. Full pipeline: 15M LONG + 5M engulfing break -> READY candidate; flat 15M -> INVALID", async () => {
    const restore = mockKlines({
      BBBUSDT: { "15m": mk15("LONG"), "5m": mk5("LONG") },
      CCCUSDT: { "15m": mk15("FLAT"), "5m": mk5("LONG") },
    });
    try {
      const ctx = { funding: new Map<string, number>(), openSyms: new Set<string>() };
      const ok = await engine.evaluateCoin(coin("BBBUSDT"), engine.getSettings(), "full", ctx);
      assert.ok(ok.candidate, ok.coin.invalid_reason);
      assert.equal(ok.coin.setup_state, "READY");
      assert.equal(ok.coin.setup_type, "ENGULFING");
      const rank = await engine.evaluateCoin(coin("BBBUSDT"), engine.getSettings(), "rank", ctx);
      assert.equal(rank.candidate, null, "rank mode never emits signals");
      const flat = await engine.evaluateCoin(coin("CCCUSDT"), engine.getSettings(), "full", ctx);
      assert.equal(flat.coin.setup_state, "INVALID");
      assert.equal(flat.candidate, null);
    } finally {
      restore();
    }
  });

  it("9. No duplicates: same pullback is not re-signalled and an open symbol is skipped", async () => {
    const restore = mockKlines({ DDDUSDT: { "15m": mk15("LONG"), "5m": mk5("LONG") } });
    try {
      const S = engine.getSettings();
      const first = await engine.evaluateCoin(coin("DDDUSDT"), S, "full", { funding: new Map(), openSyms: new Set() });
      assert.ok(first.candidate);
      engine.markPullback(first.candidate!.pullback_key!);
      const again = await engine.evaluateCoin(coin("DDDUSDT"), S, "full", { funding: new Map(), openSyms: new Set() });
      assert.equal(again.candidate, null);
      assert.equal(again.coin.setup_state, "SIGNALED");
      const open = await engine.evaluateCoin(coin("DDDUSDT"), S, "full", { funding: new Map(), openSyms: new Set(["DDDUSDT"]) });
      assert.equal(open.coin.setup_state, "COOLDOWN");
    } finally {
      restore();
    }

    // The next 5M candle cannot re-trigger the same signal candle (it was already broken)
    const k5 = mk5("LONG");
    const lastC = k5[k5.length - 1];
    k5.push({ time: lastC.time + 300_000, open: lastC.close, high: lastC.close + 0.2, low: lastC.close - 0.02, close: lastC.close + 0.18, volume: 1800 });
    const st = engine.detectSetup5m(k5, "LONG", engine.getSettings());
    assert.notEqual(st.pattern === "ENGULFING" && st.ok, true);
  });

  it("10. Settings migration resets 5M strategy parameters from older versions", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "barax-mig-"));
    const prev = process.env.DATA_DIR;
    process.env.DATA_DIR = dir;
    try {
      fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({
        settings_ver: 10, pullback_tol_atr: 0.5, sl_atr_mult: 0.3, volume_mult_min: 1.2, rsi_long_max: 60, min_score: 82,
      }));
      const fresh = (await import(`../src/engine.js?mig=${Date.now()}`)) as EngineModule;
      const s = fresh.getSettings() as Record<string, unknown>;
      assert.equal(s.settings_ver, fresh.SETTINGS_VER);
      assert.equal(s.pullback_tol_atr, fresh.DEFAULTS.pullback_tol_atr);
      assert.equal(s.sl_atr_mult, fresh.DEFAULTS.sl_atr_mult);
      assert.equal(s.volume_mult_min, fresh.DEFAULTS.volume_mult_min);
      assert.equal(s.min_score, 82, "admin min score is preserved");
      assert.equal(s.rsi_long_max, undefined);
    } finally {
      process.env.DATA_DIR = prev;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
