"use client";

import type { AccountSnapshot, PlaceRequest, PlaceResult } from "@/lib/broker/types";
import type { LiveStatus, Setup, Side } from "@/lib/engine/types";
import { useCallback, useEffect, useState } from "react";

export type BrokerState = AccountSnapshot | null;

async function readError(res: Response) {
  const json = (await res.json().catch(() => null)) as { error?: string } | null;
  throw new Error(json?.error || `Request failed (${res.status})`);
}

export function useBroker() {
  const [account, setAccount] = useState<BrokerState>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/account", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not load Binance account");
      setAccount(json as AccountSnapshot);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load Binance account");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/account", { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json();
        if (cancelled) return;
        if (!res.ok) throw new Error(json.error || "Could not load Binance account");
        setAccount(json as AccountSnapshot);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Could not load Binance account");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    const id = window.setInterval(() => {
      void fetch("/api/account", { cache: "no-store" })
        .then(async (res) => {
          const json = await res.json();
          if (!res.ok) return;
          setAccount(json as AccountSnapshot);
        })
        .catch(() => undefined);
    }, 20_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  const place = useCallback(
    async (input: {
      symbol: string;
      side: Side;
      setup: Setup;
      status: LiveStatus;
      livePrice: number;
      equity: number;
      riskPct: number;
    }) => {
      const live = account?.mode === "live";
      if (live) {
        const ok = window.confirm(
          `LIVE ${input.side.toUpperCase()} ${input.symbol} on Binance Futures with real margin.\n\nThis sends a real order (isolated, sized from your risk %). Continue?`,
        );
        if (!ok) throw new Error("Cancelled.");
      }
      setBusy(input.symbol);
      try {
        const body: PlaceRequest = { ...input, confirmLive: live };
        const res = await fetch("/api/trade", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!res.ok) await readError(res);
        const result = (await res.json()) as PlaceResult;
        await refresh();
        return result;
      } finally {
        setBusy(null);
      }
    },
    [account?.mode, refresh],
  );

  const flatten = useCallback(
    async (symbol: string) => {
      const live = account?.mode === "live";
      if (live && !window.confirm(`LIVE flatten ${symbol} at market. Continue?`)) throw new Error("Cancelled.");
      setBusy(symbol);
      try {
        const res = await fetch("/api/trade", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ symbol, confirmLive: live }),
        });
        if (!res.ok) await readError(res);
        await refresh();
      } finally {
        setBusy(null);
      }
    },
    [account?.mode, refresh],
  );

  return { account, error, loading, busy, refresh, place, flatten };
}

export type BrokerApi = ReturnType<typeof useBroker>;
