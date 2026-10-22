"use client";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocalStorage } from "@/lib/client/storage";
import type { BacktestResponse, BucketStats } from "@/lib/engine/backtest";
import { cn } from "@/lib/utils";
import { FlaskConical } from "lucide-react";
import { useState } from "react";

const NONE: BacktestResponse | null = null;

export function BacktestPanel() {
  const [data, setData] = useLocalStorage<BacktestResponse | null>("alt-oracle:backtest", NONE);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/backtest", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Backtest failed");
      setData(json as BacktestResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Backtest failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void run()} disabled={loading}>
          <FlaskConical />
          {data ? "Re-run backtest" : "Run backtest"}
        </Button>
        <p className="text-xs text-muted-foreground">
          Replays the live engine candle-by-candle on closed bars only (no look-ahead) for the 30 most liquid alt perps. Takes ~10–60s.
        </p>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {loading && <Skeleton className="h-64" />}
      {data && !loading && (
        <div className="flex flex-col gap-6">
          <p className="text-xs text-muted-foreground">
            Strategy v{data.strategyVersion} · run {new Date(data.generatedAt).toLocaleString()} · thresholds: high ≥{data.thresholds.high}, watch ≥
            {data.thresholds.watch}. {data.costsNote} Derivatives factors (open interest, long/short, order book) have no deep history and are scored
            neutral here.
          </p>
          {(["short", "swing"] as const).map((h) => {
            const v = data.horizons[h];
            return (
              <section key={h}>
                <h3 className="font-medium">
                  {h === "short" ? "Short-term (1h entries, max 3 days)" : "Swing (4h entries, max 30 days)"}
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    {new Date(v.from).toLocaleDateString()} → {new Date(v.to).toLocaleDateString()} · {v.signalsEvaluated} qualifying signals
                  </span>
                </h3>
                <div className="mt-2 overflow-x-auto rounded-xl border">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2">Min score</th>
                        <th className="px-3 py-2">Trades</th>
                        <th className="px-3 py-2">Win rate</th>
                        <th className="px-3 py-2">Avg R</th>
                        <th className="px-3 py-2">Total R</th>
                        <th className="px-3 py-2">Profit factor</th>
                        <th className="px-3 py-2">Max DD</th>
                        <th className="px-3 py-2">Longs avg R</th>
                        <th className="px-3 py-2">Shorts avg R</th>
                      </tr>
                    </thead>
                    <tbody>
                      {v.buckets.map((b, i) => (
                        <Row key={b.minScore} b={b} long={v.bySide.long[i]} short={v.bySide.short[i]} highlight={b.minScore <= data.thresholds.high && (v.buckets[i + 1]?.minScore ?? 999) > data.thresholds.high} />
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            );
          })}
        </div>
      )}
      {!data && !loading && (
        <div className="rounded-xl border border-dashed px-4 py-10 text-sm text-muted-foreground">
          No backtest yet. Run one to see how the current rules would have performed — the result is saved in this browser.
        </div>
      )}
    </div>
  );
}

function Row({ b, long, short, highlight }: { b: BucketStats; long: BucketStats; short: BucketStats; highlight: boolean }) {
  const r = (x: number, n: number) => (n ? `${x >= 0 ? "+" : ""}${x.toFixed(2)}` : "—");
  return (
    <tr className={cn("border-t font-mono tabular-nums", highlight && "bg-emerald-500/5")}>
      <td className="px-3 py-1.5">≥{b.minScore}</td>
      <td className="px-3 py-1.5">{b.trades}</td>
      <td className="px-3 py-1.5">{b.trades ? `${(b.winRate * 100).toFixed(0)}%` : "—"}</td>
      <td className={cn("px-3 py-1.5", b.avgR > 0 ? "text-emerald-300" : b.avgR < 0 ? "text-red-300" : "")}>{r(b.avgR, b.trades)}</td>
      <td className="px-3 py-1.5">{r(b.totalR, b.trades)}</td>
      <td className="px-3 py-1.5">{b.profitFactor != null ? b.profitFactor.toFixed(2) : "—"}</td>
      <td className="px-3 py-1.5">{b.trades ? b.maxDrawdownR.toFixed(1) : "—"}</td>
      <td className="px-3 py-1.5">{r(long.avgR, long.trades)} <span className="text-muted-foreground">({long.trades})</span></td>
      <td className="px-3 py-1.5">{r(short.avgR, short.trades)} <span className="text-muted-foreground">({short.trades})</span></td>
    </tr>
  );
}
