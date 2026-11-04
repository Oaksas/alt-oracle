"use client";

import type { TradeResult } from "@/lib/engine/simulate";
import type { Horizon, LiveStatus, Setup, Side, Signal, Tier } from "@/lib/engine/types";
import { useLocalStorage } from "./storage";

export type Settings = {
  equity: number;
  riskPct: number;
  notify: boolean;
  sound: boolean;
  autoTrack: boolean;
};

export type JournalEntry = {
  id: string;
  symbol: string;
  side: Side;
  horizon: Horizon;
  score: number;
  tier: Tier;
  setup: Setup;
  statusAtSignal: LiveStatus;
  signalTime: number;
  trackedAt: number;
  auto: boolean;
  binanceUrl: string;
  result: TradeResult | null;
  checkedAt: number | null;
  factorValues?: number[];
};

const DEFAULT_SETTINGS: Settings = { equity: 1000, riskPct: 1, notify: true, sound: true, autoTrack: true };
const EMPTY_JOURNAL: JournalEntry[] = [];
const EMPTY_SEEN: string[] = [];

export const useSettings = () => useLocalStorage<Settings>("alt-oracle:settings", DEFAULT_SETTINGS);
export const useJournal = () => useLocalStorage<JournalEntry[]>("alt-oracle:journal", EMPTY_JOURNAL);
export const useSeen = () => useLocalStorage<string[]>("alt-oracle:seen", EMPTY_SEEN);

export function toEntry(s: Signal, auto: boolean): JournalEntry | null {
  if (!s.setup) return null;
  return {
    id: s.id,
    symbol: s.symbol,
    side: s.side,
    horizon: s.horizon,
    score: s.score,
    tier: s.tier,
    setup: s.setup,
    statusAtSignal: s.status,
    signalTime: s.signalBarTime + 1,
    trackedAt: Date.now(),
    auto,
    binanceUrl: s.binanceUrl,
    result: null,
    checkedAt: null,
    factorValues: s.factors.map((f) => f.value),
  };
}

export const isFinal = (e: JournalEntry) =>
  e.result != null && (e.result.state === "closed" || e.result.state === "expired" || e.result.state === "cancelled");

let audio: AudioContext | null = null;

export function alert(title: string, body: string, settings: Settings) {
  if (settings.sound) {
    try {
      audio ??= new AudioContext();
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.15, audio.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.4);
      osc.connect(gain).connect(audio.destination);
      osc.start();
      osc.stop(audio.currentTime + 0.4);
    } catch {
      // Audio can be blocked until the user interacts with the page.
    }
  }
  if (settings.notify && typeof Notification !== "undefined" && Notification.permission === "granted") {
    new Notification(title, { body, tag: title });
  }
}
