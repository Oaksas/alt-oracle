"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { JournalEntry, Settings } from "@/lib/client/journal";
import { sizePosition } from "@/lib/engine/sizing";
import { formatPrice, liveStatus } from "@/lib/engine/status";
import { bestGain, type StretchIdea, type StretchResponse, type StretchTag } from "@/lib/engine/stretch-types";
import { cn } from "@/lib/utils";
import { BookmarkCheck, BookmarkPlus, ExternalLink, RefreshCw } from "lucide-react";
import { useState } from "react";

const TAGS: Record<StretchTag, string> = {
  "at-high": "At the high",
  "near-high": "Near the high",
  "up-50": "+50%",
  "up-200": "+200%",
  "up-400": "+400%",
};

const FILTERS: { id: "all" | "high" | "up-50" | "up-200" | "up-400" | "crypto" | "stock"; label: string }[] = [
  { id: "all", label: "All stretched" },
  { id: "high", label: "At or near high" },
  { id: "up-50", label: "+50% or more" },
  { id: "up-200", label: "+200% or more" },
  { id: "up-400", label: "+400% or more" },
  { id: "crypto", label: "Crypto" },
  { id: "stock", label: "Stocks" },
];

const STATUS: Record<string, string> = {
  enter: "Enter the short",
  wait: "Wait for the bounce",
  missed: "Missed — don't chase",
  invalid: "Invalidated",
};

export function StretchPanel({
  prices,
  settings,
  trackedIds,
  onTrack,
}: {
  prices: Record<string, number>;
  settings: Settings;
  trackedIds: Set<string>;
  onTrack: (entry: JournalEntry) => void;
}) {
  const [data, setData] = useState<StretchResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("all");

  function load(refresh: boolean) {
    setLoading(true);
    setError(null);
    fetch(`/api/stretch${refresh ? "?refresh=1" : ""}`, { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Stretch scan failed");
        setData(json as StretchResponse);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Stretch scan failed"))
      .finally(() => setLoading(false));
  }

  const ideas = (data?.ideas ?? []).filter((idea) => {
    if (filter === "crypto" || filter === "stock") return idea.kind === filter;
    if (filter === "high") return idea.tags.includes("at-high") || idea.tags.includes("near-high");
    if (filter === "up-50") return idea.tags.includes("up-50");
    if (filter === "up-200") return idea.tags.includes("up-200");
    if (filter === "up-400") return idea.tags.includes("up-400");
    return true;
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="max-w-3xl text-sm text-muted-foreground">
          Crypto and stock futures that are within 8% of their daily high, or up at least 50%, 200%, or 400% over 7, 30, or 90 days. The short zone is the
          top 8% under that high, with the stop above the high and a max hold of 3 days. Names that have already fallen out of the zone are marked
          missed. This list ignores the main scanner’s “weakest coins only” short rule.
        </p>
        <Button onClick={() => load(Boolean(data))} disabled={loading}>
          <RefreshCw className={loading ? "animate-spin" : ""} />
          {data ? "Rescan" : "Scan stretched names"}
        </Button>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {loading && <Skeleton className="h-64" />}
      {data && !loading && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {FILTERS.map((f) => (
              <Button key={f.id} size="sm" variant={filter === f.id ? "default" : "outline"} onClick={() => setFilter(f.id)}>
                {f.label}
              </Button>
            ))}
            <span className="text-xs text-muted-foreground">
              {ideas.length} shown · scanned {data.scanned.crypto} crypto and {data.scanned.stocks} stocks · {new Date(data.generatedAt).toLocaleTimeString()}
            </span>
          </div>
          {data.warnings.map((w) => (
            <p key={w} className="text-xs text-amber-300/80">
              {w}
            </p>
          ))}
          <div className="grid gap-4 lg:grid-cols-2">
            {ideas.map((idea) => (
              <StretchCard key={idea.id} idea={idea} price={prices[idea.symbol]} settings={settings} tracked={trackedIds.has(idea.id)} onTrack={onTrack} />
            ))}
          </div>
          {!ideas.length && <p className="rounded-xl border border-dashed px-4 py-10 text-sm text-muted-foreground">Nothing in this filter right now.</p>}
        </>
      )}
      {!data && !loading && (
        <div className="rounded-xl border border-dashed px-4 py-10 text-sm text-muted-foreground">
          No scan yet. The first pass reads daily history for the liquid crypto perps and equity perps, then builds a short plan only for the extended
          names. It usually takes under a minute and stays cached for about 8 minutes.
        </div>
      )}
    </div>
  );
}

function StretchCard({
  idea,
  price,
  settings,
  tracked,
  onTrack,
}: {
  idea: StretchIdea;
  price: number | undefined;
  settings: Settings;
  tracked: boolean;
  onTrack: (entry: JournalEntry) => void;
}) {
  const mark = price ?? idea.markPrice;
  const setup = idea.setup;
  const status = setup ? liveStatus("short", setup, mark) : idea.status;
  const size = setup ? sizePosition(settings.equity, settings.riskPct, setup.entry, setup.stop) : null;
  const highLabel = idea.sinceListing ? "High since listing" : "High of the last 16 months";

  return (
    <article className="flex flex-col gap-3 rounded-xl border bg-card/60 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <a href={idea.binanceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-lg font-semibold hover:underline">
            {idea.symbol}
            <ExternalLink className="size-3.5 opacity-60" />
          </a>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <Badge className="bg-red-500/20 text-red-300">SHORT</Badge>
            <Badge variant="outline">{idea.kind === "stock" ? idea.market ?? "Stock" : idea.category}</Badge>
            {idea.tags.map((tag) => (
              <Badge key={tag} variant="outline">
                {TAGS[tag]}
              </Badge>
            ))}
          </div>
        </div>
        <div className="text-right font-mono text-sm tabular-nums">
          <p>{formatPrice(mark)}</p>
          <p className={cn("text-xs", idea.change24h >= 0 ? "text-emerald-300" : "text-red-300")}>
            24h {idea.change24h >= 0 ? "+" : ""}
            {idea.change24h.toFixed(1)}%
          </p>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-muted-foreground sm:grid-cols-4">
        <Stat label="7d" value={pct(idea.gain7d)} />
        <Stat label="30d" value={pct(idea.gain30d)} />
        <Stat label="90d" value={pct(idea.gain90d)} />
        <Stat label={highLabel} value={idea.belowHighPct <= 0 ? "At / through high" : `${idea.belowHighPct.toFixed(1)}% below`} />
      </dl>
      {setup ? (
        <>
          <p className="text-sm">
            <span className="font-medium">{STATUS[status]}</span>
            <span className="text-muted-foreground"> · {setup.trigger}</span>
          </p>
          <p className="font-mono text-xs tabular-nums text-muted-foreground">
            Entry {formatPrice(setup.entryLow)}–{formatPrice(setup.entryHigh)} · stop {formatPrice(setup.stop)} · TP1 {formatPrice(setup.tp1)} · TP2{" "}
            {formatPrice(setup.tp2)}
            {size ? ` · qty ${size.quantity.toPrecision(3)} · risk $${size.riskAmount.toFixed(0)}` : ""}
          </p>
          <Button
            size="sm"
            variant={tracked ? "secondary" : "outline"}
            disabled={tracked}
            onClick={() =>
              onTrack({
                id: idea.id,
                symbol: idea.symbol,
                side: "short",
                horizon: "short",
                score: bestGain(idea),
                tier: "watch",
                setup,
                statusAtSignal: status,
                signalTime: idea.signalTime + 1,
                trackedAt: Date.now(),
                auto: false,
                binanceUrl: idea.binanceUrl,
                result: null,
                checkedAt: null,
              })
            }
          >
            {tracked ? <BookmarkCheck /> : <BookmarkPlus />}
            {tracked ? "Tracked" : "Track short"}
          </Button>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Extended, but the 1-hour stop would be too wide or the history is too short for a plan.</p>
      )}
    </article>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className="font-mono text-foreground tabular-nums">{value}</dd>
    </div>
  );
}

function pct(value: number | null) {
  if (value == null) return "—";
  return `${value >= 0 ? "+" : ""}${value.toFixed(0)}%`;
}
