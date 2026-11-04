"use client";

import { SignalCard } from "@/components/signal-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { Settings } from "@/lib/client/journal";
import type { BrokerApi } from "@/lib/client/use-broker";
import type { PairResponse, Signal } from "@/lib/engine/types";
import { Search } from "lucide-react";
import { useState } from "react";

export function PairLookup({
  prices,
  settings,
  trackedIds,
  onTrack,
  broker,
}: {
  prices: Record<string, number>;
  settings: Settings;
  trackedIds: Set<string>;
  onTrack: (s: Signal) => void;
  broker?: BrokerApi;
}) {
  const [query, setQuery] = useState("");
  const [data, setData] = useState<PairResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function analyze(q: string) {
    if (!q.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/analyze?q=${encodeURIComponent(q)}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Analysis failed");
      setData(json as PairResponse);
    } catch (err) {
      setData(null);
      setError(err instanceof Error ? err.message : "Analysis failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void analyze(query);
        }}
      >
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Any crypto USDT-M perpetual: SOL, PEPE, WIFUSDT, 1000BONK…"
          className="max-w-md"
          aria-label="Pair to analyze"
        />
        <Button type="submit" disabled={loading || !query.trim()}>
          <Search />
          Analyze
        </Button>
      </form>
      <p className="text-xs text-muted-foreground">
        Runs the same engine as the scanner on both horizons and both sides, including the setups it rejects and why.
      </p>

      {loading && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-72" />
          <Skeleton className="h-72" />
        </div>
      )}
      {error && <p className="rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive">{error}</p>}
      {data && !loading && (
        <div className="flex flex-col gap-3">
          <p className="text-sm">
            <b>{data.symbol}</b> · analysed {new Date(data.generatedAt).toLocaleTimeString()}
            {data.note && <span className="text-muted-foreground"> · {data.note}</span>}
          </p>
          {data.evaluations.length === 0 ? (
            <p className="text-sm text-muted-foreground">No evaluation possible for this pair yet.</p>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {data.evaluations.map((s) => (
                <SignalCard
                  key={s.id}
                  signal={s}
                  livePrice={prices[s.symbol]}
                  settings={settings}
                  tracked={trackedIds.has(s.id)}
                  onTrack={onTrack}
                  broker={broker}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
