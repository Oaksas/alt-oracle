import type { LiveStatus, Setup, Side } from "@/lib/engine/types";

export type BrokerPosition = {
  symbol: string;
  side: Side;
  quantity: number;
  entryPrice: number;
  markPrice: number;
  pnl: number;
  leverage: number;
  isolated: boolean;
  liquidationPrice: number;
  margin: number;
};

export type AccountSnapshot = {
  configured: boolean;
  mode: "demo" | "live";
  canTrade: boolean;
  availableBalance: number | null;
  walletBalance: number | null;
  unrealizedPnl: number | null;
  positions: BrokerPosition[];
  hint: string;
};

export type PlaceRequest = {
  symbol: string;
  side: Side;
  setup: Setup;
  status?: LiveStatus;
  livePrice?: number;
  equity: number;
  riskPct: number;
  confirmLive?: boolean;
};

export type OrderAck = {
  orderId: number;
  symbol: string;
  status: string;
  clientOrderId: string;
  origQty: string;
  price: string;
  type: string;
  side: string;
};

export type PlaceResult = {
  mode: "demo" | "live";
  symbol: string;
  side: Side;
  orderType: "MARKET" | "LIMIT";
  quantity: number;
  leverage: number;
  margin: number;
  entryOrder: OrderAck;
  protective: { stop?: OrderAck; takeProfit?: OrderAck; errors: string[] };
};
