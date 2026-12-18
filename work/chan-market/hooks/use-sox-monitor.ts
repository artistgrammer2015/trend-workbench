"use client";

import { useEffect, useRef, useState } from 'react';
import { SOX_PAIRS, summarizeSox, type SoxQuote, type SoxSummary } from '@/lib/sox-stocks';
import { fetchSoxSeed, subscribeSoxTickers, type SoxStreamStatus } from '@/lib/sox-stream';
import { fetchSoxSeries } from '@/lib/sox-spark';

/**
 * Live SOX monitor. While `enabled` (the tab is open), it subscribes to Binance miniTicker for the
 * constituent 币股 and recomputes the NVDA-benchmarked divergence table at most once a second.
 */
export function useSoxMonitor(enabled: boolean): { summary: SoxSummary; status: SoxStreamStatus; series: Map<string, number[]> } {
  const quotes = useRef(new Map<string, SoxQuote>());
  const [summary, setSummary] = useState<SoxSummary>(() => summarizeSox(new Map(), Date.now()));
  const [status, setStatus] = useState<SoxStreamStatus>('connecting');
  const [series, setSeries] = useState<Map<string, number[]>>(() => new Map());
  useEffect(() => {
    if (!enabled) { setStatus('connecting'); setSeries(new Map()); return; }
    quotes.current = new Map();
    let live = false, dirty = true, stopped = false;
    // Intraday base series for the card sparklines: last ~24h of 15m closes, refreshed every few minutes.
    const loadSeries = () => { void fetchSoxSeries(SOX_PAIRS).then(map => { if (!stopped && map.size) setSeries(map); }); };
    loadSeries();
    const seriesTimer = setInterval(loadSeries, 180000);
    const flush = () => { setSummary(summarizeSox(quotes.current, Date.now())); dirty = false; };
    flush();
    // Seed every constituent from one REST snapshot so the board fills instantly; re-seed while not live as a fallback.
    const seed = () => { void fetchSoxSeed(SOX_PAIRS).then(map => { if (stopped) return; for (const [pair, q] of map) quotes.current.set(pair, q); dirty = true; }); };
    seed();
    const render = setInterval(() => { if (dirty) flush(); }, 1000);
    const reseed = setInterval(() => { if (!live) seed(); }, 15000);
    const unsubscribe = subscribeSoxTickers(SOX_PAIRS, {
      onQuote: (pair, quote) => { quotes.current.set(pair, quote); dirty = true; },
      onStatus: status => { live = status === 'live'; setStatus(status); },
    });
    return () => { stopped = true; clearInterval(render); clearInterval(reseed); clearInterval(seriesTimer); unsubscribe(); };
  }, [enabled]);
  return { summary, status, series };
}
