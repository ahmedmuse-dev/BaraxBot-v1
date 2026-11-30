# BaraxBot (clean rewrite)

A from-scratch, 3-file Binance USDⓈ-M Futures scalping bot.

- `app.py` — the whole engine: settings, the Binance Futures REST client
  (HMAC-SHA256 signed, mainnet + testnet), the scanner (dynamic USDT-perp
  universe → four-category filter → 100 most-active candidates → top-30
  watchlist → one clean scalping setup),
  the Top-2 signal rotation, and auto-trade order placement/monitoring.
- `telegram.py` — **notifications only**. `/start` registers a user and
  hands them the webapp button; admin approves/blocks new users with
  inline buttons; every signal open/close is pushed as a plain-text
  message. No settings or stats commands live here on purpose.
- `webapp.py` — the **primary UI** (user + admin), served as a Telegram
  Mini App: live signals, stats, watchlist for everyone; a working
  settings editor (dirty-tracking Save button), user approval, and
  auto-trade controls for the admin.

## Strategy (one clean setup, built for scalping)

15m EMA(21/55) trend filter (with an ATR% volatility band so dead or
insanely wild symbols are skipped) → on the 5m chart, price pulls back to
the EMA(20), RSI cools into the pullback zone, and a rejection candle on
above-average volume confirms re-entry in the trend direction. Stop-loss
is ATR-based (1.2× 5m ATR beyond the rejection wick), take-profit is set
by your configured minimum R:R. Every candidate is scored 0-100 and only
the top `max_active_signals` (default 2 — a strict rotation, matching the
original "Top 2 active signals" idea) are open at once.

## Coin categories

The scanner supports four selectable groups in the admin Settings page:

- Major Coins (BTC, ETH, BNB, SOL, XRP)
- Altcoins (the remaining eligible USDT perpetual assets)
- Meme Coins (a curated symbol classification)
- AI Coins (a curated symbol classification)

Known DeFi, Gaming/Metaverse and RWA symbols are excluded. Category
classification is symbol-based and curated, not an authoritative live
sector taxonomy; newly listed or ambiguous assets may need their symbol
added to the appropriate set in `app.py`. Each category can be enabled
or disabled independently. The scanner ranks eligible symbols by a
movement score (24h absolute change and 24h range), selects the top 100
pool, then monitors the top 30 by default.

## Setup

```
pip install -r requirements.txt --break-system-packages
cp .env.example .env   # fill in your bot token, admin id, webapp url, keys
python3 app.py
```

`DATA_DIR` holds `settings.json`, `signals.json`, `users.json` — plain
JSON, no database needed.

## Important — validate live before trusting real funds

This package was syntax-checked locally. Actual Binance REST calls,
order placement, Telegram delivery, and live market behavior have not
been verified in this environment. Start with `testnet=true` and
`auto_trade_enabled=false`, confirm the scanner and notifications, then
test auto-trading on Binance Testnet before considering live funds.
