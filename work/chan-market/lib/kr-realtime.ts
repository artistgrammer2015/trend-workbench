import type { Candle, Interval, MarketData } from './market-types';
import { equityExchangeClock, equitySessionOn } from './equity-calendar.ts';

/**
 * Yahoo's Korea feed runs about 20 minutes behind. Naver's public minute chart is real-time and carries a true
 * OHLC and per-minute volume for every minute of today's session (labelled by minute start, the forming minute
 * included). Today's intraday bars are rebuilt from it; earlier days stay on Yahoo.
 */
export interface KrMinute { time: number; open: number; high: number; low: number; close: number; volume: number }

const STEP: Partial<Record<Interval, number>> = { '1m': 1, '5m': 5, '15m': 15, '30m': 30, '1h': 60 };

interface NaverMinuteRow { localDateTime?: string; currentPrice?: number; openPrice?: number; highPrice?: number; lowPrice?: number; accumulatedTradingVolume?: number }

/** Rows of `api.stock.naver.com/chart/domestic/{item|index}/{code}/minute`. Only the latest trading date is kept. */
export function parseNaverKrMinutes(payload: unknown): KrMinute[] {
  if (!Array.isArray(payload)) return [];
  const rows = (payload as NaverMinuteRow[]).flatMap(r => {
    const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(String(r.localDateTime ?? ''));
    const [open, high, low, close, volume] = [r.openPrice, r.highPrice, r.lowPrice, r.currentPrice, r.accumulatedTradingVolume].map(Number);
    if (!m || ![open, high, low, close].every(v => Number.isFinite(v) && v > 0) || high < Math.max(open, close) || low > Math.min(open, close)) return [];
    const time = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+09:00`) / 1000;
    return [{ time, open, high, low, close, volume: Number.isFinite(volume) && volume > 0 ? volume : 0 }];
  }).sort((a, b) => a.time - b.time);
  const day = rows.length ? equityExchangeClock('kr', rows.at(-1)!.time).date : '';
  return rows.filter(r => equityExchangeClock('kr', r.time).date === day);
}

/** Replace today's delayed Yahoo intraday bars with bars built from Naver's real-time minutes. */
export function fillKrRealtimeTail(data: MarketData, minutes: readonly KrMinute[], nowSec: number): MarketData {
  const step = STEP[data.interval];
  const last = data.candles.at(-1);
  if (!step || !last || !minutes.length) return data;
  const day = equityExchangeClock('kr', minutes[0].time).date;
  if (equityExchangeClock('kr', nowSec).date !== day || equityExchangeClock('kr', last.time).date > day) return data;
  const segments = equitySessionOn('kr', day).segments;
  if (!segments.length) return data;
  const open = segments[0].start, end = segments.at(-1)!.end;
  const dayStart = Date.parse(`${day}T00:00:00+09:00`) / 1000;
  // The 15:30 closing-auction print belongs to the session's last minute; anything else outside the session is dropped.
  const inSession = minutes.flatMap(m => {
    const minute = equityExchangeClock('kr', m.time).minute;
    if (minute < open || minute > end) return [];
    return [minute === end ? { ...m, time: dayStart + (end - 1) * 60 } : m];
  });
  if (!inSession.length) return data;
  const bucketOf = (time: number) => {
    const minute = Math.round((time - dayStart) / 60);
    return dayStart + (open + Math.floor((minute - open) / step) * step) * 60;
  };
  // A series that starts mid-bucket cannot rebuild that bucket; start at the next full one.
  const first = inSession[0].time;
  const start = bucketOf(first) === first ? first : bucketOf(first) + step * 60;
  const buckets = new Map<number, KrMinute[]>();
  for (const m of inSession) if (m.time >= start) { const k = bucketOf(m.time); buckets.set(k, [...(buckets.get(k) ?? []), m]); }
  if (!buckets.size) return data;
  const dayClosed = equityExchangeClock('kr', nowSec).minute >= end;
  const built: Candle[] = [...buckets].sort(([a], [b]) => a - b).map(([time, rows]) => ({
    time, open: rows[0].open, high: Math.max(...rows.map(r => r.high)), low: Math.min(...rows.map(r => r.low)), close: rows.at(-1)!.close,
    volume: rows.reduce((s, r) => s + r.volume, 0), closed: dayClosed || nowSec >= time + step * 60 + 60,
  }));
  // Guard against a mismatched listing: a finished Yahoo bar that Naver also covers must agree on the close.
  const builtAt = new Map(built.map(c => [c.time, c]));
  const overlap = data.candles.filter(c => c.time >= start && c.closed !== false && builtAt.has(c.time)).at(-1);
  if (overlap && Math.abs(builtAt.get(overlap.time)!.close / overlap.close - 1) > 0.01) return data;
  const kept = data.candles.filter(c => c.time < start);
  return {
    ...data, candles: [...kept, ...built],
    delayNotice: data.delayNotice.replace(/约延迟20分钟/, '历史约延迟20分钟，今日实时'),
    warnings: [...data.warnings, 'Yahoo韩股行情延迟约20分钟；今日K线由 Naver 实时分钟OHLC构成。'],
  };
}
