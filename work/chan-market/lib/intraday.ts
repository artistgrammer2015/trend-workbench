import type { Candle, Market } from './market-types';
import { equitySessionOn } from './equity-calendar.ts';

/**
 * 分时: one session of 1-minute bars as a price line with its running average price (均价) against the prior close.
 * Equities follow the exchange calendar (lunch breaks are squeezed out); crypto uses the UTC day;
 * futures use the 18:00–17:00 New York session.
 */
export interface IntradayPoint { time: number; x: number; price: number; avg: number | null; volume: number; up: boolean }
export interface IntradayTick { x: number; label: string }
export interface Intraday {
  date: string; start: number; end: number; prevClose: number | null; points: IntradayPoint[];
  high: number; low: number; ticks: IntradayTick[]; hasVolume: boolean; ranges: { start: number; end: number }[];
}

const ZONE: Record<Market, string> = { crypto: 'UTC', us: 'America/New_York', cn: 'Asia/Shanghai', kr: 'Asia/Seoul', jp: 'Asia/Tokyo', hk: 'Asia/Hong_Kong', commodity: 'America/New_York' };
const parts = (time: number, zone: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(time * 1000)).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minute: Number(p.hour) * 60 + Number(p.minute) };
};
/** Epoch seconds of a wall-clock minute on a local date (DST-safe: corrects by the offset at the guess). */
export function localEpoch(date: string, minute: number, zone: string): number {
  const wall = Date.parse(`${date}T00:00:00Z`) / 1000 + minute * 60;
  let guess = wall;
  for (let i = 0; i < 2; i++) { const p = parts(guess, zone); const seen = Date.parse(`${p.date}T00:00:00Z`) / 1000 + p.minute * 60; guess += wall - seen; }
  return guess;
}
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const hhmm = (minute: number) => `${String(Math.floor(minute / 60) % 24).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

/** Trading ranges (epoch seconds) of the session that contains `time`. */
export function sessionRanges(market: Market, time: number): { date: string; ranges: { start: number; end: number }[] } {
  const zone = ZONE[market];
  if (market === 'crypto') { const date = parts(time, 'UTC').date, start = Date.parse(`${date}T00:00:00Z`) / 1000; return { date, ranges: [{ start, end: start + 86400 }] }; }
  if (market === 'commodity') {
    const p = parts(time, zone), date = p.minute >= 1080 ? addDays(p.date, 1) : p.date;
    return { date, ranges: [{ start: localEpoch(addDays(date, -1), 1080, zone), end: localEpoch(date, 1020, zone) }] };
  }
  const date = parts(time, zone).date;
  const segments = equitySessionOn(market, date).segments;
  return { date, ranges: segments.map(s => ({ start: localEpoch(date, s.start, zone), end: localEpoch(date, s.end, zone) })) };
}

/** Build the 分时 view from 1-minute bars (any order) and daily bars (for the prior close). */
export function buildIntraday(market: Market, minutes: readonly Candle[], daily: readonly Candle[]): Intraday | null {
  const bars = [...minutes].filter(c => Number.isFinite(c.close) && c.close > 0).sort((a, b) => a.time - b.time);
  const last = bars.at(-1);
  if (!last) return null;
  const { date, ranges } = sessionRanges(market, last.time);
  if (!ranges.length) return null;
  const total = ranges.reduce((s, r) => s + r.end - r.start, 0);
  const position = (t: number): number | null => {
    let before = 0;
    for (const r of ranges) { if (t >= r.start && t < r.end) return (before + t - r.start) / total; before += r.end - r.start; }
    return null;
  };
  const zone = ZONE[market];
  // The prior close is the last daily close before this session's trading date.
  const dayKey = (t: number) => market === 'crypto' ? parts(t, 'UTC').date : parts(t, zone).date;
  const priorBar = [...daily].sort((a, b) => a.time - b.time).filter(c => dayKey(c.time) < date && Number.isFinite(c.close) && c.close > 0).at(-1);
  const prevClose = priorBar?.close ?? null;
  let pv = 0, vol = 0, prior = prevClose ?? bars[0].open;
  const points: IntradayPoint[] = [];
  for (const c of bars) {
    const x = position(c.time);
    if (x === null) continue;
    const v = Number.isFinite(c.volume) && c.volume > 0 ? c.volume : 0;
    pv += ((c.high + c.low + c.close) / 3) * v; vol += v;
    points.push({ time: c.time, x, price: c.close, avg: vol > 0 ? pv / vol : null, volume: v, up: c.close >= prior });
    prior = c.close;
  }
  if (!points.length) return null;
  const prices = points.flatMap(p => p.avg === null ? [p.price] : [p.price, p.avg]);
  // Ticks: every range boundary plus whole hours; a lunch break shares one position ("11:30/13:00").
  const ticks: IntradayTick[] = [];
  const push = (x: number, label: string) => { const near = ticks.find(t => Math.abs(t.x - x) < 1e-9); if (near) { if (!near.label.split('/').includes(label)) near.label += '/' + label; } else ticks.push({ x, label }); };
  let before = 0;
  for (const r of ranges) {
    const len = r.end - r.start;
    push(before / total, hhmm(parts(r.start, zone).minute));
    const step = total > 12 * 3600 ? 4 * 3600 : 3600;
    for (let t = Math.ceil((r.start + 1) / step) * step; t < r.end; t += step) {
      const m = parts(t, zone).minute;
      if (m % 60 === 0 && (t - r.start) > len * 0.06 && (r.end - t) > len * 0.06) push((before + t - r.start) / total, hhmm(m));
    }
    before += len;
    push(before / total, hhmm(parts(r.end, zone).minute));
  }
  return {
    date, start: ranges[0].start, end: ranges.at(-1)!.end, prevClose, points, ranges,
    high: Math.max(...prices), low: Math.min(...prices), ticks: ticks.sort((a, b) => a.x - b.x), hasVolume: vol > 0,
  };
}

/** Symmetric price bounds around the prior close (so 0% sits mid-chart), with a little headroom. */
export function intradayBounds(view: Intraday): { min: number; max: number } {
  const base = view.prevClose ?? (view.high + view.low) / 2;
  const span = Math.max(view.high - base, base - view.low, base * 0.002) * 1.08;
  return { min: base - span, max: base + span };
}

/** Trading date a bar belongs to: exchange-local date; crypto by UTC day; futures sessions open at 18:00 New York. */
export function tradingDate(market: Market, time: number): string {
  if (market === 'crypto') return parts(time, 'UTC').date;
  const p = parts(time, ZONE[market]);
  return market === 'commodity' && p.minute >= 1080 ? addDays(p.date, 1) : p.date;
}

export interface DayStart { index: number; date: string }
/** The first bar of each trading day inside [start, end), judged against the bar before it (even when that one is off-screen). */
export function dayStarts(candles: readonly { time: number }[], start: number, end: number, market: Market): DayStart[] {
  const out: DayStart[] = [];
  let prior = start > 0 ? tradingDate(market, candles[start - 1].time) : '';
  for (let i = Math.max(0, start); i < Math.min(end, candles.length); i++) {
    const date = tradingDate(market, candles[i].time);
    if (date !== prior) out.push({ index: i, date });
    prior = date;
  }
  return out;
}
