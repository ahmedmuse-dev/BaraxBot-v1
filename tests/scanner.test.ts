import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "barax-pullback-test-"));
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

const DAY0 = Date.UTC(2026, 1, 10, 0, 0, 0);

function makeCandles(
  count: number,
  stepMs: number,
  fn: (i: number) => { open: number; high: number; low: number; close: number; volume: number },
  startMs = DAY0
): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i < count; i++) {
    const bar = fn(i);
    out.push({
      time: startMs + i * stepMs,
      ...bar,
    });
  }
  return out;
}

function make4hTrend(direction: "LONG" | "SHORT" | "NEUTRAL", count = 80): Candle[] {
  return makeCandles(count, 14_400_000, (i) => {
    if (direction === "LONG") {
      const base = 100 + i * 0.85;
      return {
        open: base - 0.3,
        high: base + 0.9,
        low: base - 0.5,
        close: base + 0.45,
        volume: 5000 + (i % 5) * 300,
      };
    }
    if (direction === "SHORT") {
      const base = 220 - i * 0.85;
      return {
        open: base + 0.3,
        high: base + 0.5,
        low: base - 0.9,
        close: base - 0.45,
        volume: 5000 + (i % 5) * 300,
      };
    }
    const base = 130 + Math.sin(i * 0.8) * 1.2;
    return {
      open: base - 0.2,
      high: base + 0.8,
      low: base - 0.8,
      close: base + 0.2,
      volume: 4000,
    };
  });
}

function make1hTrend(direction: "LONG" | "SHORT" | "NEUTRAL", count = 85): Candle[] {
  return makeCandles(count, 3_600_000, (i) => {
    if (direction === "LONG") {
      const base = 100 + i * 0.55;
      return {
        open: base - 0.15,
        high: base + 0.5,
        low: base - 0.35,
        close: base + 0.25,
        volume: 3000 + (i % 4) * 200,
      };
    }
    if (direction === "SHORT") {
      const base = 200 - i * 0.55;
      return {
        open: base + 0.15,
        high: base + 0.35,
        low: base - 0.5,
        close: base - 0.25,
        volume: 3000 + (i % 4) * 200,
      };
    }
    const base = 120 + Math.sin(i * 0.9) * 0.7;
    return {
      open: base - 0.1,
      high: base + 0.5,
      low: base - 0.5,
      close: base + 0.1,
      volume: 2500,
    };
  });
}

function make15mPullback(direction: "LONG" | "SHORT", count = 85): Candle[] {
  return makeCandles(count, 900_000, (i) => {
    if (direction === "LONG") {
      // Steady uptrend up to bar 74, impulse peak bars 75-80, orderly pullback to EMA 21 on bars 81-84 (staying above EMA 50)
      if (i < 74) {
        const base = 100 + i * 0.35;
        return {
          open: base - 0.1,
          high: base + 0.4,
          low: base - 0.3,
          close: base + 0.18,
          volume: 1500,
        };
      }
      if (i <= 80) {
        const step = i - 73;
        const base = 125.9 + step * 0.42;
        return {
          open: base - 0.12,
          high: base + 0.55,
          low: base - 0.2,
          close: base + 0.32,
          volume: 1900,
        };
      }
      // Pullback bars 81..84: cool toward EMA 21 (~125.0) while holding > EMA 50 (~120.7) & higher low (>122.4)
      const pbStep = i - 80;
      const close = 128.8 - pbStep * 0.85;
      return {
        open: close + 0.35,
        high: close + 0.45,
        low: close - 0.35,
        close,
        volume: 1100,
      };
    }

    // SHORT mirror: steady downtrend -> impulse trough bars 75-80 -> pullback up toward EMA 21 on bars 81-84 (< EMA 50)
    if (i < 74) {
      const base = 200 - i * 0.35;
      return {
        open: base + 0.1,
        high: base + 0.3,
        low: base - 0.4,
        close: base - 0.18,
        volume: 1500,
      };
    }
    if (i <= 80) {
      const step = i - 73;
      const base = 174.1 - step * 0.42;
      return {
        open: base + 0.12,
        high: base + 0.2,
        low: base - 0.55,
        close: base - 0.32,
        volume: 1900,
      };
    }
    const pbStep = i - 80;
    const close = 171.2 + pbStep * 0.85;
    return {
      open: close - 0.35,
      high: close + 0.35,
      low: close - 0.45,
      close,
      volume: 1100,
    };
  });
}

function make5mEntry(direction: "LONG" | "SHORT", volLast = 2600, count = 80): Candle[] {
  return makeCandles(count, 300_000, (i) => {
    if (direction === "LONG") {
      if (i < count - 8) {
        const base = 122 + i * 0.08 + Math.sin(i * 0.6) * 0.12;
        return {
          open: base - 0.05,
          high: base + 0.22,
          low: base - 0.2,
          close: base + 0.06,
          volume: 1000,
        };
      }
      if (i < count - 1) {
        // Shallow dip cooling into EMA 21 zone
        const step = i - (count - 9);
        const base = 127.6 - step * 0.28;
        return {
          open: base + 0.1,
          high: base + 0.18,
          low: base - 0.2,
          close: base - 0.1,
          volume: 950,
        };
      }
      // Strong bullish confirmation candle reclaiming EMA 9 / 21 / 50 on high volume
      return {
        open: 125.65,
        high: 126.95,
        low: 125.55,
        close: 126.85,
        volume: volLast,
      };
    }

    // SHORT mirror
    if (i < count - 8) {
      const base = 178 - i * 0.08 + Math.sin(i * 0.6) * 0.12;
      return {
        open: base + 0.05,
        high: base + 0.2,
        low: base - 0.22,
        close: base - 0.06,
        volume: 1000,
      };
    }
    if (i < count - 1) {
      const step = i - (count - 9);
      const base = 172.4 + step * 0.28;
      return {
        open: base - 0.1,
        high: base + 0.2,
        low: base - 0.18,
        close: base + 0.1,
        volume: 950,
      };
    }
    return {
      open: 174.35,
      high: 174.45,
      low: 173.05,
      close: 173.15,
      volume: volLast,
    };
  });
}

describe("BaraxBot Clean EMA Pullback Strategy", () => {
  before(async () => {
    engine = await import("../src/engine.js");
  });

  after(() => {
    try {
      fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  });

  it("1. Enforces single-strategy EMA Pullback config, safety defaults, and removes old strategies", () => {
    const D = engine.DEFAULTS;
    assert.equal(D.strategy, "EMA_PULLBACK");
    assert.equal(D.tf_direction, "4h");
    assert.equal(D.tf_trend, "1h");
    assert.equal(D.tf_pullback, "15m");
    assert.equal(D.tf_entry, "5m");
    assert.equal(D.ema_fast, 9);
    assert.equal(D.ema_pullback, 21);
    assert.equal(D.ema_slow, 50);
    assert.equal(D.rsi_period, 14);
    assert.equal(D.atr_period, 14);
    assert.equal(D.volume_sma_period, 20);
    assert.equal(D.discovery_pool_size, 100);
    assert.equal(D.priority_watchlist_size, 30);
    assert.equal(D.min_rr, 2.0);
    assert.equal(D.min_score, 80);
    assert.equal(D.max_active_signals, 3);
    assert.equal(D.prevent_duplicate_signals, true);
    assert.equal(D.auto_trade_enabled, false);
    assert.equal(D.testnet, true);

    // Confirm old competing strategies and Radar/ADX/VWAP/MACD were completely removed
    const modRecord = engine as Record<string, unknown>;
    for (const removed of [
      "detectBreakout",
      "detectLiquiditySweep",
      "detectLiquiditySweepAuto",
      "runMarketRadar",
      "radarLoop",
      "getRadar",
      "computeRadarMetrics",
      "adx",
      "sessionVwap",
      "macdHistogram",
    ]) {
      assert.equal(modRecord[removed], undefined, `old export ${removed} should be removed`);
    }

    // Validation rejects invalid EMA order and out-of-range thresholds
    const [, badEmaErrs] = engine.setSettings({ ema_fast: 30, ema_pullback: 21, ema_slow: 50 });
    assert.ok(badEmaErrs.length > 0);
    const [, badRangeErrs] = engine.setSettings({ min_score: 120, min_rr: 0.4 });
    assert.equal(badRangeErrs.length, 2);
  });

  it("2. Detects valid LONG EMA Pullback across 4H -> 1H -> 15M -> 5M with >= 1:2 R:R and score >= 80", () => {
    const S = { ...engine.DEFAULTS, min_score: 80, min_rr: 2.0 };
    const k4h = make4hTrend("LONG");
    const k1h = make1hTrend("LONG");
    const k15 = make15mPullback("LONG");
    const k5 = make5mEntry("LONG", 2600);

    const res = engine.evaluatePullbackFromCandles("ETHUSDT", k4h, k1h, k15, k5, "LONG", 0.0001, S);
    assert.ok(res.candidate, `expected LONG candidate, rejected: ${res.rejectReason}`);
    const sig = res.candidate;
    assert.equal(sig.direction, "LONG");
    assert.equal(sig.setup, "EMA_PULLBACK");
    assert.equal(sig.htf_4h, "LONG");
    assert.equal(sig.htf_1h, "LONG");
    assert.ok(sig.score >= 80 && sig.score <= 100, `score was ${sig.score}`);
    assert.ok(sig.sl < sig.entry && sig.entry < sig.tp);
    const rrActual = (sig.tp - sig.entry) / (sig.entry - sig.sl);
    assert.ok(Math.abs(rrActual - 2.0) < 1e-4, `expected 1:2 R:R, got ${rrActual}`);
    assert.ok(sig.pullback_id && sig.pullback_id.startsWith("ETHUSDT:LONG:"));
  });

  it("3. Detects valid SHORT EMA Pullback across 4H -> 1H -> 15M -> 5M with >= 1:2 R:R and score >= 80", () => {
    const S = { ...engine.DEFAULTS, min_score: 80, min_rr: 2.0 };
    const k4h = make4hTrend("SHORT");
    const k1h = make1hTrend("SHORT");
    const k15 = make15mPullback("SHORT");
    const k5 = make5mEntry("SHORT", 2600);

    const res = engine.evaluatePullbackFromCandles("SOLUSDT", k4h, k1h, k15, k5, "SHORT", -0.0001, S);
    assert.ok(res.candidate, `expected SHORT candidate, rejected: ${res.rejectReason}`);
    const sig = res.candidate;
    assert.equal(sig.direction, "SHORT");
    assert.equal(sig.setup, "EMA_PULLBACK");
    assert.equal(sig.htf_4h, "SHORT");
    assert.equal(sig.htf_1h, "SHORT");
    assert.ok(sig.score >= 80 && sig.score <= 100, `score was ${sig.score}`);
    assert.ok(sig.tp < sig.entry && sig.entry < sig.sl);
    const rrActual = (sig.entry - sig.tp) / (sig.sl - sig.entry);
    assert.ok(Math.abs(rrActual - 2.0) < 1e-4, `expected 1:2 R:R, got ${rrActual}`);
    assert.ok(sig.pullback_id && sig.pullback_id.startsWith("SOLUSDT:SHORT:"));
  });

  it("4. Rejects invalid trend (4H neutral or 4H/1H trend mismatch)", () => {
    const S = { ...engine.DEFAULTS };
    const rejNeutral = {
      cooldown_or_open: 0, dir_4h: 0, trend_1h: 0, pullback_15m: 0, confirm_5m: 0,
      volume_confirm: 0, funding_or_btc: 0, rr_or_sl: 0, low_score: 0, duplicate: 0, error: 0,
    };
    const neutralRes = engine.evaluatePullbackFromCandles(
      "ADAUSDT",
      make4hTrend("NEUTRAL"),
      make1hTrend("LONG"),
      make15mPullback("LONG"),
      make5mEntry("LONG"),
      "NEUTRAL",
      0,
      S,
      rejNeutral
    );
    assert.equal(neutralRes.candidate, null);
    assert.equal(rejNeutral.dir_4h, 1);

    const rejMismatch = { ...rejNeutral, dir_4h: 0 };
    const mismatchRes = engine.evaluatePullbackFromCandles(
      "ADAUSDT",
      make4hTrend("LONG"),
      make1hTrend("SHORT"),
      make15mPullback("LONG"),
      make5mEntry("LONG"),
      "LONG",
      0,
      S,
      rejMismatch
    );
    assert.equal(mismatchRes.candidate, null);
    assert.equal(rejMismatch.trend_1h, 1);
  });

  it("5. Rejects false pullbacks (EMA 50 break, swing structure break, or no EMA 21 pullback)", () => {
    const S = { ...engine.DEFAULTS };

    // A) Pullback closes decisively below EMA 50
    const brokenEma50 = make15mPullback("LONG");
    brokenEma50[brokenEma50.length - 1] = {
      ...brokenEma50[brokenEma50.length - 1],
      open: 122.5,
      high: 122.7,
      low: 117.0,
      close: 117.5,
    };
    const rA = engine.detect15mPullback("BNBUSDT", brokenEma50, "LONG", S);
    assert.equal(rA.valid, false);

    // B) Pullback breaks prior swing low structure while barely touching below EMA 50 threshold
    const brokenStructure = make15mPullback("LONG");
    // Spike bar 70 low slightly higher, then drop last bar below priorSwingLow
    for (let i = 60; i < 80; i++) {
      brokenStructure[i] = { ...brokenStructure[i], low: Math.max(brokenStructure[i].low, 124.5) };
    }
    brokenStructure[brokenStructure.length - 1] = {
      ...brokenStructure[brokenStructure.length - 1],
      low: 120.2,
      close: 121.0,
    };
    const rB = engine.detect15mPullback("BNBUSDT", brokenStructure, "LONG", S);
    assert.equal(rB.valid, false);

    // C) Pure vertical rally with zero pullback toward EMA 21
    const noPullback = makeCandles(85, 900_000, (i) => {
      const base = 100 + i * 0.8;
      return { open: base - 0.1, high: base + 0.4, low: base - 0.05, close: base + 0.35, volume: 1500 };
    });
    const rC = engine.detect15mPullback("BNBUSDT", noPullback, "LONG", S);
    assert.equal(rC.valid, false);
  });

  it("6. Rejects weak volume on 5M entry confirmation against Volume SMA 20", () => {
    const S = { ...engine.DEFAULTS };
    const rej = {
      cooldown_or_open: 0, dir_4h: 0, trend_1h: 0, pullback_15m: 0, confirm_5m: 0,
      volume_confirm: 0, funding_or_btc: 0, rr_or_sl: 0, low_score: 0, duplicate: 0, error: 0,
    };
    const lowVol5m = make5mEntry("LONG", 500); // ~0.5x of ~995 Vol SMA 20 (< 1.15x required)
    const res = engine.evaluatePullbackFromCandles(
      "XRPUSDT",
      make4hTrend("LONG"),
      make1hTrend("LONG"),
      make15mPullback("LONG"),
      lowVol5m,
      "LONG",
      0,
      S,
      rej
    );
    assert.equal(res.candidate, null);
    assert.equal(rej.volume_confirm, 1);
  });

  it("7. Enforces 5M candle-close confirmation and eliminates look-ahead bias", () => {
    const S = { ...engine.DEFAULTS };
    const k5 = make5mEntry("LONG", 2600);
    const lastClosed = k5[k5.length - 1];
    const unclosedFormingBar: Candle = {
      time: lastClosed.time + 300_000,
      open: 126.85,
      high: 132.0,
      low: 126.8,
      close: 131.5,
      volume: 9999,
    };
    const withUnclosed = [...k5, unclosedFormingBar];

    // Simulated current time is 120s into the forming bar -> unclosed bar MUST be excluded
    const refNowMs = unclosedFormingBar.time + 120_000;
    const closedOnly = engine.dropUnclosedCandle(withUnclosed, "5m", refNowMs);
    assert.equal(closedOnly.length, k5.length);
    assert.equal(closedOnly[closedOnly.length - 1].time, lastClosed.time);

    // Once the 5m bar actually closes (time + 300_000), it is included
    const afterClose = engine.dropUnclosedCandle(withUnclosed, "5m", unclosedFormingBar.time + 300_000);
    assert.equal(afterClose.length, withUnclosed.length);

    // Opposite-color / weak 5m close fails entry confirmation
    const bearishClose5m = [
      ...k5.slice(0, -1),
      { ...lastClosed, open: 126.9, close: 125.9, low: 125.8, high: 127.0 },
    ];
    const entryCheck = engine.detect5mEntryConfirmation(bearishClose5m, "LONG", S);
    assert.equal(entryCheck.confirmed, false);
  });

  it("8. Prevents duplicate signals and repeated triggers from the same pullback", () => {
    const S = { ...engine.DEFAULTS, max_active_signals: 3, prevent_duplicate_signals: true };
    const barTs = 1770000000000;
    const pbId = "ETHUSDT:LONG:1769990000000";

    const sig1 = {
      id: "sig-1",
      symbol: "ETHUSDT",
      direction: "LONG" as const,
      entry: 2500,
      sl: 2475,
      tp: 2550,
      rr: 2.0,
      score: 91,
      pullback_id: pbId,
      bar_ts: barTs,
      setup: "EMA_PULLBACK",
      atr_pct_15m: 0.65,
      status: "OPEN",
      created_ts: Date.now() - 600_000,
      closed_ts: null,
      close_price: null,
      pnl_pct: null,
      auto_trade: false,
      order_ids: {},
    };

    const sentBars = new Set<string>();
    const consumedPb = new Set<string>();

    // Open symbol blocks even a different direction/pullback while active
    assert.equal(
      engine.hasDuplicateSignal(
        { symbol: "ETHUSDT", direction: "SHORT", bar_ts: barTs + 300_000, setup: "EMA_PULLBACK", pullback_id: "ETHUSDT:SHORT:1" },
        [sig1],
        sentBars,
        true,
        consumedPb
      ),
      "open_symbol"
    );

    // Close sig-1, then mark pullback + bar consumed
    const closedSig = { ...sig1, status: "TP", closed_ts: Date.now() - 300_000, close_price: 2550 };
    consumedPb.add(pbId);
    sentBars.add(`ETHUSDT:LONG:${barTs}`);

    // Same pullback_id on a LATER 5m candle is still blocked ("same_pullback")
    assert.equal(
      engine.hasDuplicateSignal(
        { symbol: "ETHUSDT", direction: "LONG", bar_ts: barTs + 600_000, setup: "EMA_PULLBACK", pullback_id: pbId },
        [closedSig],
        sentBars,
        true,
        consumedPb
      ),
      "same_pullback"
    );

    // Fresh pullback_id + new 5m candle is allowed
    assert.equal(
      engine.hasDuplicateSignal(
        { symbol: "ETHUSDT", direction: "LONG", bar_ts: barTs + 900_000, setup: "EMA_PULLBACK", pullback_id: "ETHUSDT:LONG:1770000900000" },
        [closedSig],
        sentBars,
        true,
        consumedPb
      ),
      null
    );

    // Within a single batch, duplicate candidates for same symbol are deduplicated
    const batch = [
      sig1,
      { ...sig1, id: "sig-2", score: 85, pullback_id: "ETHUSDT:LONG:2" },
    ];
    const rot = engine.selectRotationCandidates(batch, [], S, new Set(), new Set());
    assert.equal(rot.selected.length, 1);
    assert.equal(rot.selected[0].id, "sig-1");
    assert.equal(rot.skippedDuplicates, 1);
  });

  it("9. Enforces max 3 active signals and reopens slots when a signal closes", () => {
    const S = { ...engine.DEFAULTS, max_active_signals: 3, min_score: 80, prevent_duplicate_signals: true };
    const barTs = 1770005000000;
    const mk = (symbol: string, score: number, bTs = barTs) => ({
      id: `${symbol}-${score}-${bTs}`,
      symbol,
      direction: "LONG" as const,
      entry: 100,
      sl: 98,
      tp: 104,
      rr: 2.0,
      score,
      pullback_id: `${symbol}:LONG:${bTs}`,
      bar_ts: bTs,
      setup: "EMA_PULLBACK",
      atr_pct_15m: 0.8,
      status: "OPEN",
      created_ts: Date.now(),
      closed_ts: null,
      close_price: null,
      pnl_pct: null,
      auto_trade: false,
      order_ids: {},
    });

    engine.STATE.signals = [];
    const rot1 = engine.selectRotationCandidates(
      [mk("ADAUSDT", 84), mk("BTCUSDT", 94), mk("ETHUSDT", 90), mk("SOLUSDT", 92), mk("DOGEUSDT", 76)],
      [],
      S,
      new Set(),
      new Set()
    );
    assert.equal(rot1.selected.length, 3);
    assert.deepEqual(rot1.selected.map((s) => s.symbol), ["BTCUSDT", "SOLUSDT", "ETHUSDT"]);
    assert.equal(rot1.skippedSlotCap, 1); // ADAUSDT capped; DOGEUSDT < 80

    for (const s of rot1.selected) engine.addSignal(s);
    assert.equal(engine.openSignals().length, 3);

    // At capacity (3/3), new candidate cannot enter
    const rotFull = engine.selectRotationCandidates(
      [mk("XRPUSDT", 95, barTs + 300_000)],
      engine.STATE.signals,
      S,
      new Set(),
      new Set()
    );
    assert.equal(rotFull.selected.length, 0);

    // Close 1 signal -> frees 1 slot -> highest-scoring eligible candidate enters
    engine.closeSignal(rot1.selected[0].id, "TP", 104);
    assert.equal(engine.openSignals().length, 2);

    const rotReopen = engine.selectRotationCandidates(
      [mk("ADAUSDT", 84, barTs + 300_000), mk("XRPUSDT", 95, barTs + 300_000)],
      engine.STATE.signals,
      S,
      new Set(),
      new Set()
    );
    assert.equal(rotReopen.selected.length, 1);
    assert.equal(rotReopen.selected[0].symbol, "XRPUSDT");
  });

  it("10. Recovers from Binance API transient errors (429/500) and ignores invalid/missing candles", async () => {
    // Candle sanitization & validation safety checks
    const dirtyRows = [
      [1770000000000, "100", "102", "99", "101", "1200"],
      [1770000300000, "NaN", "102", "99", "101", "1200"],
      [1770000600000, "100", "98", "101", "99", "1200"], // high < low
      ["bad"],
    ];
    const clean = engine.sanitizeCandles(dirtyRows);
    assert.equal(clean.length, 1);
    assert.equal(engine.validateCandles(clean, 50), false);

    // Mock fetch to simulate 429 rate-limit -> 500 server error -> 200 recovery
    const origFetch = globalThis.fetch;
    let calls = 0;
    const retriesBefore = engine.DIAG.api.retries;
    const rlBefore = engine.DIAG.api.rate_limits;

    globalThis.fetch = (async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(JSON.stringify({ code: -1003, msg: "Too many requests" }), {
          status: 429,
          headers: { "retry-after": "0" },
        });
      }
      if (calls === 2) {
        return new Response("Internal Error", { status: 500 });
      }
      return new Response(JSON.stringify({ symbol: "BTCUSDT", markPrice: "95000.5", lastFundingRate: "0.0001" }), {
        status: 200,
        headers: { "x-mbx-used-weight-1m": "42" },
      });
    }) as typeof fetch;

    try {
      const client = new engine.BinanceFuturesClient(true);
      const res = await client.request<{ symbol: string; markPrice: string }>(
        "GET",
        "/fapi/v1/premiumIndex",
        { symbol: "BTCUSDT" },
        { retries: 3, retryDelayMs: 5 }
      );
      assert.equal(res.symbol, "BTCUSDT");
      assert.equal(calls, 3);
      assert.ok(engine.DIAG.api.retries >= retriesBefore + 2);
      assert.ok(engine.DIAG.api.rate_limits >= rlBefore + 1);
      assert.equal(engine.DIAG.api.used_weight_1m, 42);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("11. Preserves signals & consumed pullbacks across scanner restart and migrates legacy settings", async () => {
    const restartDir = fs.mkdtempSync(path.join(os.tmpdir(), "barax-restart-test-"));
    const prevDataDir = process.env.DATA_DIR;
    process.env.DATA_DIR = restartDir;

    try {
      // Seed legacy settings + persisted signals prior to restart
      fs.writeFileSync(
        path.join(restartDir, "settings.json"),
        JSON.stringify({
          settings_ver: 6,
          discovery_pool_size: 50,
          priority_watchlist_size: 10,
          min_rr: 1.5,
          min_score: 75,
          auto_trade_enabled: false,
          testnet: true,
        }),
        "utf-8"
      );

      const persistedSignals = [
        {
          id: "persisted-closed",
          symbol: "SOLUSDT",
          direction: "LONG",
          entry: 150,
          sl: 147,
          tp: 156,
          rr: 2.0,
          score: 88,
          pullback_id: "SOLUSDT:LONG:1770001110000",
          bar_ts: 1770001200000,
          setup: "EMA_PULLBACK",
          atr_pct_15m: 0.7,
          status: "TP",
          created_ts: Date.now() - 3600_000,
          closed_ts: Date.now() - 1800_000,
          close_price: 156,
          pnl_pct: 4.0,
          auto_trade: false,
          order_ids: {},
        },
        {
          id: "persisted-interrupted",
          symbol: "ETHUSDT",
          direction: "SHORT",
          entry: 2800,
          sl: 2830,
          tp: 2740,
          rr: 2.0,
          score: 86,
          pullback_id: "ETHUSDT:SHORT:1770002220000",
          bar_ts: 1770002400000,
          setup: "EMA_PULLBACK",
          atr_pct_15m: 0.6,
          status: "OPEN",
          created_ts: Date.now() - 60_000,
          closed_ts: null,
          close_price: null,
          pnl_pct: null,
          auto_trade: true,
          order_ids: {},
        },
      ];
      fs.writeFileSync(path.join(restartDir, "signals.json"), JSON.stringify(persistedSignals), "utf-8");

      // Load fresh module instance simulating process restart
      const restarted = (await import(`../src/engine.js?restart=${Date.now()}`)) as EngineModule;
      restarted.recoverInterrupted();

      const s = restarted.getSettings();
      assert.equal(s.settings_ver, restarted.SETTINGS_VER);
      assert.equal(s.strategy, "EMA_PULLBACK");
      assert.equal(s.discovery_pool_size, 100);
      assert.equal(s.priority_watchlist_size, 30);
      assert.equal(s.min_rr, 2.0);
      assert.equal(s.min_score, 80);
      assert.equal(s.auto_trade_enabled, false);
      assert.equal(s.testnet, true);

      assert.equal(restarted.STATE.signals.length, 2);
      const interrupted = restarted.STATE.signals.find((x) => x.id === "persisted-interrupted");
      assert.equal(interrupted?.auto_trade, false);
      assert.equal(interrupted?.exec_error, "interrupted by restart");

      // Consumed pullback from before restart MUST still prevent duplicate signal on restart
      const dupAfterRestart = restarted.hasDuplicateSignal(
        {
          symbol: "SOLUSDT",
          direction: "LONG",
          bar_ts: 1770009900000,
          setup: "EMA_PULLBACK",
          pullback_id: "SOLUSDT:LONG:1770001110000",
        },
        restarted.STATE.signals,
        new Set(),
        true
      );
      assert.equal(dupAfterRestart, "same_pullback");
    } finally {
      process.env.DATA_DIR = prevDataDir;
      try {
        fs.rmSync(restartDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup error
      }
    }
  });
});
