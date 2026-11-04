# Alt Oracle

Personal signal desk for **altcoin and memecoin USDⓈ-M perpetual futures on Binance**. Only crypto USDT-margined perpetuals are scanned: spot pairs, TradFi perps (stocks, gold, silver, FX), tokenized gold (XAUT, PAXG) and index contracts (BTCDOM) are excluded. BTC, ETH and BNB are used as market context only.

It is a rules engine, not AI. Optional Binance Demo or live Futures keys can place isolated-margin orders from a setup. Not financial advice.

## Run locally

```bash
npm install
npm run dev -- --port 43123
```

Open [http://127.0.0.1:43123](http://127.0.0.1:43123). The scanner itself needs no keys. To place demo or live orders, add Futures API keys (see below).

## How signals are produced (strategy v2.1)

1. **Universe**: top 100 crypto USDT-M perps by 24h volume, with at least $15M of volume.
2. **Multi-timeframe, closed candles only.** Nothing repaints.
   - Short-term horizon: 4h trend plus 1h entry; max hold 3 days.
   - Swing horizon: 1d trend plus 4h entry; max hold 30 days.
3. **Seven weighted factors**, each scored 0–100 separately for long and for short:
   - trend 25
   - momentum 15
   - volume and price action 15
   - open interest and order flow 15
   - funding and positioning 10
   - volatility and entry quality 10
   - liquidity 10

   A small ±3 news overlay is added from RSS headlines.
4. **Hard no-trade filters**, which apply whatever the score:
   - trend not aligned on both timeframes
   - less than 1.5R of room to the next swing level
   - stop too wide
   - exhausted RSI
   - extreme funding
   - stale data
   - price already ran more than 0.6R past entry
   - shorts only on coins in the weakest 35% this week
   - longs not on laggards and not on the week's top 8% (multi-day winners mean-revert)
   - no breakdown shorts (they lost money in every backtest variant)
5. **Tiers**: high priority if the score is 78 or more; watchlist if 68–77. A score is a ranking, not a win probability.
6. **Plan**: entry zone, entry, structural stop, TP1 at 2R (close half and move the stop to entry), and TP2. Sized from your equity and risk %. A suggested max isolated leverage keeps liquidation beyond the stop.

## Desk features

- **Live mark prices** via Binance WebSocket (`!markPrice@arr@1s`), with a 3s polling fallback. Each card's status updates in real time: *Enter now*, *Wait for entry*, *Missed — don't chase*, or *Invalidated*.
- **Alerts**: a browser notification plus a sound for new high-priority signals, for tracked setups entering their zone, and for tracked trades closing.
- **Analyze a pair**: the full four-way evaluation (both horizons and both sides) for any crypto perp, including why each setup is rejected.
- **Journal (forward test)**: high-priority signals are auto-logged. Outcomes are replayed from 15m candles with conservative rules; paper P&L is shown in R and in $.
- **Backtest**: walk-forward replay of the same engine with fees and slippage, reported by minimum score.
- **Learn**: closed journal fills (and the last backtest) retune factor weights, disable losing setup slices, and move the high-priority cutoff. Caps prevent a short streak from rewriting the book.

Settings, the journal, alert history and the last backtest are stored in **browser localStorage**. No PostgreSQL is needed.

## Demo or live Binance trading

Orders are sent from the server with HMAC-signed USD-M Futures requests. The browser never sees the secret.

1. Copy `.env.example` to `.env.local`.
2. **Demo (recommended first):** log in at [demo.binance.com](https://demo.binance.com/en/my/settings/api-management), create an API key, set `BINANCE_FUTURES_MODE=demo`.
3. **Live:** a production Futures key with **trading only** (no withdrawals). Set `BINANCE_FUTURES_MODE=live`. The UI asks for confirmation before every live order.
4. Restart `npm run dev`. The desk shows wallet balance, open positions, and **Market demo** / **Limit demo** on tradeable cards.

Each click:

- forces **isolated** margin
- sets leverage from the stop-distance sizer (capped at 20×)
- sends a market order if price is in the entry zone, otherwise a GTC limit at entry
- attaches a mark-price **stop-market** and **take-profit** (full position at TP1) as `closePosition` orders
- refuses missed or invalidated setups

Flatten closes the position at market and cancels leftover open orders on that symbol. This is not an auto-bot: nothing is sent until you click.

## Data

- Binance USDⓈ-M Futures public REST endpoints (via `www.binance.com`, falling back to `fapi.binance.com`):
  - klines, 24h tickers, premium index and funding
  - open interest history
  - long/short account ratio
  - order book depth
- RSS from CoinTelegraph, Decrypt, CryptoSlate, CoinDesk and Google News.

Klines are cached until the candle closes and derivatives data for 5 minutes, so rescans every 60s are cheap.

## Scripts

```bash
npm run lint
npm run build
```
