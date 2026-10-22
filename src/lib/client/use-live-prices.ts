"use client";

import { useEffect, useRef, useState } from "react";

export type PriceFeed = "connecting" | "websocket" | "polling" | "offline";

const WS_URL = "wss://fstream.binance.com/stream?streams=!markPrice@arr@1s";

/**
 * Mark prices for every USDT-M perp, pushed each second over Binance's public WebSocket.
 * Falls back to polling the local API when the socket is blocked (some regions and networks).
 */
export function useLivePrices() {
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [feed, setFeed] = useState<PriceFeed>("connecting");
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const buffer = useRef<Record<string, number>>({});

  useEffect(() => {
    let ws: WebSocket | null = null;
    let poll: number | null = null;
    let flush: number | null = null;
    let watchdog: number | null = null;
    let closed = false;
    let lastMsg = 0;

    const startPolling = () => {
      if (poll != null || closed) return;
      ws?.close();
      setFeed("polling");
      const tick = () =>
        fetch("/api/prices", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
          .then((j: { prices: Record<string, number>; time: number }) => {
            if (closed) return;
            setPrices(j.prices);
            setUpdatedAt(j.time);
            setFeed("polling");
          })
          .catch(() => !closed && setFeed("offline"));
      void tick();
      poll = window.setInterval(tick, 3000);
    };

    try {
      ws = new WebSocket(WS_URL);
      ws.onmessage = (ev) => {
        lastMsg = Date.now();
        const msg = JSON.parse(ev.data as string) as { data?: { s: string; p: string }[] };
        for (const row of msg.data ?? []) buffer.current[row.s] = Number(row.p);
      };
      ws.onopen = () => setFeed("websocket");
      ws.onerror = () => startPolling();
      ws.onclose = () => startPolling();
    } catch {
      startPolling();
    }

    flush = window.setInterval(() => {
      if (lastMsg && Object.keys(buffer.current).length) {
        setPrices((prev) => ({ ...prev, ...buffer.current }));
        setUpdatedAt(lastMsg);
        buffer.current = {};
      }
    }, 1000);
    watchdog = window.setInterval(() => {
      if (poll == null && Date.now() - (lastMsg || 0) > 8000) startPolling();
    }, 8000);

    return () => {
      closed = true;
      ws?.close();
      for (const id of [poll, flush, watchdog]) if (id != null) window.clearInterval(id);
    };
  }, []);

  return { prices, feed, updatedAt };
}

export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}
