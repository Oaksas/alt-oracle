"use client";

import { Button } from "@/components/ui/button";
import type { JournalEntry } from "@/lib/client/journal";
import { isFinal } from "@/lib/client/journal";
import type { LearnedPolicy } from "@/lib/engine/policy-types";
import { Brain } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

export function LearnPanel({ journal }: { journal: JournalEntry[] }) {
  const [policy, setPolicy] = useState<LearnedPolicy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const closed = journal.filter((e) => e.result?.state === "closed").length;

  const load = useCallback(() => {
    fetch("/api/learn", { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Could not load learner");
        setPolicy(json as LearnedPolicy);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not load learner"));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const payload = journal.filter((e) => e.setup).map((e) => ({
        id: e.id,
        symbol: e.symbol,
        side: e.side,
        horizon: e.horizon,
        score: e.score,
        tier: e.tier,
        setup: e.setup,
        factorValues: e.factorValues ?? null,
        statusAtSignal: e.statusAtSignal,
        signalTime: e.signalTime,
        result: e.result
          ? { state: e.result.state, r: e.result.r, tp1Hit: e.result.tp1Hit, exitReason: e.result.exitReason }
          : null,
        checkedAt: e.checkedAt,
      }));
      await fetch("/api/journal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entries: payload, learn: true }),
      });
      const res = await fetch("/api/learn", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Learn failed");
      setPolicy(json as LearnedPolicy);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Learn failed");
    } finally {
      setBusy(false);
    }
  }

  const scales = policy
    ? Object.entries(policy.weightScale)
        .filter(([, v]) => Math.abs(v - 1) > 0.03)
        .sort((a, b) => b[1] - a[1])
    : [];

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm leading-relaxed text-muted-foreground">
        The learner is not a neural net. After each closed journal fill (and after a backtest), it measures expectancy by
        side, horizon and setup type, raises the score cutoff where winners clustered, down-weights factors that did not
        predict R, and turns off slices that lost money. Caps keep a short streak from rewriting the book. This browser
        currently has <b className="text-foreground">{closed}</b> closed forward trades
        {journal.filter((e) => !isFinal(e)).length ? ` · ${journal.filter((e) => !isFinal(e)).length} still open` : ""}.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void run()} disabled={busy}>
          <Brain />
          {busy ? "Learning…" : "Learn from journal + last backtest"}
        </Button>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {policy && (
        <div className="flex flex-col gap-3 rounded-xl border bg-card/40 px-4 py-3 text-sm">
          <p className="text-xs text-muted-foreground">
            {policy.updatedAt ? `Updated ${new Date(policy.updatedAt).toLocaleString()}` : "Base rules"} · high ≥{policy.minHigh} ·
            watch ≥{policy.minWatch} · journal n={policy.journalClosed} · backtest trades ≈{policy.backtestTrades}
          </p>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {policy.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
          {policy.disabledSlices.length > 0 && (
            <p className="text-xs text-amber-200">Off: {policy.disabledSlices.join(", ")}</p>
          )}
          {scales.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Weight scales: {scales.map(([k, v]) => `${k} ×${v.toFixed(2)}`).join(" · ")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
