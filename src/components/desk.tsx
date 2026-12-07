"use client";

import { BacktestPanel } from "@/components/backtest-panel";
import { LearnPanel } from "@/components/learn-panel";
import { JournalPanel } from "@/components/journal-panel";
import { PairLookup } from "@/components/pair-lookup";
import { SignalCard } from "@/components/signal-card";
import { StocksPanel } from "@/components/stocks-panel";
import { StretchPanel } from "@/components/stretch-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { alert, isFinal, toEntry, useJournal, useSeen, useSettings, type JournalEntry } from "@/lib/client/journal";
import { useLivePrices, useNow } from "@/lib/client/use-live-prices";
import type { TradeResult } from "@/lib/engine/simulate";
import { liveStatus } from "@/lib/engine/status";
import type { Horizon, LiveStatus, Regime, ScanResponse, Signal } from "@/lib/engine/types";
import { cn } from "@/lib/utils";
import { AlertTriangle, Bell, BellOff, RefreshCw, TrendingDown, TrendingUp } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

type HorizonFilter = "all" | Horizon;
type CategoryFilter = "all" | "memecoin" | "altcoin";

const SCAN_EVERY_MS = 60_000;
const noopSubscribe = () => () => {};
const RESOLVE_EVERY_MS = 120_000;

export function Desk() {
  const [data, setData] = useState<ScanResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [horizon, setHorizon] = useState<HorizonFilter>("all");
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [highOnly, setHighOnly] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [, setPermTick] = useState(0);
  const permission = useSyncExternalStore(
    noopSubscribe,
    () => (typeof Notification === "undefined" ? "unsupported" : Notification.permission),
    () => "unsupported" as const,
  );
  const { prices, feed, updatedAt } = useLivePrices();
  const [settings, setSettings] = useSettings();
  const [journal, setJournal] = useJournal();
  const [, setSeen] = useSeen();
  const now = useNow(1000);

  const settingsRef = useRef(settings);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const handleScan = useCallback(
    (scan: ScanResponse) => {
      setData(scan);
      setError(null);
      const high = scan.signals.filter((s) => s.tier === "high" && s.setup);
      setSeen((prev) => {
        const seen = new Set(prev);
        const fresh = high.filter((s) => !seen.has(s.id));
        if (fresh.length && prev.length) {
          const s = fresh[0];
          alert(
            `${fresh.length} new high-priority signal${fresh.length > 1 ? "s" : ""}`,
            `${s.side.toUpperCase()} ${s.symbol} (${s.horizon}) score ${s.score.toFixed(0)}${fresh.length > 1 ? ` +${fresh.length - 1} more` : ""}`,
            settingsRef.current,
          );
        }
        if (settingsRef.current.autoTrack && fresh.length) {
          setJournal((j) => {
            const have = new Set(j.map((e) => e.id));
            const add = fresh.filter((s) => !have.has(s.id)).map((s) => toEntry(s, true)).filter((e): e is JournalEntry => e != null);
            return add.length ? [...j, ...add] : j;
          });
        }
        return fresh.length ? [...prev, ...fresh.map((s) => s.id)].slice(-2000) : prev;
      });
    },
    [setJournal, setSeen],
  );

  const load = useCallback(
    (refresh: boolean) =>
      fetch(`/api/signals${refresh ? "?refresh=1" : ""}`, { cache: "no-store" })
        .then(async (res) => {
          const json = await res.json();
          if (!res.ok) throw new Error(json.error || "Could not load signals");
          handleScan(json as ScanResponse);
        })
        .catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not load signals"))
        .finally(() => setLoading(false)),
    [handleScan],
  );

  useEffect(() => {
    void load(false);
    const id = window.setInterval(() => void load(true), SCAN_EVERY_MS);
    return () => window.clearInterval(id);
  }, [load]);

  const journalRef = useRef(journal);
  useEffect(() => {
    journalRef.current = journal;
  }, [journal]);

  const resolve = useCallback(async () => {
    const open = journalRef.current.filter((e) => !isFinal(e));
    if (!open.length) return;
    setResolving(true);
    try {
      const res = await fetch("/api/outcomes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: open.map(({ id, symbol, side, setup, statusAtSignal, signalTime }) => ({ id, symbol, side, setup, statusAtSignal, signalTime })) }),
      });
      if (!res.ok) return;
      const json = (await res.json()) as { time: number; results: Record<string, TradeResult | { error: string }> };
      const next = journalRef.current.map((e) => {
        const r = json.results[e.id];
        if (!r || "error" in r) return e;
        if (e.result?.state !== "closed" && r.state === "closed") {
          alert(`${e.symbol} ${e.side} closed`, `${r.exitReason} · ${r.r >= 0 ? "+" : ""}${r.r.toFixed(2)}R`, settingsRef.current);
        }
        return { ...e, result: r, checkedAt: json.time };
      });
      setJournal(() => next);
      const payload = next
        .filter((e) => e.setup)
        .map((e) => ({
          id: e.id,
          symbol: e.symbol,
          side: e.side,
          horizon: e.horizon,
          score: e.score,
          tier: e.tier,
          setup: e.setup,
          factorValues: e.factorValues ?? null,
          statusAtSignal: e.statusAtSignal,
          signalTime: e.signalTime,
          result: e.result
            ? { state: e.result.state, r: e.result.r, tp1Hit: e.result.tp1Hit, exitReason: e.result.exitReason }
            : null,
          checkedAt: json.time,
        }));
      const closed = payload.some((e) => e.result?.state === "closed");
      void fetch("/api/journal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entries: payload, learn: closed }),
      }).catch(() => undefined);
    } finally {
      setResolving(false);
    }
  }, [setJournal]);

  useEffect(() => {
    const first = window.setTimeout(() => void resolve(), 3000);
    const id = window.setInterval(() => void resolve(), RESOLVE_EVERY_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
    };
  }, [resolve]);

  const lastStatus = useRef(new Map<string, LiveStatus>());
  useEffect(() => {
    for (const e of journal) {
      if (isFinal(e) || e.result?.state === "open") continue;
      const p = prices[e.symbol];
      if (p == null) continue;
      const st = liveStatus(e.side, e.setup, p);
      const prev = lastStatus.current.get(e.id);
      if (prev && prev !== "enter" && st === "enter") {
        alert(`${e.symbol} is in the entry zone`, `${e.side.toUpperCase()} ${e.horizon} · entry ${e.setup.entry}`, settingsRef.current);
      }
      lastStatus.current.set(e.id, st);
    }
  }, [prices, journal]);

  const trackedIds = useMemo(() => new Set(journal.map((e) => e.id)), [journal]);
  const track = useCallback(
    (s: Signal) => {
      const entry = toEntry(s, false);
      if (entry) setJournal((j) => (j.some((x) => x.id === entry.id) ? j : [...j, entry]));
    },
    [setJournal],
  );

  const visible = useMemo(() => {
    const rows = (data?.signals ?? []).filter(
      (s) => (horizon === "all" || s.horizon === horizon) && (category === "all" || s.category === category) && (!highOnly || s.tier === "high"),
    );
    return { long: rows.filter((s) => s.side === "long"), short: rows.filter((s) => s.side === "short") };
  }, [data, horizon, category, highOnly]);

  const priceAge = updatedAt ? Math.max(0, Math.round((now - updatedAt) / 1000)) : null;

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-5 px-4 py-6 sm:px-6">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <p className="text-xs font-medium uppercase tracking-[0.2em] text-emerald-400">Binance USDⓈ-M crypto perpetuals · alts & memes</p>
          <h1 className="font-heading mt-1 text-3xl tracking-tight sm:text-4xl">Alt Oracle</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            Multi-timeframe 7-factor scanner on closed candles. Scores rank setups, they are not win probabilities — check the Backtest and
            Journal tabs for measured performance.
          </p>
        </div>
        <div className="flex flex-col items-start gap-2 lg:items-end">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <FeedBadge feed={feed} age={priceAge} />
            {data && <span>Scan {new Date(data.generatedAt).toLocaleTimeString()} · {data.universe.scanned} pairs ≥ ${(data.universe.minQuoteVolume / 1e6).toFixed(0)}M vol</span>}
          </div>
          <div className="flex flex-wrap gap-2">
            {permission !== "unsupported" && permission !== "granted" && (
              <Button variant="outline" size="sm" onClick={() => void Notification.requestPermission().then(() => setPermTick((t) => t + 1))}>
                <Bell />
                Enable alerts
              </Button>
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
              Rescan
            </Button>
          </div>
        </div>
      </header>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <RegimeCard label="Short-term regime (BTC 4h/1h)" regime={data?.regime.short} />
        <RegimeCard label="Swing regime (BTC 1d/4h)" regime={data?.regime.swing} />
        <div className="rounded-xl border bg-card/60 px-3 py-2">
          <p className="text-xs text-muted-foreground">BTC mark · 24h</p>
          <p className="text-lg font-semibold tabular-nums">
            {prices.BTCUSDT ? prices.BTCUSDT.toLocaleString("en-US", { maximumFractionDigits: 0 }) : data?.btc.price?.toLocaleString("en-US", { maximumFractionDigits: 0 }) ?? "—"}
            <span className={cn("ml-2 text-sm", (data?.btc.change24h ?? 0) >= 0 ? "text-emerald-300" : "text-red-300")}>
              {data?.btc.change24h != null ? `${data.btc.change24h >= 0 ? "+" : ""}${data.btc.change24h.toFixed(2)}%` : ""}
            </span>
          </p>
        </div>
        <div className="rounded-xl border bg-card/60 px-3 py-2">
          <p className="text-xs text-muted-foreground">Next candle close (signals update)</p>
          <p className="text-lg font-semibold tabular-nums">
            1h {data ? countdown(data.nextCloses["1h"], now) : "—"} · 4h {data ? countdown(data.nextCloses["4h"], now) : "—"}
          </p>
        </div>
      </div>

      <SettingsBar settings={settings} setSettings={setSettings} />

      <Tabs defaultValue="signals">
        <TabsList className="flex-wrap">
          <TabsTrigger value="signals">Signals {data ? `(${data.signals.length})` : ""}</TabsTrigger>
          <TabsTrigger value="analyze">Analyze a pair</TabsTrigger>
          <TabsTrigger value="journal">Journal {journal.length ? `(${journal.length})` : ""}</TabsTrigger>
          <TabsTrigger value="backtest">Backtest</TabsTrigger>
          <TabsTrigger value="learn">Learn</TabsTrigger>
          <TabsTrigger value="stocks">Stocks</TabsTrigger>
          <TabsTrigger value="pullbacks">Pullback shorts</TabsTrigger>
        </TabsList>

        <TabsContent value="signals" className="mt-4 flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <Segmented value={horizon} onChange={setHorizon} options={[["all", "All horizons"], ["short", "Short-term"], ["swing", "Up to 1 month"]]} />
            <Segmented value={category} onChange={setCategory} options={[["all", "All coins"], ["memecoin", "Memecoins"], ["altcoin", "Altcoins"]]} />
            <Button size="sm" variant={highOnly ? "default" : "outline"} onClick={() => setHighOnly((v) => !v)}>
              High priority only
            </Button>
          </div>

          {error && (
            <div className="flex items-start gap-3 rounded-xl border border-destructive/40 px-4 py-3">
              <AlertTriangle className="mt-0.5 size-4 text-destructive" />
              <div>
                <p className="font-medium">Scanner unavailable</p>
                <p className="text-sm text-muted-foreground">{error}</p>
                <Button className="mt-2" size="sm" onClick={() => void load(true)}>
                  Try again
                </Button>
              </div>
            </div>
          )}

          {loading && !data && (
            <div className="grid gap-4 lg:grid-cols-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-80 rounded-xl" />
              ))}
            </div>
          )}

          {data && (
            <div className="grid gap-6 lg:grid-cols-2">
              <Column title="Enter long" icon={<TrendingUp className="size-5 text-emerald-400" />} rows={visible.long} empty="No long setup passes every filter right now. That is a valid answer — no trade beats a forced trade." prices={prices} settings={settings} trackedIds={trackedIds} onTrack={track} />
              <Column title="Enter short" icon={<TrendingDown className="size-5 text-red-400" />} rows={visible.short} empty="No short setup passes every filter right now. Shorts need a downtrend, a bounce into resistance and a coin that is among the weakest this week." prices={prices} settings={settings} trackedIds={trackedIds} onTrack={track} />
            </div>
          )}

          {data && data.news.length > 0 && (
            <details className="rounded-xl border bg-card/40 px-4 py-3">
              <summary className="cursor-pointer text-sm font-medium">Latest headlines ({data.news.length}) — small ±3 point overlay on matching coins</summary>
              <ul className="mt-2 divide-y divide-border/60">
                {data.news.map((n) => (
                  <li key={n.url + n.title} className="flex flex-col gap-1 py-2 text-sm sm:flex-row sm:justify-between">
                    <a href={n.url} target="_blank" rel="noreferrer" className="hover:underline">
                      {n.title}
                    </a>
                    <span className="flex shrink-0 gap-1 text-xs text-muted-foreground">
                      {n.source}
                      {n.matchedTickers.slice(0, 3).map((t) => (
                        <Badge key={t} variant="outline">
                          {t}
                        </Badge>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {data?.warnings.map((w) => (
            <p key={w} className="text-xs text-amber-300/80">
              {w}
            </p>
          ))}
        </TabsContent>

        <TabsContent value="analyze" className="mt-4">
          <PairLookup prices={prices} settings={settings} trackedIds={trackedIds} onTrack={track} />
        </TabsContent>
        <TabsContent value="journal" className="mt-4">
          <JournalPanel journal={journal} setJournal={setJournal} prices={prices} settings={settings} resolving={resolving} onResolve={() => void resolve()} />
        </TabsContent>
        <TabsContent value="backtest" className="mt-4">
          <BacktestPanel />
        </TabsContent>
        <TabsContent value="learn" className="mt-4">
          <LearnPanel journal={journal} />
        </TabsContent>
        <TabsContent value="stocks" className="mt-4">
          <StocksPanel prices={prices} />
        </TabsContent>
        <TabsContent value="pullbacks" className="mt-4">
          <StretchPanel
            prices={prices}
            settings={settings}
            trackedIds={trackedIds}
            onTrack={(entry) => setJournal((j) => (j.some((x) => x.id === entry.id) ? j : [...j, entry]))}
          />
        </TabsContent>
      </Tabs>

      <p className="text-xs leading-relaxed text-muted-foreground">
        Not financial advice. The desk shows plans and a paper journal. It does not connect to a Binance account or send orders.
      </p>
    </div>
  );
}

function Column({
  title,
  icon,
  rows,
  empty,
  prices,
  settings,
  trackedIds,
  onTrack,
}: {
  title: string;
  icon: React.ReactNode;
  rows: Signal[];
  empty: string;
  prices: Record<string, number>;
  settings: ReturnType<typeof useSettings>[0];
  trackedIds: Set<string>;
  onTrack: (s: Signal) => void;
}) {
  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          {icon}
          <h2 className="font-heading text-xl tracking-tight">{title}</h2>
        </div>
        <Badge variant="outline">{rows.length}</Badge>
      </div>
      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed px-4 py-10 text-sm text-muted-foreground">{empty}</div>
      ) : (
        rows.map((s) => <SignalCard key={s.id} signal={s} livePrice={prices[s.symbol]} settings={settings} tracked={trackedIds.has(s.id)} onTrack={onTrack} />)
      )}
    </section>
  );
}

function SettingsBar({ settings, setSettings }: { settings: ReturnType<typeof useSettings>[0]; setSettings: ReturnType<typeof useSettings>[1] }) {
  const num = (v: string, min: number, max: number, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border bg-card/40 px-3 py-2 text-sm">
      <label className="flex items-center gap-2">
        <span className="text-muted-foreground">Equity $</span>
        <Input type="number" className="h-8 w-28" value={settings.equity} min={1} onChange={(e) => setSettings((s) => ({ ...s, equity: num(e.target.value, 1, 1e9, s.equity) }))} />
      </label>
      <label className="flex items-center gap-2">
        <span className="text-muted-foreground">Risk per trade %</span>
        <Input type="number" className="h-8 w-20" step={0.25} value={settings.riskPct} min={0.1} max={10} onChange={(e) => setSettings((s) => ({ ...s, riskPct: num(e.target.value, 0.1, 10, s.riskPct) }))} />
      </label>
      <Toggle label="Auto-track high priority" on={settings.autoTrack} onChange={(v) => setSettings((s) => ({ ...s, autoTrack: v }))} />
      <Toggle label="Sound" on={settings.sound} onChange={(v) => setSettings((s) => ({ ...s, sound: v }))} />
      <Toggle label={settings.notify ? "Notifications" : "Notifications off"} on={settings.notify} onChange={(v) => setSettings((s) => ({ ...s, notify: v }))} icon={settings.notify ? <Bell className="size-3.5" /> : <BellOff className="size-3.5" />} />
      <span className="text-xs text-muted-foreground">Saved in this browser only.</span>
    </div>
  );
}

function Toggle({ label, on, onChange, icon }: { label: string; on: boolean; onChange: (v: boolean) => void; icon?: React.ReactNode }) {
  return (
    <button type="button" onClick={() => onChange(!on)} className={cn("flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs", on ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200" : "text-muted-foreground")}>
      {icon}
      {label}: {on ? "on" : "off"}
    </button>
  );
}

function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="inline-flex rounded-lg bg-muted p-[3px]">
      {options.map(([v, label]) => (
        <button key={v} type="button" onClick={() => onChange(v)} className={cn("rounded-md px-2.5 py-1 text-xs", value === v ? "bg-background text-foreground shadow-sm" : "text-muted-foreground")}>
          {label}
        </button>
      ))}
    </div>
  );
}

function RegimeCard({ label, regime }: { label: string; regime: Regime | undefined }) {
  const tone = regime?.label === "risk-on" ? "text-emerald-300" : regime?.label === "risk-off" ? "text-red-300" : "text-foreground";
  return (
    <div className="rounded-xl border bg-card/60 px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn("text-lg font-semibold", tone)}>
        {regime?.label ?? "—"}
        {regime?.breadth != null && <span className="ml-2 text-xs font-normal text-muted-foreground">{(regime.breadth * 100).toFixed(0)}% of alts above EMA50</span>}
      </p>
    </div>
  );
}

function FeedBadge({ feed, age }: { feed: string; age: number | null }) {
  const live = feed === "websocket" || feed === "polling";
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5", live ? "border-emerald-500/40 text-emerald-300" : "border-amber-500/40 text-amber-300")}>
      <span className={cn("size-1.5 rounded-full", live ? "animate-pulse bg-emerald-400" : "bg-amber-400")} />
      {feed === "websocket" ? "Live prices (WebSocket)" : feed === "polling" ? "Live prices (polling 3s)" : feed === "offline" ? "Prices offline" : "Connecting…"}
      {age != null && live ? ` · ${age}s` : ""}
    </span>
  );
}

function countdown(target: number, now: number) {
  let s = Math.max(0, Math.round((target - now) / 1000));
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  s -= m * 60;
  return h ? `${h}h ${m}m` : `${m}m ${String(s).padStart(2, "0")}s`;
}
