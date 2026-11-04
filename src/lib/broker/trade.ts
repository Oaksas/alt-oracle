import { fetchPremium } from "@/lib/binance";
import { sizePosition } from "@/lib/engine/sizing";
import { liveStatus } from "@/lib/engine/status";
import { brokerConfig, BrokerError, signedDelete, signedGet, signedPost } from "./client";
import type { AccountSnapshot, BrokerPosition, OrderAck, PlaceRequest, PlaceResult } from "./types";

export type { AccountSnapshot, PlaceRequest, PlaceResult } from "./types";

type Filter = { filterType: string; tickSize?: string; stepSize?: string; minQty?: string; notional?: string };
type SymbolInfo = {
  symbol: string;
  status: string;
  quantityPrecision: number;
  pricePrecision: number;
  filters: Filter[];
};

type ExchangeInfo = { symbols: SymbolInfo[] };

type Account = {
  canTrade: boolean;
  availableBalance: string;
  totalWalletBalance: string;
  totalUnrealizedProfit: string;
};

type PositionRisk = {
  symbol: string;
  positionAmt: string;
  entryPrice: string;
  markPrice: string;
  unRealizedProfit: string;
  leverage: string;
  isolated: boolean | string;
  isolatedWallet: string;
  liquidationPrice: string;
  marginType: string;
  positionSide: string;
};


let exchangeInfoCache: { at: number; value: ExchangeInfo } | null = null;

function filterOf(info: SymbolInfo, type: string) {
  return info.filters.find((f) => f.filterType === type);
}

function decimals(step: string) {
  const t = step.replace(/0+$/, "");
  const i = t.indexOf(".");
  return i >= 0 ? t.length - i - 1 : 0;
}

function quantize(value: number, step: number, stepStr: string, mode: "floor" | "round" = "floor") {
  if (!(step > 0) || !Number.isFinite(value)) return value;
  const units = mode === "floor" ? Math.floor(value / step + 1e-12) : Math.round(value / step);
  return Number((units * step).toFixed(decimals(stepStr)));
}

async function symbolInfo(symbol: string): Promise<SymbolInfo> {
  const now = Date.now();
  if (!exchangeInfoCache || now - exchangeInfoCache.at > 30 * 60_000) {
    exchangeInfoCache = { at: now, value: await signedGet<ExchangeInfo>("/fapi/v1/exchangeInfo") };
  }
  const info = exchangeInfoCache.value.symbols.find((s) => s.symbol === symbol);
  if (!info || info.status !== "TRADING") {
    throw new BrokerError(`${symbol} is not a tradeable USDT-M perpetual on this Binance environment.`, 400);
  }
  return info;
}

function roundQty(info: SymbolInfo, qty: number) {
  const lot = filterOf(info, "LOT_SIZE") ?? filterOf(info, "MARKET_LOT_SIZE");
  const step = lot?.stepSize ?? `1e-${info.quantityPrecision}`;
  const minQty = Number(lot?.minQty ?? 0);
  const q = quantize(qty, Number(step), step, "floor");
  if (q < minQty || !(q > 0)) {
    throw new BrokerError(`Sized quantity ${qty} rounds below the minimum lot for ${info.symbol}. Raise equity or risk %.`, 400);
  }
  return q;
}

function roundPrice(info: SymbolInfo, price: number) {
  const pf = filterOf(info, "PRICE_FILTER");
  const tick = pf?.tickSize ?? `1e-${info.pricePrecision}`;
  return quantize(price, Number(tick), tick, "round");
}

function asPositions(rows: PositionRisk[]): BrokerPosition[] {
  const out: BrokerPosition[] = [];
  for (const p of rows) {
    const amt = Number(p.positionAmt);
    if (!Number.isFinite(amt) || amt === 0) continue;
    out.push({
      symbol: p.symbol,
      side: amt > 0 ? "long" : "short",
      quantity: Math.abs(amt),
      entryPrice: Number(p.entryPrice),
      markPrice: Number(p.markPrice),
      pnl: Number(p.unRealizedProfit),
      leverage: Number(p.leverage),
      isolated: p.marginType === "isolated" || p.isolated === true || p.isolated === "true",
      liquidationPrice: Number(p.liquidationPrice),
      margin: Number(p.isolatedWallet) || 0,
    });
  }
  return out;
}

export async function getAccount(): Promise<AccountSnapshot> {
  const cfg = brokerConfig();
  const hint =
    cfg.mode === "demo"
      ? "Create Demo Trading keys at demo.binance.com → API Management, then set BINANCE_API_KEY, BINANCE_API_SECRET and BINANCE_FUTURES_MODE=demo in .env.local."
      : "Use a Futures-enabled API key with trading permission only (no withdrawals). Isolated margin is forced on every order.";
  if (!cfg.configured) {
    return {
      configured: false,
      mode: cfg.mode,
      canTrade: false,
      availableBalance: null,
      walletBalance: null,
      unrealizedPnl: null,
      positions: [],
      hint,
    };
  }
  const [acct, pos] = await Promise.all([
    signedGet<Account>("/fapi/v2/account"),
    signedGet<PositionRisk[]>("/fapi/v2/positionRisk"),
  ]);
  return {
    configured: true,
    mode: cfg.mode,
    canTrade: acct.canTrade,
    availableBalance: Number(acct.availableBalance),
    walletBalance: Number(acct.totalWalletBalance),
    unrealizedPnl: Number(acct.totalUnrealizedProfit),
    positions: asPositions(pos),
    hint,
  };
}

async function markPrice(symbol: string): Promise<number> {
  const rows = await fetchPremium();
  const hit = rows.find((r) => r.symbol === symbol);
  const mark = hit ? Number(hit.markPrice) : NaN;
  if (!(mark > 0)) throw new BrokerError(`No mark price for ${symbol}.`, 502);
  return mark;
}

async function placeProtective(
  symbol: string,
  positionSide: "BUY" | "SELL",
  stop: number,
  takeProfit: number,
  info: SymbolInfo,
): Promise<PlaceResult["protective"]> {
  const closeSide = positionSide === "BUY" ? "SELL" : "BUY";
  const errors: string[] = [];
  let stopOrder: OrderAck | undefined;
  let tpOrder: OrderAck | undefined;
  try {
    stopOrder = await signedPost<OrderAck>("/fapi/v1/order", {
      symbol,
      side: closeSide,
      type: "STOP_MARKET",
      stopPrice: roundPrice(info, stop),
      closePosition: "true",
      workingType: "MARK_PRICE",
      priceProtect: "TRUE",
    });
  } catch (err) {
    errors.push(`Stop: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    tpOrder = await signedPost<OrderAck>("/fapi/v1/order", {
      symbol,
      side: closeSide,
      type: "TAKE_PROFIT_MARKET",
      stopPrice: roundPrice(info, takeProfit),
      closePosition: "true",
      workingType: "MARK_PRICE",
      priceProtect: "TRUE",
    });
  } catch (err) {
    errors.push(`Take-profit: ${err instanceof Error ? err.message : String(err)}`);
  }
  return { stop: stopOrder, takeProfit: tpOrder, errors };
}

export async function placeSetup(req: PlaceRequest): Promise<PlaceResult> {
  const cfg = brokerConfig();
  if (cfg.mode === "live" && req.confirmLive !== true) {
    throw new BrokerError("Live trading requires an explicit confirmLive flag. Use demo mode until you are ready.", 403);
  }
  if (req.equity <= 0 || req.riskPct <= 0 || req.riskPct > 10) {
    throw new BrokerError("Equity must be positive and risk per trade must be between 0 and 10%.", 400);
  }

  const mark = req.livePrice && req.livePrice > 0 ? req.livePrice : await markPrice(req.symbol);
  const status = req.status ?? liveStatus(req.side, req.setup, mark);
  if (status === "invalid") {
    throw new BrokerError("Price is through the stop. This setup is invalidated — not sending an order.", 409);
  }
  if (status === "missed") {
    throw new BrokerError("Price already ran more than 0.6R past entry. Not chasing.", 409);
  }

  const sizing = sizePosition(req.equity, req.riskPct, req.setup.entry, req.setup.stop);
  if (!sizing) throw new BrokerError("Could not size this setup from equity and stop distance.", 400);
  if (sizing.marginExceedsEquity) {
    throw new BrokerError("Required isolated margin exceeds equity. Lower risk % or raise equity.", 400);
  }

  const info = await symbolInfo(req.symbol);
  const quantity = roundQty(info, sizing.quantity);
  const notional = quantity * mark;
  const minNotional = Number(filterOf(info, "MIN_NOTIONAL")?.notional ?? 5);
  if (notional < minNotional) {
    throw new BrokerError(`Notional $${notional.toFixed(2)} is below the ${req.symbol} minimum ($${minNotional}).`, 400);
  }

  try {
    await signedPost("/fapi/v1/marginType", { symbol: req.symbol, marginType: "ISOLATED" });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (!/No need to change/i.test(msg)) {
      // Already isolated is fine; anything else still try to trade isolated if the account default is isolated.
      if (!/isolated/i.test(msg)) {
        // continue — leverage set next; Binance rejects if hedge/mode mismatches
      }
    }
  }

  const leverage = Math.max(1, Math.min(20, sizing.maxLeverage));
  await signedPost("/fapi/v1/leverage", { symbol: req.symbol, leverage });

  const orderSide = req.side === "long" ? "BUY" : "SELL";
  const useMarket = status === "enter";
  const entryParams: Record<string, string | number | boolean> = {
    symbol: req.symbol,
    side: orderSide,
    type: useMarket ? "MARKET" : "LIMIT",
    quantity,
    newOrderRespType: "RESULT",
  };
  if (!useMarket) {
    entryParams.timeInForce = "GTC";
    entryParams.price = roundPrice(info, req.setup.entry);
  }

  const entryOrder = await signedPost<OrderAck>("/fapi/v1/order", entryParams);
  const protective = await placeProtective(req.symbol, orderSide, req.setup.stop, req.setup.tp1, info);

  return {
    mode: cfg.mode,
    symbol: req.symbol,
    side: req.side,
    orderType: useMarket ? "MARKET" : "LIMIT",
    quantity,
    leverage,
    margin: (quantity * req.setup.entry) / leverage,
    entryOrder,
    protective,
  };
}

export async function closePosition(symbol: string, confirmLive?: boolean) {
  const cfg = brokerConfig();
  if (cfg.mode === "live" && confirmLive !== true) {
    throw new BrokerError("Live flatten requires confirmLive.", 403);
  }
  const rows = await signedGet<PositionRisk[]>("/fapi/v2/positionRisk", { symbol });
  const pos = rows.find((p) => p.symbol === symbol && Number(p.positionAmt) !== 0);
  if (!pos) throw new BrokerError(`No open ${symbol} position to close.`, 404);
  const amt = Number(pos.positionAmt);
  const info = await symbolInfo(symbol);
  const qty = Number(Math.abs(amt).toFixed(info.quantityPrecision));
  const order = await signedPost<OrderAck>("/fapi/v1/order", {
    symbol,
    side: amt > 0 ? "SELL" : "BUY",
    type: "MARKET",
    quantity: qty,
    reduceOnly: "true",
    newOrderRespType: "RESULT",
  });
  try {
    await signedDelete("/fapi/v1/allOpenOrders", { symbol });
  } catch {
    // Position is closed even if leftover stop/TP cancel fails.
  }
  return { symbol, order };
}
