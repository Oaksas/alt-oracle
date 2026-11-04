"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type { Settings } from "@/lib/client/journal";
import type { BrokerApi } from "@/lib/client/use-broker";
import { sizePosition } from "@/lib/engine/sizing";
import { formatPrice, liveStatus, rMultiple } from "@/lib/engine/status";
import type { LiveStatus, Signal } from "@/lib/engine/types";
import { cn } from "@/lib/utils";
import { BookmarkCheck, BookmarkPlus, ChevronDown, ExternalLink, Send } from "lucide-react";
import { useState } from "react";

const STATUS: Record<LiveStatus, { label: string; className: string; hint: string }> = {
  enter: { label: "Enter now", className: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40", hint: "Price is inside the entry zone." },
  wait: { label: "Wait for entry", className: "bg-sky-500/15 text-sky-300 border-sky-500/30", hint: "Set a limit order at the entry price." },
  missed: { label: "Missed — don't chase", className: "bg-amber-500/15 text-amber-300 border-amber-500/30", hint: "Price ran more than 0.6R past entry." },
  invalid: { label: "Invalidated", className: "bg-red-500/15 text-red-300 border-red-500/30", hint: "Price is through the stop." },
};

export function SignalCard({
  signal,
  livePrice,
  settings,
  tracked,
  onTrack,
  broker,
}: {
  signal: Signal;
  livePrice: number | undefined;
  settings: Settings;
  tracked: boolean;
  onTrack: (s: Signal) => void;
  broker?: BrokerApi;
}) {
  const [open, setOpen] = useState(false);
  const [tradeMsg, setTradeMsg] = useState<string | null>(null);
  const setup = signal.setup;
  const price = livePrice ?? signal.livePrice;
  const status = setup ? liveStatus(signal.side, setup, price) : signal.status;
  const st = STATUS[status];
  const long = signal.side === "long";
  const r = setup ? rMultiple(signal.side, setup.entry, setup.stop, price) : 0;
  const size = setup ? sizePosition(settings.equity, settings.riskPct, setup.entry, setup.stop) : null;
  const tradeable = signal.tier !== "none";

  return (
    <Card className={cn("gap-3 shadow-none", signal.tier === "high" && "ring-1 ring-emerald-500/40", !tradeable && "opacity-90")}>
      <CardHeader className="gap-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <a href={signal.binanceUrl} target="_blank" rel="noreferrer" className="group inline-flex items-center gap-1.5 text-lg font-semibold hover:underline">
              {signal.symbol}
              <ExternalLink className="size-3.5 opacity-60 group-hover:opacity-100" />
            </a>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <Badge className={long ? "bg-emerald-500/20 text-emerald-300" : "bg-red-500/20 text-red-300"}>
                {long ? "LONG" : "SHORT"}
              </Badge>
              <Badge variant="outline">{signal.horizon === "short" ? `Short-term · ${signal.timeframes.mid}` : `Swing · ${signal.timeframes.mid}`}</Badge>
              <Badge variant="outline">{signal.category}</Badge>
              {signal.setup && <Badge variant="outline">{signal.setup.type}</Badge>}
            </div>
          </div>
          <div className="text-right">
            <div className="flex items-center justify-end gap-2">
              <TierBadge tier={signal.tier} />
              <span className="font-mono text-2xl font-semibold tabular-nums">{signal.score.toFixed(0)}</span>
            </div>
            <p className="mt-1 font-mono text-xs text-muted-foreground tabular-nums">
              mark {formatPrice(price)} · 24h {signal.change24h >= 0 ? "+" : ""}
              {signal.change24h.toFixed(1)}%
            </p>
          </div>
        </div>
        {setup && (
          <div className={cn("flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-sm", st.className)}>
            <span className="font-medium">{st.label}</span>
            <span className="text-xs opacity-90">
              {st.hint} {status !== "wait" && `Now ${r >= 0 ? "+" : ""}${r.toFixed(2)}R from entry.`}
            </span>
          </div>
        )}
      </CardHeader>

      <CardContent className="flex flex-col gap-3">
        {setup && (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              <Level label="Entry zone" value={`${formatPrice(setup.entryLow)} – ${formatPrice(setup.entryHigh)}`} wide />
              <Level label="Entry" value={formatPrice(setup.entry)} />
              <Level label={`Stop (−${setup.riskPct.toFixed(1)}%)`} value={formatPrice(setup.stop)} tone="red" />
              <Level label="TP1 · close 50%" value={formatPrice(setup.tp1)} tone="green" />
              <Level label="TP2 · rest" value={formatPrice(setup.tp2)} tone="green" />
            </div>
            {size && (
              <p className="rounded-md bg-muted/50 px-2.5 py-1.5 text-xs leading-relaxed text-muted-foreground">
                Risk <b className="text-foreground">${size.riskAmount.toFixed(2)}</b> ({settings.riskPct}% of ${settings.equity}) → size{" "}
                <b className="text-foreground">{size.quantity.toPrecision(4)} {signal.base}</b> ≈ ${size.notional.toFixed(0)} notional. Max{" "}
                <b className="text-foreground">{size.maxLeverage}×</b> isolated keeps liquidation beyond the stop (margin ≈ ${size.margin.toFixed(0)}
                {size.marginExceedsEquity ? " — more than your equity, reduce risk %" : ""}). After TP1, move the stop to entry.
              </p>
            )}
            <p className="text-sm leading-relaxed">{setup.trigger}</p>
            <p className="text-xs text-muted-foreground">
              Invalidation: {setup.invalidation} Max hold {setup.maxHoldHours >= 48 ? `${Math.round(setup.maxHoldHours / 24)} days` : `${setup.maxHoldHours}h`}.
            </p>
          </>
        )}

        {signal.failedGates.length > 0 && (
          <ul className="flex flex-col gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-100/90">
            <li className="font-medium">No trade — filters failed:</li>
            {signal.failedGates.map((g) => (
              <li key={g}>• {g}</li>
            ))}
          </ul>
        )}

        <div className="grid gap-1.5">
          {signal.factors.map((f) => (
            <div key={f.key} className="grid grid-cols-[9.5rem_1fr_2.5rem] items-center gap-2 text-xs" title={f.detail}>
              <span className="truncate text-muted-foreground">{f.label}</span>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div className={cn("h-full rounded-full", long ? "bg-emerald-500/80" : "bg-red-500/80")} style={{ width: `${f.value * 100}%` }} />
              </div>
              <span className="text-right font-mono tabular-nums">
                {f.points.toFixed(0)}/{f.weight}
              </span>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => setOpen((v) => !v)}>
            <ChevronDown className={cn("transition-transform", open && "rotate-180")} />
            {open ? "Hide reasoning" : "Full reasoning"}
          </Button>
          {setup && tradeable && (
            <Button variant={tracked ? "secondary" : "outline"} size="sm" disabled={tracked} onClick={() => onTrack(signal)}>
              {tracked ? <BookmarkCheck /> : <BookmarkPlus />}
              {tracked ? "In journal" : "Track"}
            </Button>
          )}
          {setup && tradeable && broker && (
            <Button
              size="sm"
              disabled={!broker.account?.configured || !broker.account.canTrade || broker.busy === signal.symbol || status === "missed" || status === "invalid"}
              onClick={() => {
                setTradeMsg(null);
                void broker
                  .place({
                    symbol: signal.symbol,
                    side: signal.side,
                    setup,
                    status,
                    livePrice: price,
                    equity: settings.equity,
                    riskPct: settings.riskPct,
                  })
                  .then((r) => {
                    onTrack(signal);
                    const extra = r.protective.errors.length ? ` Protective orders: ${r.protective.errors.join(" ")}` : "";
                    setTradeMsg(
                      `${r.mode === "live" ? "LIVE" : "Demo"} ${r.orderType} ${r.side.toUpperCase()} ${r.quantity} ${signal.base} @ ${r.leverage}× isolated.${extra}`,
                    );
                  })
                  .catch((e) => setTradeMsg(e instanceof Error ? e.message : String(e)));
              }}
            >
              <Send />
              {broker.busy === signal.symbol
                ? "Sending…"
                : !broker.account?.configured
                  ? "Connect Binance to trade"
                  : status === "wait"
                    ? `Limit ${broker.account.mode === "live" ? "LIVE" : "demo"}`
                    : `Market ${broker.account.mode === "live" ? "LIVE" : "demo"}`}
            </Button>
          )}
          <a href={signal.binanceUrl} target="_blank" rel="noreferrer" className="ml-auto text-xs text-sky-300 hover:underline">
            Open {signal.symbol} perpetual on Binance →
          </a>
        </div>
        {tradeMsg && <p className="text-xs leading-relaxed text-muted-foreground">{tradeMsg}</p>}

        {open && (
          <div className="flex flex-col gap-2 border-t pt-3">
            <ul className="flex flex-col gap-1.5 text-xs leading-relaxed text-muted-foreground">
              {signal.reasons.map((r) => (
                <li key={r}>• {r}</li>
              ))}
            </ul>
            {signal.derivatives && (
              <p className="text-xs text-muted-foreground">
                OI 4h {fmtPct(signal.derivatives.oiChange4h)} · OI 24h {fmtPct(signal.derivatives.oiChange24h)} · accounts long{" "}
                {signal.derivatives.longAccount != null ? `${(signal.derivatives.longAccount * 100).toFixed(0)}%` : "—"} · funding{" "}
                {signal.fundingRate != null ? `${(signal.fundingRate * 100).toFixed(4)}%` : "—"}
              </p>
            )}
            {signal.news.length > 0 && (
              <ul className="flex flex-col gap-1 text-xs">
                {signal.news.map((n) => (
                  <li key={n.url + n.title}>
                    <a href={n.url} target="_blank" rel="noreferrer" className="hover:underline">
                      {n.sentiment > 0 ? "▲" : n.sentiment < 0 ? "▼" : "•"} {n.title}
                    </a>{" "}
                    <span className="text-muted-foreground">({n.source})</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function TierBadge({ tier }: { tier: Signal["tier"] }) {
  if (tier === "high") return <Badge className="bg-emerald-500 text-emerald-950">High priority</Badge>;
  if (tier === "watch") return <Badge className="bg-sky-500/20 text-sky-200">Watchlist</Badge>;
  return <Badge variant="outline" className="text-muted-foreground">No trade</Badge>;
}

function Level({ label, value, tone, wide }: { label: string; value: string; tone?: "red" | "green"; wide?: boolean }) {
  return (
    <div className={cn("rounded-md border bg-card/60 px-2 py-1.5", wide && "col-span-2 sm:col-span-1")}>
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={cn("font-mono text-sm tabular-nums", tone === "red" && "text-red-300", tone === "green" && "text-emerald-300")}>{value}</p>
    </div>
  );
}

const fmtPct = (n: number | null) => (n == null ? "—" : `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`);
