"use client";

import { PositionCard } from "@/components/position-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { PairAnalysis } from "@/lib/types";
import { Search } from "lucide-react";
import { useState, type FormEvent } from "react";

const EXAMPLES = ["PEPE", "WIF", "DOGE", "SOL", "1000SHIB"];

export function PairLookup() {
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PairAnalysis | null>(null);

  async function run(next: string) {
    const q = next.trim();
    if (!q) {
      setError("Enter a pair such as PEPE or WIF/USDT.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/analyze?q=${encodeURIComponent(q)}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not analyze that pair");
      setResult(json as PairAnalysis);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : "Could not analyze that pair");
    } finally {
      setLoading(false);
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void run(query);
  }

  return (
    <section className="rounded-xl border border-border/70 bg-card/70 p-4 sm:p-5">
      <h2 className="font-heading text-lg tracking-tight">Analyze a pair</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Type any Binance USDT-M perpetual. You get the same tape, news, side,
        enter/exit/stop, and chart link as the recommendation book.
      </p>
      <form
        onSubmit={onSubmit}
        className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center"
      >
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="PEPE, DOGEUSDT, WIF/USDT…"
          aria-label="Futures pair"
          className="h-9 flex-1"
        />
        <Button type="submit" disabled={loading} className="h-9">
          <Search />
          {loading ? "Scanning…" : "Analyze"}
        </Button>
      </form>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {EXAMPLES.map((ex) => (
          <Button
            key={ex}
            type="button"
            variant="outline"
            size="xs"
            onClick={() => {
              setQuery(ex);
              void run(ex);
            }}
            disabled={loading}
          >
            {ex}
          </Button>
        ))}
      </div>

      {error && (
        <p className="mt-3 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}

      {loading && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-72 w-full rounded-xl" />
          <Skeleton className="h-72 w-full rounded-xl" />
        </div>
      )}

      {result && !loading && (
        <div className="mt-4 flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            Result for <span className="text-foreground">{result.query}</span> →{" "}
            <span className="font-medium text-foreground">{result.resolvedSymbol}</span>
            {result.note ? ` · ${result.note}` : ""}
          </p>
          <div className="grid gap-4 lg:grid-cols-2">
            {result.setups.map((signal) => (
              <PositionCard key={signal.id} signal={signal} />
            ))}
          </div>
        </div>
      )}

      {!result && !loading && !error && (
        <Card className="mt-4 border-dashed shadow-none">
          <CardContent className="py-4 text-sm text-muted-foreground">
            Empty until you search. Spot-only coins will not resolve — the desk
            only reads USDⓈ-M perps.
          </CardContent>
        </Card>
      )}
    </section>
  );
}
