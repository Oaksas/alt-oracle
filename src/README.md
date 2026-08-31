# Altcoin signal bot

Personal trading desk for **altcoins and memecoins**. It pulls live Binance USDT prices, scrapes crypto headlines, and ranks **long** and **short** setups for:

- **Short-term** (hours to a few days)
- **Swing** (capped at about one month)

Bitcoin and Ether are used only as market context. They are not recommended as entries.

This is a rules engine (RSI, EMA 9/21, volume expansion, 7d/30d trend, keyword news sentiment). It is **not** financial advice and it does not place orders.

## Run locally

```bash
npm install
npm run dev -- --port 43123
```

Open [http://127.0.0.1:43123](http://127.0.0.1:43123).

The UI refreshes about every 90 seconds. Use **Refresh** to force a new scan.

## What each card shows

- Side: long or short
- Horizon: short-term or up to 1 month
- Last price, 24h change, USDT volume
- Setup quality (0–100 from the internal score)
- Full written reason (tape + news + BTC regime)
- Matching headlines
- Direct Binance chart link: `https://www.binance.com/en/trade/BASE_USDT`

## Data

- Prices and candles: [Binance public market data](https://data-api.binance.vision)
- News: CoinTelegraph, Decrypt, CryptoSlate, CoinDesk, Google News RSS

No API keys required. If Binance is blocked in your region, the app tries `data-api.binance.vision` first.

## Scripts

```bash
npm run lint
npm run build
```
