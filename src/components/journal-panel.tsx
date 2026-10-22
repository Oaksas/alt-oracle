"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { isFinal, type JournalEntry, type Settings } from "@/lib/client/journal";
import { formatPrice, liveStatus, rMultiple } from "@/lib/engine/status";
import { cn } from "@/lib/utils";
import { RefreshCw, Trash2 } from "lucide-react";

const STATE_LABEL: Record<string, string> = {
  pending: "Waiting for fill",
  open: "Open",
  closed: "Closed",
  expired: "Expired unfilled",
  cancelled: "Cancelled",
};

export function JournalPanel({
  journal,
  setJournal,
  prices,
  settings,
  resolving,
  onResolve,
}: {
  journal: JournalEntry[];
  setJournal: (fn: (prev: JournalEntry[]) => JournalEntry[]) => void;
  prices: Record<string, number>;
  settings: Settings;
  resolving: boolean;
  onResolve: () => void;
}) {
  const closed = journal.filter((e) => e.result?.state === "closed");
  const totalR = closed.reduce((a, e) => a + (e.result?.r ?? 0), 0);
  const wins = closed.filter((e) => (e.result?.r ?? 0) > 0).length;
  const riskUsd = (settings.equity * settings.riskPct) / 100;
  const byTier = (tier: string) => {
    const t = closed.filter((e) => e.tier === tier);
    return t.length ? `${t.length} trades, ${(t.reduce((a, e) => a + (e.result?.r ?? 0), 0) / t.length).toFixed(2)}R avg` : "no closed trades";
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Tracked" value={String(journal.length)} />
        <Stat label="Closed · win rate" value={closed.length ? `${closed.length} · ${((wins / closed.length) * 100).toFixed(0)}%` : "—"} />
        <Stat label="Net R (after costs)" value={closed.length ? `${totalR >= 0 ? "+" : ""}${totalR.toFixed(2)}R` : "—"} tone={totalR} />
        <Stat label={`Paper P&L at $${riskUsd.toFixed(0)}/R`} value={closed.length ? `${totalR >= 0 ? "+" : "−"}$${Math.abs(totalR * riskUsd).toFixed(0)}` : "—"} tone={totalR} />
      </div>
      <p className="text-xs text-muted-foreground">
        High-priority signals are logged automatically when first seen (toggle in settings), so this is an honest forward test of the engine.
        Outcomes are replayed from Binance 15m candles with the same rules as the backtest: stop assumed first when stop and target print in one
        candle, half off at TP1 then stop to entry, 0.14% costs. High priority: {byTier("high")}. Watchlist: {byTier("watch")}.
      </p>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={onResolve} disabled={resolving || !journal.length}>
          <RefreshCw className={resolving ? "animate-spin" : ""} />
          Update outcomes
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={!journal.length}
          onClick={() => {
            if (window.confirm("Delete every journal entry?")) setJournal(() => []);
          }}
        >
          <Trash2 />
          Clear journal
        </Button>
      </div>

      {journal.length === 0 ? (
        <div className="rounded-xl border border-dashed px-4 py-10 text-sm text-muted-foreground">
          Nothing tracked yet. Press Track on any signal, or keep auto-tracking on and leave the desk open.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Pair</th>
                <th className="px-3 py-2">Signal</th>
                <th className="px-3 py-2">Entry / stop / TP1 / TP2</th>
                <th className="px-3 py-2">State</th>
                <th className="px-3 py-2 text-right">R</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {[...journal].sort((a, b) => b.trackedAt - a.trackedAt).map((e) => {
                const price = prices[e.symbol];
                const res = e.result;
                const state = res?.state ?? "pending";
                const live = price != null ? liveStatus(e.side, e.setup, price) : null;
                const r = res?.state === "closed" ? res.r : res?.state === "open" && price != null ? rMultiple(e.side, res.fillPrice ?? e.setup.entry, e.setup.stop, price) : null;
                return (
                  <tr key={e.id} className="border-t">
                    <td className="px-3 py-2">
                      <a href={e.binanceUrl} target="_blank" rel="noreferrer" className="font-medium hover:underline">
                        {e.symbol}
                      </a>
                      <div className="text-xs text-muted-foreground">{new Date(e.signalTime).toLocaleString()}</div>
                    </td>
                    <td className="px-3 py-2">
                      <Badge className={e.side === "long" ? "bg-emerald-500/20 text-emerald-300" : "bg-red-500/20 text-red-300"}>{e.side}</Badge>{" "}
                      <span className="text-xs text-muted-foreground">
                        {e.horizon} · {e.tier} {e.score.toFixed(0)}
                        {e.auto ? " · auto" : ""}
                      </span>
                    </td>
                    <td className="px-3 py-2 font-mono text-xs tabular-nums">
                      {formatPrice(e.setup.entry)} / {formatPrice(e.setup.stop)} / {formatPrice(e.setup.tp1)} / {formatPrice(e.setup.tp2)}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {STATE_LABEL[state]}
                      {res?.exitReason ? ` (${res.exitReason})` : ""}
                      {state === "pending" && live ? ` · live: ${live}` : ""}
                      {res?.tp1Hit && state === "open" ? " · TP1 hit" : ""}
                    </td>
                    <td className={cn("px-3 py-2 text-right font-mono tabular-nums", r != null && (r >= 0 ? "text-emerald-300" : "text-red-300"))}>
                      {r != null ? `${r >= 0 ? "+" : ""}${r.toFixed(2)}` : "—"}
                      {!isFinal(e) && res?.state === "open" && <div className="text-[10px] text-muted-foreground">mark-to-market</div>}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <Button size="icon-sm" variant="ghost" aria-label="Remove" onClick={() => setJournal((prev) => prev.filter((x) => x.id !== e.id))}>
                        <Trash2 />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: number }) {
  return (
    <div className="rounded-xl border bg-card/60 px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn("text-xl font-semibold tabular-nums", tone != null && tone > 0 && "text-emerald-300", tone != null && tone < 0 && "text-red-300")}>{value}</p>
    </div>
  );
}
