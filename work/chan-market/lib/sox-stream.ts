import type { SoxQuote } from './sox-stocks';

/**
 * Live quotes for the SOX monitor from Binance's public combined miniTicker stream (market data only,
 * no key). One message per symbol per second carries the last price `c` and the 24h-ago open `o`.
 * Mirrors live-stream.ts: injectable socket, auto-reconnect with backoff, status callbacks.
 */
export type SoxStreamStatus = 'connecting' | 'live' | 'fallback';

/** The combined-stream URL for the given Binance pairs (e.g. `NVDABUSDT`). */
export function soxStreamUrl(pairs: readonly string[]): string {
  const streams = pairs.map(p => p.toLowerCase() + '@miniTicker').join('/');
  return 'wss://data-stream.binance.vision/stream?streams=' + streams;
}

/** Parse one miniTicker message (combined `{stream,data}` or raw) into a pair + quote. Returns null if not usable. */
export function parseSoxTick(message: unknown, atMs: number): { pair: string; quote: SoxQuote } | null {
  const outer = message as { data?: unknown; s?: unknown };
  const d = (outer && typeof outer === 'object' && 'data' in outer ? outer.data : outer) as Record<string, unknown> | null;
  if (!d || typeof d !== 'object') return null;
  const pair = typeof d.s === 'string' ? d.s : null;
  const price = Number(d.c), open = Number(d.o);
  if (!pair || !(price > 0) || !(open > 0)) return null;
  const high = Number(d.h), low = Number(d.l), quoteVolume = Number(d.q);
  return { pair, quote: { price, open, at: atMs,
    ...(Number.isFinite(high) ? { high } : {}), ...(Number.isFinite(low) ? { low } : {}),
    ...(Number.isFinite(quoteVolume) ? { quoteVolume } : {}) } };
}

/** Parse Binance `/ticker/24hr` rows into a seed map, so every constituent shows at once before live ticks arrive. */
export function parseSoxSeed(rows: unknown, atMs: number): Map<string, SoxQuote> {
  const out = new Map<string, SoxQuote>();
  if (!Array.isArray(rows)) return out;
  for (const row of rows) {
    const d = row as Record<string, unknown>;
    const pair = typeof d.symbol === 'string' ? d.symbol : null;
    const price = Number(d.lastPrice), open = Number(d.openPrice);
    if (!pair || !(price > 0) || !(open > 0)) continue;
    const high = Number(d.highPrice), low = Number(d.lowPrice), quoteVolume = Number(d.quoteVolume);
    out.set(pair, { price, open, at: atMs,
      ...(Number.isFinite(high) ? { high } : {}), ...(Number.isFinite(low) ? { low } : {}),
      ...(Number.isFinite(quoteVolume) ? { quoteVolume } : {}) });
  }
  return out;
}

/** One-shot 24h snapshot for all pairs (public, no key). Returns an empty map on any failure. */
export async function fetchSoxSeed(pairs: readonly string[], fetcher: typeof fetch = fetch, now: () => number = Date.now): Promise<Map<string, SoxQuote>> {
  try {
    const url = 'https://api.binance.com/api/v3/ticker/24hr?symbols=' + encodeURIComponent(JSON.stringify([...pairs]));
    const response = await fetcher(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return new Map();
    return parseSoxSeed(await response.json(), now());
  } catch { return new Map(); }
}

interface Callbacks {
  onQuote(pair: string, quote: SoxQuote): void;
  onStatus(status: SoxStreamStatus): void;
}

/** Subscribe to live SOX miniTicker quotes. Returns an unsubscribe function. */
export function subscribeSoxTickers(pairs: readonly string[], callbacks: Callbacks,
  openSocket: (url: string) => WebSocket = url => new WebSocket(url), now: () => number = Date.now): () => void {
  let socket: WebSocket | null = null, closed = false, attempt = 0, retry: ReturnType<typeof setTimeout> | undefined;
  function connect() {
    if (closed) return;
    callbacks.onStatus(attempt ? 'fallback' : 'connecting');
    const ws = openSocket(soxStreamUrl(pairs));
    socket = ws;
    ws.onopen = () => { attempt = 0; callbacks.onStatus('live'); };
    ws.onmessage = event => {
      try {
        const tick = parseSoxTick(JSON.parse(String((event as MessageEvent).data)), now());
        if (tick) callbacks.onQuote(tick.pair, tick.quote);
      } catch { /* ignore malformed frames */ }
    };
    ws.onerror = () => { try { ws.close(); } catch { /* already closing */ } };
    ws.onclose = () => { if (closed || socket !== ws) return; socket = null; schedule(); };
  }
  function schedule() {
    attempt++;
    callbacks.onStatus('fallback');
    const delay = Math.min(30000, 1000 * 2 ** Math.min(attempt, 5));
    retry = setTimeout(connect, delay);
  }
  connect();
  return () => {
    closed = true;
    if (retry) clearTimeout(retry);
    const ws = socket; socket = null;
    if (ws) { ws.onclose = null; try { ws.close(); } catch { /* already closing */ } }
  };
}
