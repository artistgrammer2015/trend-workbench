/**
 * Mini intraday sparklines for the SOX monitor cards (Futu-style trend lines). The base series is the recent
 * closes from Binance klines; the live price from miniTicker is appended as the moving tip. The baseline is the
 * 24h open, matching the percent change shown on the card, so the line's side of the baseline reads up/down.
 */

/** Close prices from Binance `/api/v3/klines` rows (index 4), dropping any non-positive values. */
export function parseKlineCloses(rows: unknown): number[] {
  if (!Array.isArray(rows)) return [];
  const out: number[] = [];
  for (const r of rows) { const v = Array.isArray(r) ? Number(r[4]) : NaN; if (Number.isFinite(v) && v > 0) out.push(v); }
  return out;
}

/** Fetch recent closes for every pair in parallel (public klines, no key). Missing/failed pairs are simply absent. */
export async function fetchSoxSeries(pairs: readonly string[], interval = '15m', limit = 96,
  fetcher: typeof fetch = fetch): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>();
  await Promise.all(pairs.map(async pair => {
    try {
      const r = await fetcher(`https://api.binance.com/api/v3/klines?symbol=${pair}&interval=${interval}&limit=${limit}`, { signal: AbortSignal.timeout(8000) });
      if (r.ok) { const closes = parseKlineCloses(await r.json()); if (closes.length) out.set(pair, closes); }
    } catch { /* leave this pair without a series */ }
  }));
  return out;
}

export interface SparkGeometry { line: string; baseY: number | null; up: boolean }

/**
 * SVG geometry for a sparkline inside a `w`×`h` box. Scales to the min/max of the values (and the baseline, so the
 * baseline is always visible). Returns null when there is nothing to draw.
 */
export function sparkGeometry(values: readonly number[], baseline: number | null, w: number, h: number, pad = 2): SparkGeometry | null {
  const pts = values.filter(v => Number.isFinite(v) && v > 0);
  if (pts.length < 2) return null;
  const scale = baseline && baseline > 0 ? [...pts, baseline] : pts;
  const min = Math.min(...scale), max = Math.max(...scale), span = max - min || 1;
  const x = (i: number) => pad + (i / (pts.length - 1)) * (w - 2 * pad);
  const y = (v: number) => pad + (1 - (v - min) / span) * (h - 2 * pad);
  const line = pts.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
  const baseY = baseline && baseline > 0 ? Number(y(baseline).toFixed(1)) : null;
  const up = pts[pts.length - 1] >= (baseline && baseline > 0 ? baseline : pts[0]);
  return { line, baseY, up };
}
