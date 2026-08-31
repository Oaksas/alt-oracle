# Altcoin signal bot

Personal trading desk for **altcoin and memecoin USDT-M perpetual futures on Binance**. Spot pairs are excluded — every setup is a contract you can trade with leverage.

It ranks **long** and **short** setups for:

- **Short-term** (hours to a few days)
- **Swing** (capped at about one month)

Bitcoin and Ether perps are used only as market context. They are not recommended as entries.

This is a rules engine (RSI, EMA 9/21, volume, funding, 7d/30d trend, keyword news). It is **not** financial advice and it does not place orders.

## Run locally

```bash
npm install
npm run dev -- --port 43123
```

Open [http://127.0.0.1:43123](http://127.0.0.1:43123).

The UI refreshes about every 90 seconds. Use **Refresh** to force a new scan.

**Analyze a pair** at the top of the desk: type `PEPE`, `WIF/USDT`, or `1000SHIB` to pull the same forecast (side, reasons, enter/exit/stop, Binance futures chart) for a coin that is not in the auto book.

## What each card shows

- Side: long or short
- Horizon: short-term or up to 1 month
- Contract: Binance USDⓈ-M perpetual (for example `1000PEPEUSDT`)
- Last price, 24h change, futures volume, last funding
- **Enter**, **exit (take profit)**, and **stop** prices from 1h ATR and recent swings
- Setup quality
- Full written reason (tape + funding + news + BTC regime)
- Direct futures chart: `https://www.binance.com/en/futures/SYMBOL`

## Data

- Prices, candles, funding: Binance USDⓈ-M Futures (`/fapi/v1`)
- News: CoinTelegraph, Decrypt, CryptoSlate, CoinDesk, Google News RSS

No API keys required.

## Scripts

```bash
npm run lint
npm run build
```
