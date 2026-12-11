export type Dir = "LONG" | "SHORT";

export interface CandleLike {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface LiquidityCluster {
  price: number;
  side: "SHORT_LIQ" | "LONG_LIQ";
  strength: number; // 0..100
  touches: number;
  distancePct: number;
}

export interface LiquiditySweepResult {
  swept: boolean;
  side: "NONE" | "SELL_SIDE_SWEEP" | "BUY_SIDE_SWEEP";
  sweepLevel: number | null;
  reclaimed: boolean;
  strength: number; // 0..100
}

export interface VolatilityRegimeResult {
  tradable: boolean;
  regime: "LOW_CHOP" | "VERIFIED_TREND" | "EXTREME_SPIKE";
  atrPct15m: number;
  emaSpreadPct: number;
  chopRatio: number; // avg(wick / range)
  reason?: string;
}

export interface Ema2050SetupResult {
  valid: boolean;
  direction: Dir | null;
  crossoverRecent: boolean;
  pullbackConfirmed: boolean;
  ema20: number;
  ema50: number;
  reason?: string;
}

export interface ReversalGuardResult {
  atRisk: boolean;
  severity: "NONE" | "WARN" | "EXIT_RECOMMENDED";
  reason?: string;
}

export function calcEmaSeries(values: number[], period: number): number[] {
  if (!values.length) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

export function calcAtr(candles: CandleLike[], period = 14): number {
  if (candles.length < 2) return 0;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const prev = candles[i - 1];
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - prev.close), Math.abs(c.low - prev.close)));
  }
  const slice = trs.slice(-Math.max(1, period));
  return slice.reduce((a, b) => a + b, 0) / slice.length;
}

export function calcVolumeSma(candles: CandleLike[], period = 20): number {
  if (!candles.length) return 0;
  const slice = candles.slice(-Math.max(1, period));
  return slice.reduce((a, b) => a + b.volume, 0) / slice.length;
}

/**
 * Detects high-density liquidity clusters (EQH/EQL + swing pockets) analogous to
 * Coinglass liquidation heatmaps above (SHORT_LIQ) and below (LONG_LIQ) price.
 */
export function detectLiquidityClusters(
  candles: CandleLike[],
  currentPrice: number,
  lookback = 60,
  bucketPct = 0.0035
): LiquidityCluster[] {
  if (candles.length < 5 || currentPrice <= 0) return [];
  const slice = candles.slice(-Math.max(10, lookback));
  const bucketSize = Math.max(currentPrice * bucketPct, 1e-9);
  const buckets = new Map<number, { side: "SHORT_LIQ" | "LONG_LIQ"; touches: number; volSum: number; priceSum: number }>();

  for (let i = 1; i < slice.length - 1; i++) {
    const prev = slice[i - 1];
    const cur = slice[i];
    const next = slice[i + 1];

    if (cur.high >= prev.high && cur.high >= next.high && cur.high > currentPrice * 1.001) {
      const key = Math.round(cur.high / bucketSize);
      const b = buckets.get(key) || { side: "SHORT_LIQ" as const, touches: 0, volSum: 0, priceSum: 0 };
      b.touches += 1;
      b.volSum += cur.volume;
      b.priceSum += cur.high;
      buckets.set(key, b);
    }
    if (cur.low <= prev.low && cur.low <= next.low && cur.low < currentPrice * 0.999) {
      const key = Math.round(cur.low / bucketSize);
      const b = buckets.get(key) || { side: "LONG_LIQ" as const, touches: 0, volSum: 0, priceSum: 0 };
      b.touches += 1;
      b.volSum += cur.volume;
      b.priceSum += cur.low;
      buckets.set(key, b);
    }
  }

  const maxVol = Math.max(1, ...Array.from(buckets.values()).map((x) => x.volSum));
  const clusters: LiquidityCluster[] = [];
  for (const b of buckets.values()) {
    const avgPrice = b.priceSum / Math.max(1, b.touches);
    const distPct = Math.abs(avgPrice - currentPrice) / currentPrice * 100;
    const strength = Math.min(100, Math.round(b.touches * 24 + (b.volSum / maxVol) * 45));
    clusters.push({
      price: avgPrice,
      side: b.side,
      strength,
      touches: b.touches,
      distancePct: Number(distPct.toFixed(3)),
    });
  }

  return clusters.sort((a, b) => b.strength - a.strength).slice(0, 8);
}

/**
 * Detects a liquidity sweep + reclaim on recent closed candles for fast signal generation.
 */
export function detectLiquiditySweep(candles: CandleLike[], lookback = 20): LiquiditySweepResult {
  if (candles.length < lookback + 2) {
    return { swept: false, side: "NONE", sweepLevel: null, reclaimed: false, strength: 0 };
  }
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const window = candles.slice(-(lookback + 2), -2);

  const swingLow = Math.min(...window.map((c) => c.low));
  const swingHigh = Math.max(...window.map((c) => c.high));

  // Sell-side sweep (wick below swingLow, close back above) -> bullish fast signal
  if (last.low < swingLow && last.close > swingLow && last.close > last.open) {
    const depth = (swingLow - last.low) / Math.max(swingLow, 1e-9);
    const strength = Math.min(100, Math.round(60 + depth * 5000));
    return { swept: true, side: "SELL_SIDE_SWEEP", sweepLevel: swingLow, reclaimed: true, strength };
  }

  // Buy-side sweep (wick above swingHigh, close back below) -> bearish fast signal
  if (last.high > swingHigh && last.close < swingHigh && last.close < last.open) {
    const depth = (last.high - swingHigh) / Math.max(swingHigh, 1e-9);
    const strength = Math.min(100, Math.round(60 + depth * 5000));
    return { swept: true, side: "BUY_SIDE_SWEEP", sweepLevel: swingHigh, reclaimed: true, strength };
  }

  // Two-bar sweep check
  if (prev.low < swingLow && last.close > swingLow && last.close > prev.high) {
    return { swept: true, side: "SELL_SIDE_SWEEP", sweepLevel: swingLow, reclaimed: true, strength: 68 };
  }
  if (prev.high > swingHigh && last.close < swingHigh && last.close < prev.low) {
    return { swept: true, side: "BUY_SIDE_SWEEP", sweepLevel: swingHigh, reclaimed: true, strength: 68 };
  }

  return { swept: false, side: "NONE", sweepLevel: null, reclaimed: false, strength: 0 };
}

/**
 * Verified Volatility Gate: blocks dead/choppy coins AND extreme whipsaw spikes
 * so signals do not reverse into SL right after entry.
 */
export function assessVolatilityRegime(
  candles15m: CandleLike[],
  candles5m: CandleLike[],
  opts: {
    minAtrPct15m: number;
    maxAtrPct15m: number;
    maxChopRatio?: number;
    maxEmaSpreadPct?: number;
  }
): VolatilityRegimeResult {
  const closes15 = candles15m.map((c) => c.close);
  const last15 = closes15[closes15.length - 1] || 0;
  const atr15 = calcAtr(candles15m, 14);
  const atrPct15m = last15 > 0 ? (atr15 / last15) * 100 : 0;

  const ema20 = calcEmaSeries(closes15, 20);
  const ema50 = calcEmaSeries(closes15, 50);
  const e20 = ema20[ema20.length - 1] || last15;
  const e50 = ema50[ema50.length - 1] || last15;
  const emaSpreadPct = e50 > 0 ? (Math.abs(e20 - e50) / e50) * 100 : 0;

  const recent5m = candles5m.slice(-16);
  let wickSum = 0;
  let count = 0;
  for (const c of recent5m) {
    const range = c.high - c.low;
    if (range <= 0) continue;
    const body = Math.abs(c.close - c.open);
    wickSum += Math.max(0, range - body) / range;
    count += 1;
  }
  const chopRatio = count > 0 ? wickSum / count : 1;

  const maxChop = opts.maxChopRatio ?? 0.72;
  const maxSpread = opts.maxEmaSpreadPct ?? 6.5;

  if (atrPct15m < opts.minAtrPct15m) {
    return {
      tradable: false,
      regime: "LOW_CHOP",
      atrPct15m,
      emaSpreadPct,
      chopRatio,
      reason: `ATR% ${atrPct15m.toFixed(2)} below min ${opts.minAtrPct15m}`,
    };
  }
  if (atrPct15m > opts.maxAtrPct15m || emaSpreadPct > maxSpread) {
    return {
      tradable: false,
      regime: "EXTREME_SPIKE",
      atrPct15m,
      emaSpreadPct,
      chopRatio,
      reason: `Volatility/extension too high (ATR% ${atrPct15m.toFixed(2)}, EMA spread ${emaSpreadPct.toFixed(2)}%)`,
    };
  }
  if (chopRatio > maxChop) {
    return {
      tradable: false,
      regime: "LOW_CHOP",
      atrPct15m,
      emaSpreadPct,
      chopRatio,
      reason: `Whipsaw chop ratio ${chopRatio.toFixed(2)} > ${maxChop}`,
    };
  }

  return {
    tradable: true,
    regime: "VERIFIED_TREND",
    atrPct15m,
    emaSpreadPct,
    chopRatio,
  };
}

/**
 * EMA 20 & 50 Crossover + Retest Strategy (matching the attached strategy poster).
 */
export function evaluateEma2050Setup(
  candles: CandleLike[],
  opts: { crossoverLookback?: number; volumeMultMin?: number } = {}
): Ema2050SetupResult {
  if (candles.length < 55) {
    return { valid: false, direction: null, crossoverRecent: false, pullbackConfirmed: false, ema20: 0, ema50: 0, reason: "insufficient_candles" };
  }
  const closes = candles.map((c) => c.close);
  const ema20 = calcEmaSeries(closes, 20);
  const ema50 = calcEmaSeries(closes, 50);
  const n = candles.length - 1;
  const e20 = ema20[n];
  const e50 = ema50[n];
  const last = candles[n];
  const prev = candles[n - 1];
  const lookback = Math.max(3, opts.crossoverLookback ?? 12);

  let goldenRecent = false;
  let deathRecent = false;
  for (let i = Math.max(1, n - lookback); i <= n; i++) {
    if (ema20[i - 1] <= ema50[i - 1] && ema20[i] > ema50[i]) goldenRecent = true;
    if (ema20[i - 1] >= ema50[i - 1] && ema20[i] < ema50[i]) deathRecent = true;
  }

  const volSma = calcVolumeSma(candles.slice(0, -1), 20);
  const volOk = volSma <= 0 || last.volume >= volSma * (opts.volumeMultMin ?? 1.05);

  // LONG: EMA 20 > EMA 50, price above EMA 50, pullback/retest near EMA 20/50 + bullish close
  if (e20 > e50 && last.close > e50 && last.close > last.open) {
    const touchedZone =
      prev.low <= ema20[n - 1] * 1.008 ||
      last.low <= e20 * 1.008 ||
      goldenRecent;
    if (touchedZone && volOk) {
      return {
        valid: true,
        direction: "LONG",
        crossoverRecent: goldenRecent,
        pullbackConfirmed: true,
        ema20: e20,
        ema50: e50,
      };
    }
  }

  // SHORT: EMA 20 < EMA 50, price below EMA 50, pullback/retest near EMA 20/50 + bearish close
  if (e20 < e50 && last.close < e50 && last.close < last.open) {
    const touchedZone =
      prev.high >= ema20[n - 1] * 0.992 ||
      last.high >= e20 * 0.992 ||
      deathRecent;
    if (touchedZone && volOk) {
      return {
        valid: true,
        direction: "SHORT",
        crossoverRecent: deathRecent,
        pullbackConfirmed: true,
        ema20: e20,
        ema50: e50,
      };
    }
  }

  return {
    valid: false,
    direction: null,
    crossoverRecent: goldenRecent || deathRecent,
    pullbackConfirmed: false,
    ema20: e20,
    ema50: e50,
    reason: "no_ema20_50_setup",
  };
}

/**
 * Post-entry reversal detector to flag when momentum flips against an open signal
 * before it grinds into full SL.
 */
export function detectReversalRisk(
  direction: Dir,
  entryPrice: number,
  recentCandles: CandleLike[]
): ReversalGuardResult {
  if (recentCandles.length < 4 || entryPrice <= 0) {
    return { atRisk: false, severity: "NONE" };
  }
  const last3 = recentCandles.slice(-3);
  const closes = recentCandles.map((c) => c.close);
  const ema20 = calcEmaSeries(closes, 20);
  const e20 = ema20[ema20.length - 1];
  const last = last3[last3.length - 1];

  if (direction === "LONG") {
    const redBars = last3.filter((c) => c.close < c.open).length;
    const belowEma = last.close < e20 * 0.996;
    const adversePct = ((entryPrice - last.close) / entryPrice) * 100;
    if (redBars >= 3 && belowEma && adversePct > 0.6) {
      return { atRisk: true, severity: "EXIT_RECOMMENDED", reason: "3 consecutive red bars below EMA 20" };
    }
    if (redBars >= 2 && belowEma) {
      return { atRisk: true, severity: "WARN", reason: "Momentum flipped bearish below EMA 20" };
    }
  } else {
    const greenBars = last3.filter((c) => c.close > c.open).length;
    const aboveEma = last.close > e20 * 1.004;
    const adversePct = ((last.close - entryPrice) / entryPrice) * 100;
    if (greenBars >= 3 && aboveEma && adversePct > 0.6) {
      return { atRisk: true, severity: "EXIT_RECOMMENDED", reason: "3 consecutive green bars above EMA 20" };
    }
    if (greenBars >= 2 && aboveEma) {
      return { atRisk: true, severity: "WARN", reason: "Momentum flipped bullish above EMA 20" };
    }
  }

  return { atRisk: false, severity: "NONE" };
}
