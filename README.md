# BaraxBot — EMA 9/15/200 Pullback Strategy

BaraxBot is a Binance USDⓈ-M Futures scanner and Telegram Mini App built with **Node.js + TypeScript + Express**, running **one trading strategy only: EMA Pullback (`EMA 9 / 15 / 200`)** across two timeframes (`15M → 5M`).

## Architecture

- `server.ts` — Application entry point launching the scanner loop, paper close monitor, Binance order reconciliation, Telegram bot polling, and the Express WebApp.
- `src/engine.ts` — Core trading engine:
  - Binance USDⓈ-M Futures REST client (`mainnet` + `testnet`) with HMAC-SHA256 signing, caching, single-flight deduplication, concurrency limits, rate-limit backoff, and retries.
  - Shared technical indicators (`EMA 9`, `EMA 15`, `EMA 200`, `RSI 14`, `ATR 14`, `Volume SMA 20`).
  - **EMA Pullback Strategy**: `15M` trend filter → `5M` pullback into the EMA 9/15 zone → rejection pattern → break of minor swing → entry on a closed `5M` candle beyond the signal candle.
  - Smart Coin Scanner: discovers the **Top 100** most active tradable USDT-M perpetual contracts every 4 hours, ranks and shortlists the **Best 30** coins, and monitors closed `5M` candles.
  - Signal quality & rotation: minimum score **80 / 100**, max **3** active signals, strict same-symbol, same-candle, and same-pullback (`pullback_id`) duplicate guards.
  - Risk management: structure + ATR stop-loss, default minimum **1:2** Risk/Reward (`min_rr: 2.0`), and strict protection against ever widening stop-losses.
- `src/telegram.ts` — Telegram notifications and admin user-approval workflow.
- `src/multiuser.ts` — Multi-user encrypted Binance API key storage and per-user copy-execution.
- `src/webapp.ts` & `public/index.html` — Telegram Mini App UI (Home, Signals, Watchlist, Settings, Diagnostics, and Admin User Management) synced in real time via SSE (`/api/stream`).

## Strategy (`EMA 9 / 15 / 200`)

| Timeframe | Purpose |
|---|---|
| `15M` | Trend filter: price above `EMA 200` and `EMA 9 > EMA 15` for LONG; opposite for SHORT. Neutral means no trade |
| `5M` | Pullback into the EMA 9/15 zone, rejection pattern (EMA rejection, engulfing, inside bar, pin bar, momentum), break of minor swing, closed-candle entry with volume confirmation |

Stop-loss goes beyond the pullback swing, take-profit is at least `1:2`. No crossover signals, no chasing, no pre-close signals, no counter-trend trades, and no duplicate signal per pullback.

## Setup & Deployment

```bash
npm install --include=dev
cp .env.example .env   # Configure TELEGRAM_BOT_TOKEN, TELEGRAM_ADMIN_ID, WEBAPP_URL, etc.
npm run build
npm start
```

Development mode & tests:

```bash
npm run dev    # Runs TypeScript server via tsx
npm run lint   # Runs tsc --noEmit
npm test       # Runs unit & integration test suite
```

## Safety Defaults & Verification Status

- `auto_trade_enabled` defaults to `false`.
- `testnet` defaults to `true`.
- Persistent JSON state (`settings.json`, `signals.json`, `users.json`, `discovery.json`, `watchlist.json`) is stored in `DATA_DIR` (defaults to `./data`). Set `DATA_DIR` to a persistent disk mount in production.
- Authenticated Binance order execution and live Telegram bot delivery require valid runtime credentials (`BINANCE_*` keys and `TELEGRAM_BOT_TOKEN`) and should be validated on Binance Testnet before enabling live trading.
