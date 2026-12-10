import type { Candle } from "./engine.js";

export type ScalpDir = "LONG" | "SHORT";
export type ScalpBias = ScalpDir | "NEUTRAL";

export interface ScalpConfig {
  interval: string;
  emaFast: number;
  emaSlow: number;
  rsiPeriod: number;
  rsiLongMin: number;
  rsiLongMax: number;
  rsiOverbought: number;
  rsiShortMin: number;
  rsiShortMax: number;
  rsiOversold: number;
  volumeSmaPeriod: number;
  volumeMultMin: number;
  atrPeriod: number;
  minBodyRatio: number;
  minCloseLoc: number;
  whipsawLookback: number;
  maxWhipsawCrosses: number;
  maxSpreadPct: number;
  cooldownMinutes: number;
  slAtrMult: number;
  minRiskAtr: number;
  minRiskPct: number;
  maxSlPct: number;
  minRr: number;
  minScore: number;
  maxVwapDistanceAtr: number;
  structureLookback: number;
  tpObstacleBufferAtr: number;
}

export const DEFAULT_SCALP_CONFIG: ScalpConfig = {
  interval: "5m",
  emaFast: 9,
  emaSlow: 21,
  rsiPeriod: 14,
  rsiLongMin: 52,
  rsiLongMax: 72,
  rsiOverbought: 75,
  rsiShortMin: 28,
  rsiShortMax: 48,
  rsiOversold: 25,
  volumeSmaPeriod: 20,
  volumeMultMin: 1.5,
  atrPeriod: 14,
  minBodyRatio: 0.5,
  minCloseLoc: 0.68,
  whipsawLookback: 10,
  maxWhipsawCrosses: 2,
  maxSpreadPct: 0.08,
  cooldownMinutes: 20,
  slAtrMult: 0.35,
  minRiskAtr: 0.6,
  minRiskPct: 0.2,
  maxSlPct: 1.0,
  minRr: 1.6,
  minScore: 78,
  maxVwapDistanceAtr: 2.2,
  structureLookback: 24,
  tpObstacleBufferAtr: 0.1,
};

export type ScalpFilterStatus =
  | "PASS"
  | "NO_DATA"
  | "SPREAD_TOO_HIGH"
  | "COOLDOWN"
  | "WHIPSAW"
  | "NO_ALIGNMENT"
  | "RSI_FILTER"
  | "LOW_VOLUME"
  | "WEAK_CANDLE"
  | "RR_OR_SL"
  | "ENTRY_TOO_EXTENDED"
  | "NO_FOLLOW_THROUGH"
  | "TP_BLOCKED"
  | "LOW_SCORE";

export interface SymbolScalpState {
  symbol: string;
  interval: string;
  candles: Candle[];
  emaFast: number;
  emaSlow: number;
  prevEmaFast: number;
  prevEmaSlow: number;
  vwap: number;
  vwapDayKey: number;
  cumPV: number;
  cumVol: number;
  rsi: number;
  avgGain: number;
  avgLoss: number;
  prevClose: number;
  avgVolume: number;
  atr: number;
  atrRma: number;
  lastBarTs: number;
  lastSpreadPct: number | null;
  lastBid: number | null;
  lastAsk: number | null;
  lastSignalTs: number;
  lastSignalDir: ScalpDir | null;
  /** Recent (emaFast - emaSlow) signs and (close - vwap) signs for whipsaw detection */
  crossHistory: Array<{ emaSign: number; vwapSign: number }>;
}

export interface ScalpEvaluation {
  ok: boolean;
  direction: ScalpBias;
  filterStatus: ScalpFilterStatus;
  reason: string;
  confidence: number;
  entry: number;
  sl: number | null;
  tp: number | null;
  rr: number;
  emaFast: number;
  emaSlow: number;
  vwap: number;
  rsi: number;
  atr: number;
  atrPct: number;
  volumeRatio: number;
  bodyRatio: number;
  closeLoc: number;
  whipsawCrosses: number;
  spreadPct: number | null;
  barTs: number;
}

const clamp01 = (n: number): number => Math.max(0, Math.min(1, n));
const round1 = (n: number): number => Math.round(n * 10) / 10;
const round8 = (n: number): number => Math.round(n * 1e8) / 1e8;

export function utcDayKey(tsMs: number): number {
  return Math.floor(tsMs / 86_400_000);
}

export function emaSeries(values: number[], period: number): number[] {
  if (!values.length) return [];
  const p = Math.max(1, Math.trunc(period));
  const k = 2.0 / (p + 1);
  if (values.length < p) {
    const out = [values[0]];
    for (let i = 1; i < values.length; i++) {
      out.push(values[i] * k + out[out.length - 1] * (1 - k));
    }
    return out;
  }
  const sma = values.slice(0, p).reduce((a, b) => a + b, 0) / p;
  const out = new Array<number>(values.length);
  for (let i = 0; i < p - 1; i++) out[i] = values[i];
  out[p - 1] = sma;
  for (let i = p; i < values.length; i++) {
    out[i] = values[i] * k + out[i - 1] * (1 - k);
  }
  return out;
}

export function nextEma(prevEma: number, value: number, period: number): number {
  const k = 2.0 / (Math.max(1, Math.trunc(period)) + 1);
  return value * k + prevEma * (1 - k);
}

/** Session / Intraday VWAP series resetting cleanly at 00:00 UTC each day. */
export function sessionVwapSeries(candles: Candle[]): number[] {
  const out: number[] = [];
  let curDay = -1;
  let cumPV = 0;
  let cumVol = 0;
  for (const c of candles) {
    const day = utcDayKey(c.time);
    if (day !== curDay) {
      curDay = day;
      cumPV = 0;
      cumVol = 0;
    }
    const typical = (c.high + c.low + c.close) / 3;
    if (Number.isFinite(c.volume) && c.volume > 0) {
      cumPV += typical * c.volume;
      cumVol += c.volume;
    }
    out.push(cumVol > 0 ? cumPV / cumVol : c.close);
  }
  return out;
}

export function rsiSeries(values: number[], period = 14): number[] {
  const p = Math.max(2, Math.trunc(period));
  if (values.length < p + 1) return values.map(() => 50);
  const out = new Array<number>(values.length).fill(50);
  let sumGain = 0;
  let sumLoss = 0;
  for (let i = 1; i <= p; i++) {
    const d = values[i] - values[i - 1];
    sumGain += Math.max(d, 0);
    sumLoss += Math.max(-d, 0);
  }
  let avgGain = sumGain / p;
  let avgLoss = sumLoss / p;
  out[p] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = p + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    avgGain = (avgGain * (p - 1) + Math.max(d, 0)) / p;
    avgLoss = (avgLoss * (p - 1) + Math.max(-d, 0)) / p;
    out[i] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function computeRollingAvgVolume(candles: Candle[], period = 20): number {
  const p = Math.max(1, Math.trunc(period));
  if (candles.length < p + 1) return 0;
  let sum = 0;
  for (let i = candles.length - 1 - p; i < candles.length - 1; i++) {
    sum += candles[i].volume;
  }
  return sum / p;
}

export function computeAtr(candles: Candle[], period = 14): number {
  const p = Math.max(1, Math.trunc(period));
  if (candles.length < 2) return 0;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const h = candles[i].high;
    const l = candles[i].low;
    const pc = candles[i - 1].close;
    trs.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
  }
  if (trs.length <= p) return trs.reduce((a, b) => a + b, 0) / trs.length;
  let rma = trs.slice(0, p).reduce((a, b) => a + b, 0) / p;
  for (let i = p; i < trs.length; i++) {
    rma = (rma * (p - 1) + trs[i]) / p;
  }
  return rma;
}

function countWhipsawCrosses(history: Array<{ emaSign: number; vwapSign: number }>, lookback: number): number {
  const tail = history.slice(-Math.max(3, lookback));
  if (tail.length < 2) return 0;
  let crosses = 0;
  for (let i = 1; i < tail.length; i++) {
    if (tail[i].emaSign !== 0 && tail[i - 1].emaSign !== 0 && tail[i].emaSign !== tail[i - 1].emaSign) {
      crosses += 1;
    }
    if (tail[i].vwapSign !== 0 && tail[i - 1].vwapSign !== 0 && tail[i].vwapSign !== tail[i - 1].vwapSign) {
      crosses += 1;
    }
  }
  return crosses;
}

const MAX_STATE_CANDLES = 250;

export function initScalpState(
  symbol: string,
  interval: string,
  candles: Candle[],
  cfg: ScalpConfig = DEFAULT_SCALP_CONFIG,
  spreadPct: number | null = null
): SymbolScalpState {
  const kept = candles.slice(-MAX_STATE_CANDLES);
  const closes = kept.map((c) => c.close);
  const eFast = emaSeries(closes, cfg.emaFast);
  const eSlow = emaSeries(closes, cfg.emaSlow);
  const vwaps = sessionVwapSeries(kept);

  // Compute Wilder RSI + internal avgGain/avgLoss for O(1) incremental updates
  const p = Math.max(2, Math.trunc(cfg.rsiPeriod));
  let avgGain = 0;
  let avgLoss = 0;
  let lastRsi = 50;
  if (closes.length >= p + 1) {
    for (let i = 1; i <= p; i++) {
      const d = closes[i] - closes[i - 1];
      avgGain += Math.max(d, 0);
      avgLoss += Math.max(-d, 0);
    }
    avgGain /= p;
    avgLoss /= p;
    for (let i = p + 1; i < closes.length; i++) {
      const d = closes[i] - closes[i - 1];
      avgGain = (avgGain * (p - 1) + Math.max(d, 0)) / p;
      avgLoss = (avgLoss * (p - 1) + Math.max(-d, 0)) / p;
    }
    lastRsi = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  }

  // Session VWAP cumulative accumulators for the latest UTC day
  let vwapDayKey = -1;
  let cumPV = 0;
  let cumVol = 0;
  if (kept.length > 0) {
    vwapDayKey = utcDayKey(kept[kept.length - 1].time);
    for (const c of kept) {
      if (utcDayKey(c.time) === vwapDayKey && c.volume > 0) {
        cumPV += ((c.high + c.low + c.close) / 3) * c.volume;
        cumVol += c.volume;
      }
    }
  }

  const n = kept.length - 1;
  const crossHistory: Array<{ emaSign: number; vwapSign: number }> = [];
  const startIdx = Math.max(0, kept.length - Math.max(12, cfg.whipsawLookback + 2));
  for (let i = startIdx; i < kept.length; i++) {
    const eDiff = eFast[i] - eSlow[i];
    const vDiff = kept[i].close - vwaps[i];
    crossHistory.push({
      emaSign: eDiff > 0 ? 1 : eDiff < 0 ? -1 : 0,
      vwapSign: vDiff > 0 ? 1 : vDiff < 0 ? -1 : 0,
    });
  }

  const atrVal = computeAtr(kept, cfg.atrPeriod);
  return {
    symbol,
    interval,
    candles: kept,
    emaFast: n >= 0 ? eFast[n] : 0,
    emaSlow: n >= 0 ? eSlow[n] : 0,
    prevEmaFast: n >= 1 ? eFast[n - 1] : n >= 0 ? eFast[n] : 0,
    prevEmaSlow: n >= 1 ? eSlow[n - 1] : n >= 0 ? eSlow[n] : 0,
    vwap: n >= 0 ? vwaps[n] : 0,
    vwapDayKey,
    cumPV,
    cumVol,
    rsi: lastRsi,
    avgGain,
    avgLoss,
    prevClose: n >= 0 ? kept[n].close : 0,
    avgVolume: computeRollingAvgVolume(kept, cfg.volumeSmaPeriod),
    atr: atrVal,
    atrRma: atrVal,
    lastBarTs: n >= 0 ? kept[n].time : 0,
    lastSpreadPct: spreadPct,
    lastBid: null,
    lastAsk: null,
    lastSignalTs: 0,
    lastSignalDir: null,
    crossHistory,
  };
}

/**
 * Incrementally advance a symbol's scalper state on a newly closed candle in O(1).
 * Automatically resets session VWAP at 00:00 UTC.
 */
export function stepScalpState(
  state: SymbolScalpState,
  candle: Candle,
  cfg: ScalpConfig = DEFAULT_SCALP_CONFIG,
  spreadPct?: number | null
): SymbolScalpState {
  if (spreadPct !== undefined) {
    state.lastSpreadPct = spreadPct;
  }
  // Ignore stale/duplicate candles already processed
  if (candle.time <= state.lastBarTs && state.candles.length > 0) {
    return state;
  }

  const prevCandle = state.candles.length > 0 ? state.candles[state.candles.length - 1] : null;
  state.candles.push(candle);
  if (state.candles.length > MAX_STATE_CANDLES) {
    state.candles.shift();
  }

  // If we didn't have enough warmup bars yet, re-init cleanly from the buffer
  const minBars = Math.max(cfg.emaSlow, cfg.rsiPeriod + 1, cfg.volumeSmaPeriod + 1);
  if (state.candles.length <= minBars) {
    const fresh = initScalpState(state.symbol, state.interval, state.candles, cfg, state.lastSpreadPct);
    fresh.lastSignalTs = state.lastSignalTs;
    fresh.lastSignalDir = state.lastSignalDir;
    fresh.lastBid = state.lastBid;
    fresh.lastAsk = state.lastAsk;
    return fresh;
  }

  // Incremental EMAs
  state.prevEmaFast = state.emaFast;
  state.prevEmaSlow = state.emaSlow;
  state.emaFast = nextEma(state.emaFast, candle.close, cfg.emaFast);
  state.emaSlow = nextEma(state.emaSlow, candle.close, cfg.emaSlow);

  // Incremental Session VWAP (00:00 UTC reset)
  const day = utcDayKey(candle.time);
  if (day !== state.vwapDayKey) {
    state.vwapDayKey = day;
    state.cumPV = 0;
    state.cumVol = 0;
  }
  if (candle.volume > 0) {
    const typical = (candle.high + candle.low + candle.close) / 3;
    state.cumPV += typical * candle.volume;
    state.cumVol += candle.volume;
  }
  state.vwap = state.cumVol > 0 ? state.cumPV / state.cumVol : candle.close;

  // Incremental Wilder RSI
  const p = Math.max(2, Math.trunc(cfg.rsiPeriod));
  const delta = candle.close - state.prevClose;
  state.avgGain = (state.avgGain * (p - 1) + Math.max(delta, 0)) / p;
  state.avgLoss = (state.avgLoss * (p - 1) + Math.max(-delta, 0)) / p;
  state.rsi =
    state.avgLoss === 0
      ? state.avgGain === 0
        ? 50
        : 100
      : 100 - 100 / (1 + state.avgGain / state.avgLoss);
  state.prevClose = candle.close;

  // Incremental Wilder ATR
  const atrP = Math.max(1, Math.trunc(cfg.atrPeriod));
  const pc = prevCandle ? prevCandle.close : candle.open;
  const tr = Math.max(candle.high - candle.low, Math.abs(candle.high - pc), Math.abs(candle.low - pc));
  state.atrRma = state.atrRma > 0 ? (state.atrRma * (atrP - 1) + tr) / atrP : tr;
  state.atr = state.atrRma;

  // Rolling Average Volume excluding the latest signal candle
  state.avgVolume = computeRollingAvgVolume(state.candles, cfg.volumeSmaPeriod);
  state.lastBarTs = candle.time;

  // Whipsaw history
  const eDiff = state.emaFast - state.emaSlow;
  const vDiff = candle.close - state.vwap;
  state.crossHistory.push({
    emaSign: eDiff > 0 ? 1 : eDiff < 0 ? -1 : 0,
    vwapSign: vDiff > 0 ? 1 : vDiff < 0 ? -1 : 0,
  });
  if (state.crossHistory.length > Math.max(20, cfg.whipsawLookback + 5)) {
    state.crossHistory.shift();
  }

  return state;
}

/** Find the nearest confirmed local swing level in the direction of the target.
 * The latest two candles are excluded so the current breakout candle cannot
 * manufacture its own resistance/support level.
 */
function nearestTargetObstacle(
  candles: Candle[],
  direction: ScalpDir,
  entry: number,
  lookback: number
): number | null {
  const end = candles.length - 2;
  const start = Math.max(2, end - Math.max(6, lookback));
  let nearest: number | null = null;
  for (let i = start; i <= end - 2; i++) {
    const c = candles[i];
    const isPivot = direction === "LONG"
      ? c.high >= candles[i - 1].high && c.high >= candles[i - 2].high && c.high > candles[i + 1].high && c.high > candles[i + 2].high
      : c.low <= candles[i - 1].low && c.low <= candles[i - 2].low && c.low < candles[i + 1].low && c.low < candles[i + 2].low;
    if (!isPivot) continue;
    const level = direction === "LONG" ? c.high : c.low;
    const ahead = direction === "LONG" ? level > entry : level < entry;
    if (!ahead) continue;
    if (nearest === null || (direction === "LONG" ? level < nearest : level > nearest)) nearest = level;
  }
  return nearest;
}

/**
 * Evaluate the current SymbolScalpState for a LONG or SHORT momentum scalp signal.
 */
export function evaluateScalpSignal(
  state: SymbolScalpState,
  cfg: ScalpConfig = DEFAULT_SCALP_CONFIG,
  opts: { spreadPct?: number | null; nowMs?: number; liquidityScore?: number } = {}
): ScalpEvaluation {
  const minBars = Math.max(cfg.emaSlow, cfg.rsiPeriod + 1, cfg.volumeSmaPeriod + 1);
  const spreadPct = opts.spreadPct !== undefined ? opts.spreadPct : state.lastSpreadPct;
  const now = opts.nowMs ?? Date.now();
  const last = state.candles[state.candles.length - 1];

  const empty: ScalpEvaluation = {
    ok: false,
    direction: "NEUTRAL",
    filterStatus: "NO_DATA",
    reason: "Insufficient klines for warmup",
    confidence: 0,
    entry: last?.close ?? 0,
    sl: null,
    tp: null,
    rr: cfg.minRr,
    emaFast: state.emaFast,
    emaSlow: state.emaSlow,
    vwap: state.vwap,
    rsi: round1(state.rsi),
    atr: state.atr,
    atrPct: last?.close ? (state.atr / last.close) * 100 : 0,
    volumeRatio: 0,
    bodyRatio: 0,
    closeLoc: 0,
    whipsawCrosses: 0,
    spreadPct: spreadPct ?? null,
    barTs: state.lastBarTs,
  };

  if (!last || state.candles.length < minBars || !(last.close > 0) || !(state.atr > 0)) {
    return empty;
  }

  const range = Math.max(last.high - last.low, 1e-12);
  const body = Math.abs(last.close - last.open);
  const bodyRatio = body / range;
  const volRatio = state.avgVolume > 0 ? last.volume / state.avgVolume : 0;
  const whipsawCrosses = countWhipsawCrosses(state.crossHistory, cfg.whipsawLookback);
  const atrPct = (state.atr / last.close) * 100;

  const baseEval: ScalpEvaluation = {
    ...empty,
    atrPct,
    volumeRatio: Math.round(volRatio * 100) / 100,
    bodyRatio: Math.round(bodyRatio * 100) / 100,
    whipsawCrosses,
  };

  // 1. Spread filter
  if (spreadPct !== null && Number.isFinite(spreadPct) && spreadPct > cfg.maxSpreadPct) {
    return {
      ...baseEval,
      filterStatus: "SPREAD_TOO_HIGH",
      reason: `Spread ${spreadPct.toFixed(3)}% > max ${cfg.maxSpreadPct}%`,
    };
  }

  // 2. Per-symbol cooldown filter
  if (
    cfg.cooldownMinutes > 0 &&
    state.lastSignalTs > 0 &&
    now - state.lastSignalTs < cfg.cooldownMinutes * 60_000
  ) {
    return {
      ...baseEval,
      filterStatus: "COOLDOWN",
      reason: `Cooldown active (${cfg.cooldownMinutes}m)`,
    };
  }

  // 3. Whipsaw filter across VWAP / EMAs
  if (whipsawCrosses > cfg.maxWhipsawCrosses) {
    return {
      ...baseEval,
      filterStatus: "WHIPSAW",
      reason: `Choppy VWAP/EMA whipsaw (${whipsawCrosses} crosses)`,
    };
  }

  // 4. Directional alignment: EMA(fast vs slow) + VWAP bias
  const emaBull = state.emaFast > state.emaSlow && state.emaFast >= state.prevEmaFast;
  const emaBear = state.emaFast < state.emaSlow && state.emaFast <= state.prevEmaFast;
  const vwapBull = last.close > state.vwap;
  const vwapBear = last.close < state.vwap;

  let dir: ScalpBias = "NEUTRAL";
  if (emaBull && vwapBull) dir = "LONG";
  else if (emaBear && vwapBear) dir = "SHORT";

  if (dir === "NEUTRAL") {
    return {
      ...baseEval,
      filterStatus: "NO_ALIGNMENT",
      reason: "Waiting for EMA 9/21 & VWAP alignment",
    };
  }

  const long = dir === "LONG";
  const closeLoc = long ? (last.close - last.low) / range : (last.high - last.close) / range;
  baseEval.direction = dir;
  baseEval.closeLoc = Math.round(closeLoc * 100) / 100;

  // 5. RSI momentum band filter (avoiding extreme overbought / oversold)
  const rsiOk = long
    ? state.rsi >= cfg.rsiLongMin && state.rsi <= cfg.rsiLongMax && state.rsi <= cfg.rsiOverbought
    : state.rsi >= cfg.rsiShortMin && state.rsi <= cfg.rsiShortMax && state.rsi >= cfg.rsiOversold;
  if (!rsiOk) {
    return {
      ...baseEval,
      filterStatus: "RSI_FILTER",
      reason: long
        ? `RSI ${state.rsi.toFixed(1)} outside LONG band (${cfg.rsiLongMin}-${cfg.rsiLongMax})`
        : `RSI ${state.rsi.toFixed(1)} outside SHORT band (${cfg.rsiShortMin}-${cfg.rsiShortMax})`,
    };
  }

  // 6. Directional candle body filter
  const directionalCandle = long ? last.close > last.open : last.close < last.open;
  if (!directionalCandle || bodyRatio < cfg.minBodyRatio || closeLoc < cfg.minCloseLoc) {
    return {
      ...baseEval,
      filterStatus: "WEAK_CANDLE",
      reason: `Weak ${dir} candle body (${Math.round(bodyRatio * 100)}% body)`,
    };
  }

  // 7. Reject late entries that are already stretched far from VWAP.
  const vwapDistanceAtr = Math.abs(last.close - state.vwap) / state.atr;
  if (vwapDistanceAtr > cfg.maxVwapDistanceAtr) {
    return {
      ...baseEval,
      filterStatus: "ENTRY_TOO_EXTENDED",
      reason: `Entry extended ${vwapDistanceAtr.toFixed(2)} ATR from VWAP (max ${cfg.maxVwapDistanceAtr})`,
    };
  }

  // Require a close beyond the previous candle's extreme. This helps reject
  // momentum-looking candles that fail to take nearby structure.
  const previous = state.candles[state.candles.length - 2];
  const followThrough = long ? last.close > previous.high : last.close < previous.low;
  if (!followThrough) {
    return {
      ...baseEval,
      filterStatus: "NO_FOLLOW_THROUGH",
      reason: `No ${dir} follow-through beyond previous candle`,
    };
  }

  // 8. Volume spike filter
  if (volRatio < cfg.volumeMultMin) {
    return {
      ...baseEval,
      filterStatus: "LOW_VOLUME",
      reason: `Volume ${volRatio.toFixed(2)}x < ${cfg.volumeMultMin}x avg`,
    };
  }

  // 8. Stop-loss & Take-profit computation
  const entry = last.close;
  const lookbackBars = state.candles.slice(-5);
  const swingExtreme = long
    ? Math.min(...lookbackBars.map((c) => c.low), state.vwap)
    : Math.max(...lookbackBars.map((c) => c.high), state.vwap);
  const buffer = cfg.slAtrMult * state.atr;
  let sl = long ? swingExtreme - buffer : swingExtreme + buffer;
  const minRisk = Math.max(cfg.minRiskAtr * state.atr, (entry * cfg.minRiskPct) / 100);
  if ((long ? entry - sl : sl - entry) < minRisk) {
    sl = long ? entry - minRisk : entry + minRisk;
  }
  const risk = long ? entry - sl : sl - entry;
  if (!(risk > 0) || !Number.isFinite(risk) || (risk / entry) * 100 > cfg.maxSlPct) {
    return {
      ...baseEval,
      filterStatus: "RR_OR_SL",
      reason: "Stop distance exceeds max_sl_pct",
    };
  }
  const tp = long ? entry + risk * cfg.minRr : entry - risk * cfg.minRr;
  if (!(tp > 0)) {
    return {
      ...baseEval,
      filterStatus: "RR_OR_SL",
      reason: "Invalid target level",
    };
  }

  // Do not publish a mathematically attractive TP when a nearby confirmed
  // swing high/low is likely to obstruct the target first.
  const obstacle = nearestTargetObstacle(state.candles, dir, entry, cfg.structureLookback);
  const obstacleBuffer = cfg.tpObstacleBufferAtr * state.atr;
  const targetBlocked = obstacle !== null && (long
    ? obstacle <= tp + obstacleBuffer
    : obstacle >= tp - obstacleBuffer);
  if (targetBlocked) {
    return {
      ...baseEval,
      entry: round8(entry),
      sl: round8(sl),
      tp: round8(tp),
      filterStatus: "TP_BLOCKED",
      reason: `TP blocked by nearby ${long ? "resistance" : "support"} at ${round8(obstacle as number)}`,
    };
  }

  // 9. Confidence Score (0..100)
  const emaSepAtr = Math.abs(state.emaFast - state.emaSlow) / state.atr;
  const emaMomentumQ = clamp01(emaSepAtr / 0.8);
  const vwapDistAtr = Math.abs(entry - state.vwap) / state.atr;
  // Prefer entries reasonably close to VWAP. A large distance often means
  // the move is already extended and the remaining TP room is poor.
  const vwapQ =
    vwapDistAtr <= 0.8
      ? clamp01(0.65 + vwapDistAtr * 0.35)
      : clamp01(0.93 - (vwapDistAtr - 0.8) * 0.7);
  const rsiMid = long ? (cfg.rsiLongMin + cfg.rsiLongMax) / 2 : (cfg.rsiShortMin + cfg.rsiShortMax) / 2;
  const rsiHalfSpan = Math.max(1, long ? (cfg.rsiLongMax - cfg.rsiLongMin) / 2 : (cfg.rsiShortMax - cfg.rsiShortMin) / 2);
  const rsiQ = clamp01(1 - Math.abs(state.rsi - rsiMid) / (rsiHalfSpan * 1.5));
  const volQ = clamp01(0.45 + 0.55 * ((volRatio - cfg.volumeMultMin) / 1.2));
  const candleQ = (clamp01((bodyRatio - 0.35) / 0.45) + clamp01((closeLoc - 0.5) / 0.45)) / 2;
  const liqQ = clamp01((opts.liquidityScore ?? 70) / 100);
  const targetRoomAtr = obstacle === null
    ? 1
    : Math.max(0, (long ? obstacle - entry : entry - obstacle) / Math.max(state.atr, 1e-12));
  const targetRoomQ = clamp01(targetRoomAtr / Math.max(1, cfg.minRr * (risk / state.atr)));

  const confidence = round1(
    22 * emaMomentumQ +
      18 * vwapQ +
      18 * rsiQ +
      15 * volQ +
      15 * candleQ +
      5 * liqQ +
      7 * targetRoomQ
  );

  if (confidence < cfg.minScore) {
    return {
      ...baseEval,
      entry: round8(entry),
      sl: round8(sl),
      tp: round8(tp),
      confidence,
      filterStatus: "LOW_SCORE",
      reason: `Confidence ${confidence} < min ${cfg.minScore}`,
    };
  }

  const reason = `EMA ${cfg.emaFast}/${cfg.emaSlow} ${long ? ">" : "<"} · ${long ? "Above" : "Below"} VWAP · RSI ${state.rsi.toFixed(1)} · Vol ${volRatio.toFixed(1)}x`;

  return {
    ...baseEval,
    ok: true,
    filterStatus: "PASS",
    reason,
    confidence,
    entry: round8(entry),
    sl: round8(sl),
    tp: round8(tp),
  };
}
