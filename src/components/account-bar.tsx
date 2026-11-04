"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { BrokerApi } from "@/lib/client/use-broker";
import type { Settings } from "@/lib/client/journal";
import { formatPrice } from "@/lib/engine/status";
import { cn } from "@/lib/utils";
import { RefreshCw, Unplug, Wallet } from "lucide-react";

export function AccountBar({
  broker,
  settings,
  onUseBalance,
}: {
  broker: BrokerApi;
  settings: Settings;
  onUseBalance: (balance: number) => void;
}) {
  const { account, error, loading, busy, refresh, flatten } = broker;
  const live = account?.mode === "live";

  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-card/40 px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <Wallet className="size-3.5 text-muted-foreground" />
          Binance
        </span>
        {account && (
          <Badge variant="outline" className={live ? "border-amber-500/50 text-amber-200" : "border-sky-500/50 text-sky-200"}>
            {live ? "LIVE" : "Demo"}
          </Badge>
        )}
        {loading && !account && <span className="text-xs text-muted-foreground">Checking keys…</span>}
        {account?.configured ? (
          <>
            <span className="tabular-nums">
              Wallet {fmtUsd(account.walletBalance)}
              <span className="text-muted-foreground"> · avail {fmtUsd(account.availableBalance)}</span>
              {account.unrealizedPnl != null && (
                <span className={cn("ml-1", account.unrealizedPnl >= 0 ? "text-emerald-300" : "text-red-300")}>
                  {account.unrealizedPnl >= 0 ? "+" : ""}
                  {account.unrealizedPnl.toFixed(2)} uPnL
                </span>
              )}
            </span>
            {account.walletBalance != null && Math.abs(account.walletBalance - settings.equity) > 1 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onUseBalance(Math.max(1, Math.floor(account.walletBalance ?? 0)))}
              >
                Use wallet as equity
              </Button>
            )}
          </>
        ) : (
          <span className="text-xs text-muted-foreground">{account?.hint ?? error ?? "Not connected."}</span>
        )}
        <Button size="sm" variant="ghost" className="ml-auto" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw className={loading ? "animate-spin" : ""} />
          Refresh
        </Button>
      </div>
      {error && account?.configured && <p className="text-xs text-destructive">{error}</p>}
      {account && !account.configured && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          Copy <code className="rounded bg-muted px-1">.env.example</code> to <code className="rounded bg-muted px-1">.env.local</code>,
          add Demo Trading keys from{" "}
          <a className="text-sky-300 hover:underline" href="https://demo.binance.com/en/my/settings/api-management" target="_blank" rel="noreferrer">
            demo.binance.com
          </a>
          , restart the app. Switch <code className="rounded bg-muted px-1">BINANCE_FUTURES_MODE=live</code> only when you intend to send real
          orders. Keys stay on the server — never put them in the browser.
        </p>
      )}
      {account?.positions.length ? (
        <ul className="flex flex-col gap-1 border-t border-border/60 pt-2 text-xs">
          {account.positions.map((p) => (
            <li key={p.symbol} className="flex flex-wrap items-center gap-2">
              <span className={p.side === "long" ? "text-emerald-300" : "text-red-300"}>{p.side.toUpperCase()}</span>
              <span className="font-medium">{p.symbol}</span>
              <span className="tabular-nums text-muted-foreground">
                {p.quantity} @ {formatPrice(p.entryPrice)} · mark {formatPrice(p.markPrice)} · {p.leverage}× isolated
              </span>
              <span className={cn("tabular-nums", p.pnl >= 0 ? "text-emerald-300" : "text-red-300")}>
                {p.pnl >= 0 ? "+" : ""}
                {p.pnl.toFixed(2)} USDT
              </span>
              <Button size="sm" variant="destructive" disabled={busy === p.symbol} onClick={() => void flatten(p.symbol).catch((e) => window.alert(e instanceof Error ? e.message : String(e)))}>
                <Unplug />
                Flatten
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function fmtUsd(n: number | null) {
  if (n == null || !Number.isFinite(n)) return "—";
  return `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}
