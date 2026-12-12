// ---------------------------------------------------------------------------
// Liquidity-zone model (estimated liquidation map) + "sleeping coin" filter.
//
// Pure functions only (no network, no engine import) so they are easy to test.
//
// Binance does not publish a liquidation heatmap, so the map is ESTIMATED the same
// way heatmap providers (e.g. Coinglass "Model 1") do it:
//   1. Every candle that increased Open Interest opened new positions at ~its typical price.
//   2. Taker-buy share of the candle splits that new OI into longs / shorts.
//   3. Each position is spread over leverage tiers (10x/25x/50x/100x) -> its liquidation price.
//   4. A position whose liquidation price was already traded through by a LATER candle is
//      gone (liquidated). What is left are the clusters still resting above/below price.
//   5. Positions liquidated in the last few candles are the "sweep": liquidity that was
//      just taken, which is the setup for a bounce / reversal.
// If Open Interest history is unavailable the candle quote volume is used as a proxy.
// ---------------------------------------------------------------------------

export interface LiqCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quoteVolume?: number;
  takerBuyQuote?: number;
}

export interface OiPoint {
  ts: number; // Binance period timestamp (ms)
  usd: number; // sumOpenInterestValue
}

export interface LiqCluster {
  price: number;
  usd: number;
  strength: number; // 0..1 relative to the biggest cluster of the map
  distPct: number; // distance from the current price in %
}

export interface LiqSweep {
  side: "LONGS" | "SHORTS"; // which liquidations were just taken
  level: number;
  usd: number;
  strength: number; // 0..1
  barsAgo: number;
  reclaimed: boolean; // price is back on the other side of the swept level
}

export interface LiqMap {
  source: "oi" | "volume";
  price: number;
  above: LiqCluster | null; // nearest significant short-liquidation cluster above price
  below: LiqCluster | null; // nearest significant long-liquidation cluster below price
  sweep: LiqSweep | null;
  maxUsd: number;
}

export type LiqZone = "NEAR_UP" | "NEAR_DOWN" | "SWEPT_LONGS" | "SWEPT_SHORTS" | "NONE";

export interface LiqParams {
  maxDistPct: number; // price must be within this % of a cluster
  minStrength: number; // 0..1, cluster must be at least this fraction of the biggest cluster
  sweepBars: number; // look-back (candles) for a just-taken cluster
}

export interface LiqZoneInfo {
  zone: LiqZone;
  favors: "LONG" | "SHORT" | null;
  level: number | null;
  distPct: number | null;
  strength: number; // 0..1
  quality: number; // 0..1, used for ranking / scoring
  aligned: boolean;
}

const TIERS = [
  { lev: 10, w: 0.25 },
  { lev: 25, w: 0.35 },
  { lev: 50, w: 0.25 },
  { lev: 100, w: 0.15 },
];
const MMR = 0.005; // maintenance margin rate
const RANGE_PCT = 12; // map covers price +/- 12 %
const BIN_PCT = 0.08; // bin width in % of price
const SMOOTH = 2; // +/- bins summed into one cluster (~0.4 % wide)

const clamp01 = (n: number): number => Math.max(0, Math.min(1, n));

function qv(c: LiqCandle): number {
  return c.quoteVolume !== undefined && c.quoteVolume > 0 ? c.quoteVolume : c.volume * c.close;
}

// ---------------------------------------------------------------------------
// Activity ("sleeping coin") filter
// ---------------------------------------------------------------------------
export interface ActivityStats {
  volRatio: number; // last-hour volume / typical hourly volume of the previous day
  move1hPct: number; // high-low range of the last hour in % of price
}

/** `c15` = CLOSED 15M candles, oldest first. */
export function activityStats(c15: LiqCandle[]): ActivityStats {
  const n = c15.length;
  if (n < 24) return { volRatio: 0, move1hPct: 0 };
  const recent = c15.slice(-4);
  const recentVol = recent.reduce((a, c) => a + qv(c), 0) / recent.length;
  const baseSlice = c15.slice(Math.max(0, n - 100), n - 4);
  const baseVol = baseSlice.reduce((a, c) => a + qv(c), 0) / Math.max(1, baseSlice.length);
  const hi = Math.max(...recent.map((c) => c.high));
  const lo = Math.min(...recent.map((c) => c.low));
  const px = c15[n - 1].close;
  return {
    volRatio: baseVol > 0 ? recentVol / baseVol : 0,
    move1hPct: px > 0 ? ((hi - lo) / px) * 100 : 0,
  };
}

/** A coin is "sleeping" when its recent volume AND its recent range are both below the minimums. 0 disables a check. */
export function isSleeping(a: ActivityStats, minVolRatio: number, minMove1hPct: number): boolean {
  if (minVolRatio > 0 && a.volRatio < minVolRatio) return true;
  if (minMove1hPct > 0 && a.move1hPct < minMove1hPct) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Liquidity map
// ---------------------------------------------------------------------------
function smooth(bins: number[]): number[] {
  const out = new Array<number>(bins.length).fill(0);
  for (let i = 0; i < bins.length; i++) {
    let s = 0;
    for (let k = Math.max(0, i - SMOOTH); k <= Math.min(bins.length - 1, i + SMOOTH); k++) s += bins[k];
    out[i] = s;
  }
  return out;
}

/** `candles` = CLOSED 15M candles (>= 48), oldest first; `oi` = 15M open-interest history (may be empty). */
export function computeLiquidityMap(candles: LiqCandle[], oi: OiPoint[], p: LiqParams): LiqMap | null {
  const n = candles.length;
  if (n < 48) return null;
  const price = candles[n - 1].close;
  if (!(price > 0)) return null;
  const iv = candles[1].time - candles[0].time;
  if (!(iv > 0)) return null;

  // 1. new open interest per candle
  const oiByBucket = new Map<number, number>();
  const sorted = [...oi].sort((a, b) => a.ts - b.ts);
  for (let k = 1; k < sorted.length; k++) {
    const d = sorted[k].usd - sorted[k - 1].usd;
    if (d > 0) {
      const b = Math.floor((sorted[k].ts - 1) / iv);
      oiByBucket.set(b, (oiByBucket.get(b) ?? 0) + d);
    }
  }
  const useOi = oiByBucket.size > 0;
  const fresh = candles.map((c) => (useOi ? oiByBucket.get(Math.floor(c.time / iv)) ?? 0 : qv(c) * 0.1));

  // suffix extremes are not enough (first hit matters), so scan forward per position
  const lo = price * (1 - RANGE_PCT / 100);
  const hi = price * (1 + RANGE_PCT / 100);
  const w = price * (BIN_PCT / 100);
  const nBins = Math.ceil((hi - lo) / w);
  const aliveLong = new Array<number>(nBins).fill(0);
  const aliveShort = new Array<number>(nBins).fill(0);
  const sweptLong = new Array<number>(nBins).fill(0);
  const sweptShort = new Array<number>(nBins).fill(0);
  const sweptLongLast = { bar: -1 };
  const sweptShortLast = { bar: -1 };
  const sweepFrom = n - Math.max(1, p.sweepBars);

  for (let i = 0; i < n - 1; i++) {
    const usd = fresh[i];
    if (!(usd > 0)) continue;
    const c = candles[i];
    const typical = (c.high + c.low + c.close) / 3;
    const q = qv(c);
    const buyShare = c.takerBuyQuote !== undefined && q > 0 ? clamp01(c.takerBuyQuote / q) : 0.5;
    const longShare = Math.min(0.85, Math.max(0.15, buyShare));
    for (const t of TIERS) {
      for (const side of ["LONG", "SHORT"] as const) {
        const share = side === "LONG" ? longShare : 1 - longShare;
        const amt = usd * share * t.w;
        const liq = side === "LONG" ? typical * (1 - 1 / t.lev + MMR) : typical * (1 + 1 / t.lev - MMR);
        if (liq < lo || liq >= hi) continue;
        let hit = -1;
        for (let j = i + 1; j < n; j++) {
          if (side === "LONG" ? candles[j].low <= liq : candles[j].high >= liq) {
            hit = j;
            break;
          }
        }
        const bin = Math.min(nBins - 1, Math.max(0, Math.floor((liq - lo) / w)));
        if (hit < 0) {
          (side === "LONG" ? aliveLong : aliveShort)[bin] += amt;
        } else if (hit >= sweepFrom) {
          (side === "LONG" ? sweptLong : sweptShort)[bin] += amt;
          const ref = side === "LONG" ? sweptLongLast : sweptShortLast;
          ref.bar = Math.max(ref.bar, hit);
        }
      }
    }
  }

  const sLong = smooth(aliveLong);
  const sShort = smooth(aliveShort);
  const maxAlive = Math.max(1e-12, ...sLong, ...sShort);
  const binPrice = (b: number): number => lo + (b + 0.5) * w;

  // nearest significant local maximum on each side of the price
  const pickNearest = (sm: number[], above: boolean): LiqCluster | null => {
    const priceBin = Math.floor((price - lo) / w);
    const from = above ? priceBin + 1 : priceBin - 1;
    const step = above ? 1 : -1;
    for (let b = from; b >= 0 && b < nBins; b += step) {
      const v = sm[b];
      if (v < p.minStrength * maxAlive) continue;
      const left = b > 0 ? sm[b - 1] : 0;
      const right = b < nBins - 1 ? sm[b + 1] : 0;
      if (v < left || v < right) continue; // not a local peak yet, keep walking
      const px = binPrice(b);
      return { price: px, usd: v, strength: clamp01(v / maxAlive), distPct: (Math.abs(px - price) / price) * 100 };
    }
    return null;
  };
  // price longs are liquidated at sits BELOW price, shorts ABOVE
  const below = pickNearest(sLong, false);
  const above = pickNearest(sShort, true);

  // just-taken liquidity that price has already moved back from
  let sweep: LiqSweep | null = null;
  const peak = (sm: number[]): { b: number; v: number } => {
    let bb = 0;
    let vv = 0;
    for (let b = 0; b < sm.length; b++) if (sm[b] > vv) { vv = sm[b]; bb = b; }
    return { b: bb, v: vv };
  };
  const candidates: LiqSweep[] = [];
  for (const side of ["LONGS", "SHORTS"] as const) {
    const sm = smooth(side === "LONGS" ? sweptLong : sweptShort);
    const pk = peak(sm);
    if (!(pk.v > 0)) continue;
    const strength = clamp01(pk.v / Math.max(maxAlive, pk.v));
    if (strength < p.minStrength) continue;
    const level = binPrice(pk.b);
    const reclaimed = side === "LONGS" ? price > level : price < level;
    const last = side === "LONGS" ? sweptLongLast.bar : sweptShortLast.bar;
    candidates.push({ side, level, usd: pk.v, strength, barsAgo: Math.max(0, n - 1 - last), reclaimed });
  }
  candidates.sort((a, b) => b.strength - a.strength);
  sweep = candidates.find((c) => c.reclaimed) ?? null;

  return { source: useOi ? "oi" : "volume", price, above, below, sweep, maxUsd: maxAlive };
}

/**
 * Where is the coin relative to liquidity?
 *   NEAR_UP       price is close to a short-liquidation cluster above   -> magnet up, favors LONG
 *   NEAR_DOWN     price is close to a long-liquidation cluster below    -> magnet down, favors SHORT
 *   SWEPT_LONGS   longs were just liquidated below and price came back  -> bounce, favors LONG
 *   SWEPT_SHORTS  shorts were just liquidated above and price came back -> rejection, favors SHORT
 * With `requireAligned` only a zone that favors `dir` counts.
 */
export function classifyZone(map: LiqMap, dir: "LONG" | "SHORT", p: LiqParams, requireAligned: boolean): LiqZoneInfo {
  const none: LiqZoneInfo = { zone: "NONE", favors: null, level: null, distPct: null, strength: 0, quality: 0, aligned: false };
  const cands: LiqZoneInfo[] = [];
  const s = map.sweep;
  if (s && s.reclaimed) {
    const favors = s.side === "LONGS" ? "LONG" : "SHORT";
    const fresh = clamp01(1 - s.barsAgo / (Math.max(1, p.sweepBars) * 1.5));
    cands.push({
      zone: s.side === "LONGS" ? "SWEPT_LONGS" : "SWEPT_SHORTS",
      favors,
      level: s.level,
      distPct: (Math.abs(map.price - s.level) / map.price) * 100,
      strength: s.strength,
      quality: clamp01(0.55 + 0.25 * s.strength + 0.2 * fresh),
      aligned: favors === dir,
    });
  }
  const near = (c: LiqCluster | null, zone: "NEAR_UP" | "NEAR_DOWN") => {
    if (!c || c.distPct > p.maxDistPct) return;
    const favors = zone === "NEAR_UP" ? "LONG" : "SHORT";
    cands.push({
      zone,
      favors,
      level: c.price,
      distPct: c.distPct,
      strength: c.strength,
      quality: clamp01(c.strength * (1 - 0.5 * (c.distPct / Math.max(p.maxDistPct, 0.01)))),
      aligned: favors === dir,
    });
  };
  near(map.above, "NEAR_UP");
  near(map.below, "NEAR_DOWN");

  const pool = requireAligned ? cands.filter((c) => c.aligned) : cands;
  if (!pool.length) return none;
  pool.sort((a, b) => Number(b.aligned) - Number(a.aligned) || b.quality - a.quality);
  return pool[0];
}
