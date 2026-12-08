# BaraxBot — Unified EMA Pullback Strategy

BaraxBot is a Binance USDⓈ-M Futures scanner and Telegram Mini App built with **Node.js + TypeScript + Express**, running **one trading strategy only: EMA 9/15/200 Pullback** across the strategy timeframes described below.

## Architecture

- `server.ts` — Application entry point launching the scanner loop, paper close monitor, Binance order reconciliation, Telegram bot polling, and the Express WebApp.
- `src/strategy_engine.ts` — The single unified strategy engine:
  - Binance USDⓈ-M Futures REST client (`mainnet` + `testnet`) with HMAC-SHA256 signing, caching, single-flight deduplication, concurrency limits, rate-limit backoff, and retries.
  - Single **EMA 9/15/200 Pullback Strategy**: `15M` trend direction → `5M` pullback, rejection / continuation confirmation on a closed candle.
  - Smart Market Radar: discovers and ranks the **Top 50** tradable USDT-M perpetual contracts every **4 hours**, then maintains a **50-coin priority watchlist**.
  - The full selected 50-coin pool is evaluated; the priority list is not used to silently exclude coins from signal evaluation.
  - Live market data is **WebSocket-first** (`!ticker@arr`, `!markPrice@arr@1s`, and per-symbol `5M`/`15M` klines). REST is reserved for initial snapshots, cache seeding / gap recovery, and controlled fallback.
  - Discovery scoring prioritizes liquidity (30%), price movement (25%), spread (15%), volatility range (15%), funding (10%), and trade activity (5%).
  - Signal quality & rotation: minimum score **80 / 100**, max **3** active signals, strict same-symbol, same-candle, and same-pullback (`pullback_id`) duplicate guards.
  - Risk management: structure + ATR stop-loss, default minimum **1:2** Risk/Reward (`min_rr: 2.0`), and strict protection against ever widening stop-losses.
- `src/telegram.ts` — Telegram notifications and admin user-approval workflow.
- `src/multiuser.ts` — Multi-user encrypted Binance API key storage and per-user copy-execution.
- `src/webapp.ts` & `public/index.html` — Telegram Mini App UI (Home, Signals, Watchlist, Settings, Diagnostics, and Admin User Management) synced in real time via SSE (`/api/stream`).

## Unified Strategy (`EMA 9 / 15 / 200`)

| Timeframe | Purpose |
|---|---|
| `15M` | Trend direction and directional bias using EMA 9/15/200 |
| `5M` | Pullback into the EMA 9/15 zone, rejection / continuation pattern, and entry confirmation on a closed candle |

## Smart Market Radar Defaults

| Setting | Default |
|---|---:|
| Discovery refresh | 4 hours |
| Discovery pool | 50 tradable contracts |
| Priority watchlist | 50 coins |
| Watchlist re-evaluation | 15 minutes |
| Signal evaluation | Closed 5M candle |
| Minimum signal score | 80 / 100 |
| Maximum active signals | 3 |
| Minimum Risk/Reward | 1:2 |

A settings migration updates existing installations to these selected Radar defaults while preserving unrelated settings. Binance `429` and `418` responses trigger host-wide request pauses; the client does not retry rate-limited requests during the block period.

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
