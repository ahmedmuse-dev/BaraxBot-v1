import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "barax-scalper-test-"));
process.env.DATA_DIR = TEST_DATA_DIR;

type EngineModule = typeof import("../src/engine.js");
type ScalperModule = typeof import("../src/scalper.js");
type NewsModule = typeof import("../src/news.js");
let engine: EngineModule;
let scalper: ScalperModule;
let news: NewsModule;

interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const DAY0 = Date.UTC(2026, 1, 10, 0, 0, 0);
const STEP_5M = 300_000;

function makeCandles(
  count: number,
  stepMs: number,
  fn: (i: number) => { open: number; high: number; low: number; close: number; volume: number },
  startMs = DAY0
): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i < count; i++) {
    out.push({ time: startMs + i * stepMs, ...fn(i) });
  }
  return out;
}

/** Build a controlled 5m series that produces a clean LONG or SHORT EMA + VWAP / RSI setup on the last bar. */
function makeScalpSeries(direction: "LONG" | "SHORT", opts: { lastVol?: number; weakLastCandle?: boolean } = {}): Candle[] {
  const count = 80;
  const lastVol = opts.lastVol ?? 2400;
  return makeCandles(count, STEP_5M, (i) => {
    if (direction === "LONG") {
      if (i < count - 12) {
        // Gentle base around 100
        const base = 100 + Math.sin(i * 0.25) * 0.25;
        return { open: base - 0.05, high: base + 0.2, low: base - 0.2, close: base + 0.04, volume: 1000 };
      }
      if (i < count - 1) {
        // Controlled steady climb so EMA9 > EMA21, price > VWAP, and RSI stays in 52..70
        const step = i - (count - 12);
        const base = 100.1 + step * 0.09;
        const dip = i % 3 === 0 ? -0.04 : 0.08;
        return { open: base, high: base + 0.22, low: base - 0.14, close: base + dip, volume: 1100 };
      }
      if (opts.weakLastCandle) {
        return { open: 101.25, high: 101.65, low: 101.10, close: 101.28, volume: lastVol };
      }
      // Strong bullish momentum candle
      return { open: 101.18, high: 101.72, low: 101.14, close: 101.68, volume: lastVol };
    }

    // SHORT mirror
    if (i < count - 12) {
      const base = 100 + Math.sin(i * 0.25) * 0.25;
      return { open: base + 0.05, high: base + 0.2, low: base - 0.2, close: base - 0.04, volume: 1000 };
    }
    if (i < count - 1) {
      const step = i - (count - 12);
      const base = 99.9 - step * 0.09;
      const bounce = i % 3 === 0 ? 0.04 : -0.08;
      return { open: base, high: base + 0.14, low: base - 0.22, close: base + bounce, volume: 1100 };
    }
    if (opts.weakLastCandle) {
      return { open: 98.75, high: 98.90, low: 98.35, close: 98.72, volume: lastVol };
    }
    return { open: 98.82, high: 98.86, low: 98.28, close: 98.32, volume: lastVol };
  });
}

describe("BaraxBot EMA + VWAP / RSI Momentum Scalper", () => {
  before(async () => {
    engine = await import("../src/engine.js");
    scalper = await import("../src/scalper.js");
    news = await import("../src/news.js");
  });

  after(() => {
    try {
      fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  });

  it("1. Enforces EMA + VWAP / RSI scalper defaults and settings validation", () => {
    const D = engine.DEFAULTS;
    assert.equal(engine.STRATEGY.id, "EMA_VWAP_RSI_SCALP");
    assert.equal(D.market_type, "futures");
    assert.equal(D.scalp_interval, "5m");
    assert.equal(D.ema_fast, 9);
    assert.equal(D.ema_slow, 21);
    assert.equal(D.rsi_period, 14);
    assert.equal(D.rsi_long_min, 52);
    assert.equal(D.rsi_long_max, 72);
    assert.equal(D.rsi_short_min, 28);
    assert.equal(D.rsi_short_max, 48);
    assert.equal(D.volume_sma_period, 20);
    assert.equal(D.volume_mult_min, 1.3);
    assert.equal(D.max_spread_pct, 0.08);
    assert.equal(D.cooldown_minutes, 20);
    assert.equal(D.min_rr, 2.0);
    assert.equal(D.auto_trade_enabled, false);
    assert.equal(D.testnet, true);

    const [, badEma] = engine.setSettings({ ema_fast: 25, ema_slow: 21 });
    assert.ok(badEma.length > 0);
    const [, badRsi] = engine.setSettings({ rsi_long_min: 70, rsi_long_max: 60 });
    assert.ok(badRsi.length > 0);
    const [, badIv] = engine.setSettings({ scalp_interval: "2h" });
    assert.ok(badIv.length > 0);
  });

  it("2. Resets Session/Intraday VWAP cleanly at 00:00 UTC in both batch and incremental state", () => {
    const day1Start = Date.UTC(2026, 2, 1, 23, 50, 0); // 23:50 UTC
    const candles: Candle[] = [
      { time: day1Start, open: 100, high: 102, low: 98, close: 100, volume: 1000 }, // typical 100
      { time: day1Start + 300_000, open: 100, high: 102, low: 98, close: 100, volume: 1000 }, // 23:55 UTC
      { time: day1Start + 600_000, open: 200, high: 203, low: 197, close: 200, volume: 500 }, // 00:00 UTC next day!
    ];
    const vwaps = scalper.sessionVwapSeries(candles);
    assert.equal(vwaps.length, 3);
    assert.ok(Math.abs(vwaps[0] - 100) < 1e-9);
    assert.ok(Math.abs(vwaps[1] - 100) < 1e-9);
    // At 00:00 UTC VWAP must reset to the new day's typical price (200), unaffected by day 1's 100
    assert.ok(Math.abs(vwaps[2] - 200) < 1e-9, `expected VWAP reset to 200, got ${vwaps[2]}`);

    // Incremental stepScalpState must also reset at 00:00 UTC
    const seed = makeCandles(30, STEP_5M, () => ({ open: 100, high: 101, low: 99, close: 100, volume: 1000 }), day1Start - 28 * STEP_5M);
    const st = scalper.initScalpState("BTCUSDT", "5m", seed, scalper.DEFAULT_SCALP_CONFIG);
    assert.ok(Math.abs(st.vwap - 100) < 1e-6);
    const nextDayBar: Candle = { time: Date.UTC(2026, 2, 2, 0, 0, 0), open: 150, high: 153, low: 147, close: 150, volume: 800 };
    scalper.stepScalpState(st, nextDayBar, scalper.DEFAULT_SCALP_CONFIG);
    assert.ok(Math.abs(st.vwap - 150) < 1e-6, `incremental VWAP should reset to 150, got ${st.vwap}`);
  });

  it("3. Incremental stepScalpState matches full initScalpState for EMA, VWAP, RSI, and Volume SMA", () => {
    const candles = makeScalpSeries("LONG");
    const cfg = { ...scalper.DEFAULT_SCALP_CONFIG };
    const full = scalper.initScalpState("ETHUSDT", "5m", candles, cfg);
    const inc = scalper.initScalpState("ETHUSDT", "5m", candles.slice(0, -1), cfg);
    scalper.stepScalpState(inc, candles[candles.length - 1], cfg, 0.02);

    assert.ok(Math.abs(inc.emaFast - full.emaFast) < 1e-9);
    assert.ok(Math.abs(inc.emaSlow - full.emaSlow) < 1e-9);
    assert.ok(Math.abs(inc.vwap - full.vwap) < 1e-9);
    assert.ok(Math.abs(inc.rsi - full.rsi) < 1e-9);
    assert.ok(Math.abs(inc.avgVolume - full.avgVolume) < 1e-9);
    assert.equal(inc.lastSpreadPct, 0.02);
  });

  it("4. Generates valid LONG and SHORT signals when EMA, VWAP, RSI, volume, and candle align", () => {
    const cfg = { ...scalper.DEFAULT_SCALP_CONFIG, minScore: 65 };

    const longCandles = makeScalpSeries("LONG");
    const longState = scalper.initScalpState("ETHUSDT", "5m", longCandles, cfg, 0.02);
    const longEv = scalper.evaluateScalpSignal(longState, cfg, { nowMs: longCandles[longCandles.length - 1].time + 1000 });
    assert.equal(longEv.ok, true, `expected LONG pass, got ${longEv.filterStatus}: ${longEv.reason}`);
    assert.equal(longEv.direction, "LONG");
    assert.equal(longEv.filterStatus, "PASS");
    assert.ok(longEv.emaFast > longEv.emaSlow);
    assert.ok(longEv.entry > longEv.vwap);
    assert.ok(longEv.rsi >= cfg.rsiLongMin && longEv.rsi <= cfg.rsiLongMax);
    assert.ok(longEv.volumeRatio >= cfg.volumeMultMin);
    assert.ok(longEv.sl !== null && longEv.tp !== null && longEv.sl < longEv.entry && longEv.entry < longEv.tp);

    const shortCandles = makeScalpSeries("SHORT");
    const shortState = scalper.initScalpState("SOLUSDT", "5m", shortCandles, cfg, 0.02);
    const shortEv = scalper.evaluateScalpSignal(shortState, cfg, { nowMs: shortCandles[shortCandles.length - 1].time + 1000 });
    assert.equal(shortEv.ok, true, `expected SHORT pass, got ${shortEv.filterStatus}: ${shortEv.reason}`);
    assert.equal(shortEv.direction, "SHORT");
    assert.equal(shortEv.filterStatus, "PASS");
    assert.ok(shortEv.emaFast < shortEv.emaSlow);
    assert.ok(shortEv.entry < shortEv.vwap);
    assert.ok(shortEv.rsi >= cfg.rsiShortMin && shortEv.rsi <= cfg.rsiShortMax);
    assert.ok(shortEv.sl !== null && shortEv.tp !== null && shortEv.tp < shortEv.entry && shortEv.entry < shortEv.sl);
  });

  it("5. Filters out excessive spread, cooldown, whipsaw chop, weak volume, and weak candles", () => {
    const cfg = { ...scalper.DEFAULT_SCALP_CONFIG, minScore: 65 };
    const longCandles = makeScalpSeries("LONG");
    const baseState = scalper.initScalpState("BTCUSDT", "5m", longCandles, cfg, 0.02);
    const now = longCandles[longCandles.length - 1].time + 1000;

    // A) Spread too high
    const spreadEv = scalper.evaluateScalpSignal(baseState, cfg, { spreadPct: 0.25, nowMs: now });
    assert.equal(spreadEv.ok, false);
    assert.equal(spreadEv.filterStatus, "SPREAD_TOO_HIGH");

    // B) Cooldown active
    const cdState = { ...baseState, lastSignalTs: now - 5 * 60_000 };
    const cdEv = scalper.evaluateScalpSignal(cdState, cfg, { spreadPct: 0.02, nowMs: now });
    assert.equal(cdEv.ok, false);
    assert.equal(cdEv.filterStatus, "COOLDOWN");

    // C) Choppy whipsaw across EMA/VWAP
    const chopState = {
      ...baseState,
      crossHistory: [
        { emaSign: 1, vwapSign: 1 },
        { emaSign: -1, vwapSign: -1 },
        { emaSign: 1, vwapSign: 1 },
        { emaSign: -1, vwapSign: -1 },
        { emaSign: 1, vwapSign: 1 },
      ],
    };
    const chopEv = scalper.evaluateScalpSignal(chopState, cfg, { spreadPct: 0.02, nowMs: now });
    assert.equal(chopEv.ok, false);
    assert.equal(chopEv.filterStatus, "WHIPSAW");

    // D) Weak volume
    const lowVolCandles = makeScalpSeries("LONG", { lastVol: 600 });
    const lowVolState = scalper.initScalpState("BTCUSDT", "5m", lowVolCandles, cfg, 0.02);
    const lowVolEv = scalper.evaluateScalpSignal(lowVolState, cfg, { nowMs: now });
    assert.equal(lowVolEv.ok, false);
    assert.equal(lowVolEv.filterStatus, "LOW_VOLUME");

    // E) Weak candle body
    const weakCandles = makeScalpSeries("LONG", { weakLastCandle: true });
    const weakState = scalper.initScalpState("BTCUSDT", "5m", weakCandles, cfg, 0.02);
    const weakEv = scalper.evaluateScalpSignal(weakState, cfg, { nowMs: now });
    assert.equal(weakEv.ok, false);
    assert.equal(weakEv.filterStatus, "WEAK_CANDLE");
  });

  it("6. Supports Futures and Spot Binance client endpoints and recovers from transient 429/500 errors", async () => {
    const futClient = new engine.BinanceFuturesClient(false, undefined, "futures");
    const spotClient = new engine.BinanceFuturesClient(false, undefined, "spot");
    assert.equal(futClient.base, "https://fapi.binance.com");
    assert.equal(spotClient.base, "https://api.binance.com");

    const origFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls === 1) {
        return new Response("Internal Error", { status: 500 });
      }
      return new Response(JSON.stringify({ symbol: "BTCUSDT", price: "95000.5" }), {
        status: 200,
      });
    }) as typeof fetch;

    try {
      const res = await spotClient.markPrice("BTCUSDT");
      assert.equal(res.symbol, "BTCUSDT");
      assert.equal(res.markPrice, "95000.5");
      assert.equal(calls, 2);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("7. Preserves signals across restart, runs recoverInterrupted(), and migrates legacy settings", async () => {
    const restartDir = fs.mkdtempSync(path.join(os.tmpdir(), "barax-restart-test-"));
    const prevDataDir = process.env.DATA_DIR;
    process.env.DATA_DIR = restartDir;

    try {
      fs.writeFileSync(
        path.join(restartDir, "settings.json"),
        JSON.stringify({ settings_ver: 11, min_rr: 2.0, auto_trade_enabled: false, testnet: true }),
        "utf-8"
      );
      fs.writeFileSync(
        path.join(restartDir, "signals.json"),
        JSON.stringify([
          {
            id: "persisted-interrupted",
            symbol: "ETHUSDT",
            direction: "LONG",
            entry: 2800,
            sl: 2770,
            tp: 2860,
            rr: 2.0,
            score: 86,
            setup: "EMA_VWAP_RSI_SCALP",
            atr_pct_15m: 0.6,
            status: "OPEN",
            created_ts: Date.now() - 60_000,
            closed_ts: null,
            close_price: null,
            pnl_pct: null,
            auto_trade: true,
            order_ids: {},
          },
        ]),
        "utf-8"
      );

      const restarted = (await import(`../src/engine.js?restart=${Date.now()}`)) as EngineModule;
      restarted.recoverInterrupted();

      const s = restarted.getSettings();
      assert.equal(s.settings_ver, restarted.SETTINGS_VER);
      assert.equal(s.ema_fast, 9);
      assert.equal(s.ema_slow, 21);
      assert.equal(s.rsi_period, 14);
      assert.equal(restarted.STATE.signals.length, 1);
      assert.equal(restarted.STATE.signals[0].auto_trade, false);
      assert.equal(restarted.STATE.signals[0].exec_error, "interrupted by restart");
    } finally {
      process.env.DATA_DIR = prevDataDir;
      try {
        fs.rmSync(restartDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup error
      }
    }
  });

  it("8. Groups High-Impact USD economic news alerts and prevents duplicate notifications", () => {
    const cpiTime = Date.UTC(2026, 11, 10, 19, 30, 0);
    const events = [
      { title: "Core CPI m/m", country: "USD", date: new Date(cpiTime).toISOString(), impact: "High" },
      { title: "Core CPI y/y", country: "USD", date: new Date(cpiTime).toISOString(), impact: "High" },
      { title: "CPI m/m", country: "USD", date: new Date(cpiTime).toISOString(), impact: "High" },
      { title: "CPI y/y", country: "USD", date: new Date(cpiTime).toISOString(), impact: "High" },
      { title: "Minor Speech", country: "USD", date: new Date(cpiTime).toISOString(), impact: "Low" },
      { title: "EUR Rate", country: "EUR", date: new Date(cpiTime).toISOString(), impact: "High" },
    ];
    const sent: Record<string, number> = {};
    const messages: string[] = [];

    // 25 minutes before release -> 1 grouped alert with all 4 High-Impact USD items
    const count1 = news.processEconomicEvents(events, (m) => messages.push(m), {
      nowMs: cpiTime - 25 * 60_000,
      leadMinutes: 30,
      sentMap: sent,
    });
    assert.equal(count1, 1);
    assert.equal(messages.length, 1);
    assert.ok(messages[0].includes("Core CPI m/m"));
    assert.ok(messages[0].includes("CPI y/y"));
    assert.ok(!messages[0].includes("Minor Speech"));
    assert.ok(!messages[0].includes("EUR Rate"));

    // Subsequent poll for the same event must not duplicate
    const count2 = news.processEconomicEvents(events, (m) => messages.push(m), {
      nowMs: cpiTime - 10 * 60_000,
      leadMinutes: 30,
      sentMap: sent,
    });
    assert.equal(count2, 0);
    assert.equal(messages.length, 1);
  });
});
