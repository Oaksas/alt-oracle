import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import type { PositionSignal } from "@/lib/types";
import { ArrowUpRight, CandlestickChart, ExternalLink, Newspaper } from "lucide-react";

function formatPrice(price: number) {
  if (price >= 1000) return price.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (price >= 1) return price.toLocaleString(undefined, { maximumFractionDigits: 4 });
  if (price >= 0.01) return price.toFixed(6);
  return price.toPrecision(4);
}

function formatUsd(n: number) {
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  return `$${(n / 1_000).toFixed(0)}K`;
}

export function PositionCard({ signal }: { signal: PositionSignal }) {
  const isLong = signal.side === "long";
  const horizonLabel =
    signal.horizon === "short" ? "Short-term (hours–days)" : "Up to 1 month";
  const tech = signal.technicals;
  const levels = signal.levels;

  return (
    <Card className="border-border/70 bg-card/80 shadow-none">
      <CardHeader className="gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-heading text-lg tracking-tight">{signal.pair}</h3>
              <Badge variant={isLong ? "default" : "destructive"}>
                {isLong ? "LONG" : "SHORT"}
              </Badge>
              <Badge variant="secondary">{horizonLabel}</Badge>
              <Badge variant="outline">USDT-M perp</Badge>
              <Badge variant="outline" className="capitalize">
                {signal.category}
              </Badge>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              USDT-M perp · last {formatPrice(signal.lastPrice)} · 24h{" "}
              <span className={signal.change24h >= 0 ? "text-emerald-400" : "text-red-400"}>
                {signal.change24h >= 0 ? "+" : ""}
                {signal.change24h.toFixed(2)}%
              </span>{" "}
              · Vol {formatUsd(signal.quoteVolume)}
            </p>
          </div>
          <div className="text-right">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">
              Setup quality
            </p>
            <p className={`text-2xl font-semibold ${isLong ? "text-emerald-400" : "text-red-400"}`}>
              {signal.confidence}%
            </p>
          </div>
        </div>
        {tech && (
          <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
            <Stat label="1h RSI" value={fmt(tech.rsi1h)} />
            <Stat label="1d RSI" value={fmt(tech.rsi1d)} />
            <Stat
              label="EMA 9/21"
              value={tech.emaCross1h === "none" ? "flat" : tech.emaCross1h}
            />
            <Stat
              label="7d"
              value={
                tech.change7d == null
                  ? "—"
                  : `${tech.change7d >= 0 ? "+" : ""}${tech.change7d.toFixed(1)}%`
              }
            />
            <Stat
              label="Funding"
              value={
                tech.fundingPct == null
                  ? "—"
                  : `${tech.fundingPct >= 0 ? "+" : ""}${tech.fundingPct.toFixed(4)}%`
              }
            />
          </div>
        )}
        {levels && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Level
              label="Enter"
              price={formatPrice(levels.entry)}
              hint={signal.side === "long" ? "Buy / long" : "Sell / short"}
              tone="entry"
            />
            <Level
              label="Exit"
              price={formatPrice(levels.exit)}
              hint={`Take profit · ${rrLabel(signal)}`}
              tone="exit"
            />
            <Level
              label="Stop"
              price={formatPrice(levels.stop)}
              hint="Exit if wrong"
              tone="stop"
            />
          </div>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Why this forecast
          </p>
          <ul className="space-y-2 text-sm leading-relaxed text-foreground/90">
            {signal.reasons.map((reason) => (
              <li key={reason.slice(0, 48)} className="flex gap-2">
                <ArrowUpRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                <span>{reason}</span>
              </li>
            ))}
          </ul>
        </div>

        {signal.relatedNews.length > 0 && (
          <div className="rounded-lg border border-border/60 bg-muted/30 p-3">
            <p className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              <Newspaper className="size-3.5" />
              Matching headlines
            </p>
            <ul className="space-y-1.5">
              {signal.relatedNews.map((item) => (
                <li key={item.url + item.title}>
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sm text-foreground underline-offset-4 hover:underline"
                  >
                    {item.title}
                    <span className="ml-1 text-xs text-muted-foreground">({item.source})</span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}

        <Separator />

        <a
          href={signal.binanceUrl}
          target="_blank"
          rel="noreferrer"
          className={cn(buttonVariants(), "w-full sm:w-fit")}
        >
          <CandlestickChart />
          Open {signal.symbol} perpetual on Binance
          <ExternalLink />
        </a>
      </CardContent>
    </Card>
  );
}

function Level({
  label,
  price,
  hint,
  tone,
}: {
  label: string;
  price: string;
  hint: string;
  tone: "entry" | "exit" | "stop";
}) {
  const color =
    tone === "exit"
      ? "border-emerald-500/40 bg-emerald-500/10"
      : tone === "stop"
        ? "border-red-500/40 bg-red-500/10"
        : "border-border/70 bg-muted/30";
  return (
    <div className={`rounded-lg border px-3 py-2.5 ${color}`}>
      <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p className="font-heading text-lg tabular-nums tracking-tight">{price}</p>
      <p className="text-[11px] text-muted-foreground">{hint}</p>
    </div>
  );
}

function rrLabel(signal: PositionSignal) {
  const levels = signal.levels;
  if (!levels?.entry) return "—";
  const pct = ((levels.exit - levels.entry) / levels.entry) * 100;
  const move = signal.side === "long" ? pct : -pct;
  return `${move >= 0 ? "+" : ""}${move.toFixed(1)}% · ${levels.riskReward.toFixed(1)}R`;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-border/50 bg-muted/20 px-2 py-1.5">
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="font-medium capitalize">{value}</p>
    </div>
  );
}

function fmt(n: number | null) {
  return n == null ? "—" : n.toFixed(1);
}
