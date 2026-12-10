import type { Analysis, Candle, Market } from './market-types';
import { barIsoDate } from './daily-change.ts';

/**
 * Extra, stock-specific facts for the AI analysis, so each report can cite concrete numbers:
 * returns, moving averages, 52-week range, volatility (ATR), weekly trend, strength against the
 * market's index and structure support/resistance. Everything is computed from data already loaded.
 */
const round = (v: number | null | undefined, d = 2) => v === null || v === undefined || !Number.isFinite(v) ? null : Number(v.toFixed(d));
const pct = (a: number | undefined, b: number | undefined) => a && b ? round((a / b - 1) * 100) : null;
const sma = (values: number[], n: number) => values.length >= n ? values.slice(-n).reduce((s, v) => s + v, 0) / n : null;
const price = (v: number) => round(v, v >= 1000 ? 2 : v >= 1 ? 3 : 6);

/** Benchmark index per market (null when the market has no single reference index here). */
export const BENCHMARK: Partial<Record<Market, { symbol: string; name: string }>> = {
  cn: { symbol: '000300.SH', name: '沪深300' }, us: { symbol: '^GSPC', name: '标普500' }, hk: { symbol: '^HSI', name: '恒生指数' },
  kr: { symbol: '^KS11', name: 'KOSPI' }, jp: { symbol: '^N225', name: '日经225' },
  // Crypto has no index here; Bitcoin is the market reference (skipped when the instrument is BTC itself).
  crypto: { symbol: 'BTCUSDT', name: '比特币' },
};

export function atr(bars: readonly Candle[], n = 14): number | null {
  if (bars.length < n + 1) return null;
  const tr = bars.slice(1).map((b, i) => Math.max(b.high - b.low, Math.abs(b.high - bars[i].close), Math.abs(b.low - bars[i].close)));
  return tr.slice(-n).reduce((s, v) => s + v, 0) / n;
}

export function dailyStats(bars: readonly Candle[], market: Market) {
  const last = bars.at(-1);
  if (!last) return null;
  const closes = bars.map(b => b.close), back = (n: number) => bars.at(-1 - n)?.close;
  const year = bars.slice(-250);
  const hi = year.reduce((a, b) => b.high > a.high ? b : a), lo = year.reduce((a, b) => b.low < a.low ? b : a);
  const a14 = atr(bars);
  const vol20 = sma(bars.map(b => b.volume), 20);
  const window = (n: number) => { const w = bars.slice(-n); return { high: price(Math.max(...w.map(b => b.high))), low: price(Math.min(...w.map(b => b.low))) }; };
  return {
    as_of: barIsoDate(last.time, market), last_close: price(last.close), bars_available: bars.length,
    returns_pct: { d5: pct(last.close, back(5)), d20: pct(last.close, back(20)), d60: pct(last.close, back(60)), d120: pct(last.close, back(120)) },
    moving_averages: { ma5: price(sma(closes, 5) ?? NaN), ma10: price(sma(closes, 10) ?? NaN), ma20: price(sma(closes, 20) ?? NaN), ma60: price(sma(closes, 60) ?? NaN), ma120: price(sma(closes, 120) ?? NaN) },
    range_52w: {
      covered_bars: year.length, high: price(hi.high), high_date: barIsoDate(hi.time, market), low: price(lo.low), low_date: barIsoDate(lo.time, market),
      from_high_pct: pct(last.close, hi.high), from_low_pct: pct(last.close, lo.low),
      position_pct: hi.high > lo.low ? round((last.close - lo.low) / (hi.high - lo.low) * 100, 1) : null,
    },
    volatility: { atr14: price(a14 ?? NaN), atr14_pct: a14 ? round(a14 / last.close * 100) : null },
    volume: { last: last.volume, avg20: vol20 === null ? null : Math.round(vol20), ratio_vs_avg20: vol20 ? round(last.volume / vol20) : null },
    ranges: { d20: window(20), d60: window(60) },
  };
}

/** Exchange-local weeks (Monday start) from daily bars, newest last; the current week may be partial. */
export function weeklyBars(bars: readonly Candle[], market: Market, keep = 20) {
  const weeks = new Map<string, Candle>();
  for (const b of bars) {
    const date = barIsoDate(b.time, market), d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
    const key = d.toISOString().slice(0, 10), w = weeks.get(key);
    if (w) { w.high = Math.max(w.high, b.high); w.low = Math.min(w.low, b.low); w.close = b.close; w.volume += b.volume; }
    else weeks.set(key, { ...b });
  }
  const list = [...weeks.entries()];
  const closes = list.map(([, w]) => w.close);
  const ma = (n: number, end = closes.length) => end >= n ? closes.slice(end - n, end).reduce((s, v) => s + v, 0) / n : null;
  const ma10 = ma(10), ma20 = ma(20), ma10Prev = ma(10, closes.length - 3);
  return {
    weekly_bars: list.slice(-keep).map(([week, w], i, arr) => {
      const prev = i > 0 ? arr[i - 1][1].close : list[list.length - arr.length - 1]?.[1].close;
      return { week_start: week, open: price(w.open), high: price(w.high), low: price(w.low), close: price(w.close), volume: w.volume, pct_change: pct(w.close, prev) };
    }),
    weekly_trend: {
      ma10w: price(ma10 ?? NaN), ma20w: price(ma20 ?? NaN),
      ma10w_slope: ma10 !== null && ma10Prev !== null ? (ma10 > ma10Prev * 1.002 ? 'up' : ma10 < ma10Prev * 0.998 ? 'down' : 'flat') : null,
      close_vs_ma20w_pct: pct(closes.at(-1), ma20 ?? undefined),
      up_weeks_of_last_10: list.slice(-10).filter(([, w], i, arr) => w.close > (i > 0 ? arr[i - 1][1].close : list[list.length - 11]?.[1].close ?? w.open)).length,
    },
  };
}

/** Stock vs index returns over common trading dates. */
export function relativeStrength(stock: readonly Candle[], index: readonly Candle[], market: Market, indexMarket: Market = market) {
  const byDate = new Map(index.map(b => [barIsoDate(b.time, indexMarket), b.close]));
  const common = stock.filter(b => byDate.has(barIsoDate(b.time, market)));
  if (common.length < 6) return null;
  const out: Record<string, { stock_pct: number | null; index_pct: number | null; excess_pct: number | null }> = {};
  for (const n of [5, 20, 60, 120]) {
    if (common.length <= n) continue;
    const a = common.at(-1)!, b = common.at(-1 - n)!;
    const s = pct(a.close, b.close), i = pct(byDate.get(barIsoDate(a.time, market)), byDate.get(barIsoDate(b.time, market)));
    out[`d${n}`] = { stock_pct: s, index_pct: i, excess_pct: s !== null && i !== null ? round(s - i) : null };
  }
  return out;
}

/** Chan structure prices on the chart's timeframe: recent centers, turning points, nearest support and resistance. */
export function structureLevels(analysis: Analysis | null, lastClose: number, market: Market, interval: string) {
  if (!analysis) return null;
  const centers = analysis.centers.slice(-3).map(c => ({ level: c.level, low: price(c.low), high: price(c.high), status: c.status }));
  const turns = analysis.strokes.slice(-6).map(s => ({ type: s.direction === 'up' ? 'high' : 'low', price: price(s.to.price), date: barIsoDate(s.to.time, market), confirmed: s.confirmed }));
  const levels = [...analysis.centers.slice(-3).flatMap(c => [c.low, c.high]), ...analysis.strokes.slice(-8).map(s => s.to.price)].filter(Number.isFinite);
  const below = levels.filter(v => v < lastClose).sort((a, b) => b - a), above = levels.filter(v => v > lastClose).sort((a, b) => a - b);
  return {
    timeframe: interval, centers, recent_turning_points: turns,
    nearest_support: below.length ? { price: price(below[0]), distance_pct: pct(below[0], lastClose) } : null,
    nearest_resistance: above.length ? { price: price(above[0]), distance_pct: pct(above[0], lastClose) } : null,
  };
}
