"use client";

import { PairLookup } from "@/components/pair-lookup";
import { PositionCard } from "@/components/position-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Horizon, PositionSignal, SignalResponse } from "@/lib/types";
import { AlertTriangle, RefreshCw, TrendingDown, TrendingUp } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

type HorizonFilter = "all" | Horizon;

function filterHorizon(rows: PositionSignal[], filter: HorizonFilter) {
  const list = filter === "all" ? rows : rows.filter((r) => r.horizon === filter);
  return [...list].sort((a, b) => {
    if (b.confidence !== a.confidence) return b.confidence - a.confidence;
    return Math.abs(b.score) - Math.abs(a.score);
  });
}

export function SignalDesk() {
  const [data, setData] = useState<SignalResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [horizon, setHorizon] = useState<HorizonFilter>("all");

  const load = useCallback(async (refresh = false) => {
    try {
      const res = await fetch(`/api/signals${refresh ? "?refresh=1" : ""}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not load signals");
      setData(json as SignalResponse);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load signals");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/signals", { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json();
        if (cancelled) return;
        if (!res.ok) throw new Error(json.error || "Could not load signals");
        setData(json as SignalResponse);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Could not load signals");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    const id = window.setInterval(() => {
      void fetch("/api/signals", { cache: "no-store" })
        .then(async (res) => {
          const json = await res.json();
          if (!res.ok) return;
          setData(json as SignalResponse);
        })
        .catch(() => undefined);
    }, 90_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  const longs = useMemo(
    () => filterHorizon(data?.longs ?? [], horizon),
    [data, horizon],
  );
  const shorts = useMemo(
    () => filterHorizon(data?.shorts ?? [], horizon),
    [data, horizon],
  );

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <p className="text-xs font-medium uppercase tracking-[0.2em] text-emerald-400">
            Personal desk · Binance USDT-M perps · alts & memes
          </p>
          <h1 className="font-heading mt-1 text-3xl tracking-tight sm:text-4xl">
            Altcoin signal bot
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            Only coins listed as Binance USDⓈ-M perpetual futures — no spot pairs.
            Live mark, funding, scraped headlines, and a rules-based long/short
            book for short-term and up to one month. Bitcoin and Ether perps are
            context only.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data && (
            <p className="text-xs text-muted-foreground">
              Updated {new Date(data.generatedAt).toLocaleTimeString()} ·{" "}
              {data.market.coinsScanned} coins · {data.market.newsCount} headlines
            </p>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setLoading(true);
              void load(true);
            }}
            disabled={loading}
          >
            <RefreshCw className={loading ? "animate-spin" : ""} />
            Refresh
          </Button>
        </div>
      </header>

      <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-100/90">
        Algorithmic desk, not a broker and not financial advice. Every link opens
        the Binance USDT-M perpetual chart so you can trade with leverage. These
        are ranked setups from RSI, EMAs, volume, funding, 7d/30d trend, and
        keyword news. Isolated margin and modest leverage — memecoins liquidate
        high leverage in a single wick.
      </div>

      <PairLookup />

      <div className="grid gap-3 sm:grid-cols-3">
        <MarketStat
          label="Bitcoin 24h"
          value={pct(data?.market.btcChange24h)}
          loading={loading && !data}
        />
        <MarketStat
          label="Ether 24h"
          value={pct(data?.market.ethChange24h)}
          loading={loading && !data}
        />
        <MarketStat
          label="Active setups"
          value={data ? String((data.longs.length + data.shorts.length)) : "—"}
          loading={loading && !data}
        />
      </div>

      <Tabs value={horizon} onValueChange={(v) => setHorizon(v as HorizonFilter)}>
        <TabsList>
          <TabsTrigger value="all">All horizons</TabsTrigger>
          <TabsTrigger value="short">Short-term</TabsTrigger>
          <TabsTrigger value="swing">Up to 1 month</TabsTrigger>
        </TabsList>
        <TabsContent value={horizon} className="mt-4">
          {error && (
            <Card className="border-destructive/40">
              <CardContent className="flex items-start gap-3 py-4">
                <AlertTriangle className="mt-0.5 size-4 text-destructive" />
                <div>
                  <p className="font-medium">Signals are down</p>
                  <p className="text-sm text-muted-foreground">{error}</p>
                  <Button className="mt-3" size="sm" onClick={() => void load(true)}>
                    Try again
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {loading && !data && <LoadingGrid />}

          {data && (
            <div className="grid gap-8 lg:grid-cols-2">
              <section>
                <SectionTitle
                  icon={<TrendingUp className="size-5 text-emerald-400" />}
                  title="Coins you should enter long"
                  count={longs.length}
                  tone="long"
                />
                {longs.length === 0 ? (
                  <EmptyState text="No long setups cleared the filter on this horizon. Wait for oversold RSI or a bullish EMA reclaim." />
                ) : (
                  <div className="flex flex-col gap-4">
                    {longs.map((signal) => (
                      <PositionCard key={signal.id} signal={signal} />
                    ))}
                  </div>
                )}
              </section>
              <section>
                <SectionTitle
                  icon={<TrendingDown className="size-5 text-red-400" />}
                  title="Coins you should enter short"
                  count={shorts.length}
                  tone="short"
                />
                {shorts.length === 0 ? (
                  <EmptyState text="No short setups cleared the filter on this horizon. Wait for overbought RSI or a failed break of the 24h high." />
                ) : (
                  <div className="flex flex-col gap-4">
                    {shorts.map((signal) => (
                      <PositionCard key={signal.id} signal={signal} />
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </TabsContent>
      </Tabs>

      {data && data.news.length > 0 && (
        <section className="mt-2">
          <h2 className="font-heading text-lg">Latest scraped headlines</h2>
          <p className="mb-3 text-sm text-muted-foreground">
            Used as a sentiment overlay on matching tickers. Click through for the full story.
          </p>
          <ul className="divide-y divide-border/60 rounded-xl border border-border/70 bg-card/60">
            {data.news.slice(0, 12).map((item) => (
              <li key={item.url + item.title} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <a
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sm hover:underline"
                >
                  {item.title}
                </a>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-muted-foreground">{item.source}</span>
                  {item.matchedTickers.slice(0, 3).map((t) => (
                    <Badge key={t} variant="outline">
                      {t}
                    </Badge>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data?.warnings.map((w) => (
        <p key={w} className="text-xs text-muted-foreground">
          {w}
        </p>
      ))}
    </div>
  );
}

function SectionTitle({
  icon,
  title,
  count,
  tone,
}: {
  icon: ReactNode;
  title: string;
  count: number;
  tone: "long" | "short";
}) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        {icon}
        <h2 className="font-heading text-xl tracking-tight">{title}</h2>
      </div>
      <Badge variant={tone === "long" ? "default" : "destructive"}>{count}</Badge>
    </div>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <div className="rounded-xl border border-dashed border-border/80 px-4 py-10 text-sm text-muted-foreground">
      {text}
    </div>
  );
}

function MarketStat({
  label,
  value,
  loading,
}: {
  label: string;
  value: string;
  loading: boolean;
}) {
  return (
    <Card className="shadow-none">
      <CardContent className="py-1">
        <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
        {loading ? <Skeleton className="mt-2 h-7 w-24" /> : <p className="mt-1 text-2xl font-semibold">{value}</p>}
      </CardContent>
    </Card>
  );
}

function LoadingGrid() {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {Array.from({ length: 4 }).map((_, i) => (
        <Skeleton key={i} className="h-64 w-full rounded-xl" />
      ))}
    </div>
  );
}

function pct(n: number | null | undefined) {
  if (n == null) return "—";
  return `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
}
