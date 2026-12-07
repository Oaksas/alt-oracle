"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { EquityMarket, StockTicker } from "@/lib/binance";
import { formatPrice } from "@/lib/engine/status";
import { binanceFuturesUrl } from "@/lib/universe";
import { cn } from "@/lib/utils";
import { ExternalLink, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

const MARKETS: { id: "all" | EquityMarket; label: string }[] = [
  { id: "all", label: "All markets" },
  { id: "US", label: "US" },
  { id: "HK", label: "Hong Kong" },
  { id: "KR", label: "Korea" },
  { id: "TW", label: "Taiwan" },
  { id: "CN", label: "China" },
];

export function StocksPanel({ prices }: { prices: Record<string, number> }) {
  const [stocks, setStocks] = useState<StockTicker[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [market, setMarket] = useState<(typeof MARKETS)[number]["id"]>("all");
  const [query, setQuery] = useState("");

  const load = useCallback((refresh: boolean) => {
    setLoading(true);
    fetch(`/api/stocks${refresh ? "?refresh=1" : ""}`, { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Could not load stocks");
        setStocks(json.stocks as StockTicker[]);
        setError(null);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not load stocks"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  const rows = useMemo(() => {
    const q = query.trim().toUpperCase();
    return (stocks ?? []).filter((s) => (market === "all" || s.market === market) && (!q || s.base.includes(q) || s.symbol.includes(q)));
  }, [stocks, market, query]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="max-w-3xl text-sm text-muted-foreground">
          Binance USDⓈ-M equity perpetuals for the US, Hong Kong, Korea, Taiwan, and China. This is the live stock-futures book. Commodities and FX are
          left out. Extended names also appear on Pullback shorts.
        </p>
        <Button variant="outline" size="sm" onClick={() => void load(true)} disabled={loading}>
          <RefreshCw className={loading ? "animate-spin" : ""} />
          Refresh
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {MARKETS.map((m) => (
          <Button key={m.id} size="sm" variant={market === m.id ? "default" : "outline"} onClick={() => setMarket(m.id)}>
            {m.label}
          </Button>
        ))}
        <Input className="h-8 w-40" placeholder="Symbol" value={query} onChange={(e) => setQuery(e.target.value)} />
        {stocks && <span className="text-xs text-muted-foreground">{rows.length} of {stocks.length}</span>}
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {loading && !stocks && <Skeleton className="h-80" />}
      {stocks && (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Symbol</th>
                <th className="px-3 py-2">Market</th>
                <th className="px-3 py-2">Mark</th>
                <th className="px-3 py-2">24h</th>
                <th className="px-3 py-2">Volume</th>
                <th className="px-3 py-2">Funding</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => {
                const mark = prices[s.symbol] ?? s.markPrice;
                return (
                  <tr key={s.symbol} className="border-t">
                    <td className="px-3 py-1.5 font-medium">
                      <a href={binanceFuturesUrl(s.symbol)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
                        {s.base}
                        <ExternalLink className="size-3 opacity-60" />
                      </a>
                    </td>
                    <td className="px-3 py-1.5">
                      <Badge variant="outline">{s.market}</Badge>
                    </td>
                    <td className="px-3 py-1.5 font-mono tabular-nums">{formatPrice(mark)}</td>
                    <td className={cn("px-3 py-1.5 font-mono tabular-nums", s.priceChangePercent >= 0 ? "text-emerald-300" : "text-red-300")}>
                      {s.priceChangePercent >= 0 ? "+" : ""}
                      {s.priceChangePercent.toFixed(1)}%
                    </td>
                    <td className="px-3 py-1.5 font-mono tabular-nums text-muted-foreground">${(s.quoteVolume / 1e6).toFixed(1)}M</td>
                    <td className="px-3 py-1.5 font-mono tabular-nums text-muted-foreground">
                      {s.fundingRate == null ? "—" : `${s.fundingRate >= 0 ? "+" : ""}${(s.fundingRate * 100).toFixed(3)}%`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && <p className="px-3 py-8 text-sm text-muted-foreground">No stock perpetual matches that filter.</p>}
        </div>
      )}
    </div>
  );
}
