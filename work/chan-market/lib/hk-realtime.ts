import type { Candle, Interval, MarketData } from './market-types';
import { equityExchangeClock, equitySessionOn } from './equity-calendar.ts';

/**
 * Yahoo's Hong Kong feed runs about 15 minutes behind. Tencent's public minute series for HK stocks is real-time:
 * one row per minute with the last price and cumulative volume and turnover. This fills Yahoo's delayed tail
 * (today only) from those rows. The bars it adds are approximate: built from minute last prices, they miss any
 * tick extremes inside a minute.
 */
export interface HkMinute { time: number; price: number; volume: number; amount: number }

const STEP: Partial<Record<Interval, number>> = { '1m': 1, '5m': 5, '15m': 15, '30m': 30, '1h': 60 };

/** '7709.HK' → 'hk07709'. Indexes and anything else return null. */
export function tencentHkCode(symbol: string): string | null {
  const m = /^(\d{1,5})\.HK$/.exec(symbol);
  return m ? `hk${m[1].padStart(5, '0')}` : null;
}

/** Parse Tencent `appstock/app/minute/query`. A row labelled HH:MM covers the minute ending then, except a
 * session open (09:30 and 13:00 in Hong Kong), which holds the open/auction print. */
export function parseTencentHkMinutes(payload: unknown, code: string): HkMinute[] {
  const day = (payload as { data?: Record<string, { data?: { date?: unknown; data?: unknown } }> })?.data?.[code]?.data;
  const date = String(day?.date ?? '');
  if (!/^\d{8}$/.test(date) || !Array.isArray(day?.data)) return [];
  const iso = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
  const segments = equitySessionOn('hk', iso).segments;
  const out: HkMinute[] = [];
  let lastVolume = 0, lastAmount = 0;
  for (const row of day.data) {
    const [hhmm, p, v, a] = String(row).trim().split(/\s+/);
    if (!/^\d{4}$/.test(hhmm ?? '')) continue;
    const label = Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(2));
    const price = Number(p), cumVolume = Number(v), cumAmount = Number(a);
    if (!(price > 0) || !Number.isFinite(cumVolume) || !Number.isFinite(cumAmount)) continue;
    const opens = segments.some(s => s.start === label);
    const minute = opens ? label : label - 1;
    if (!segments.some(s => minute >= s.start && minute < s.end)) { lastVolume = cumVolume; lastAmount = cumAmount; continue; }
    out.push({ time: Date.parse(`${iso}T${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}:00+08:00`) / 1000,
      price, volume: Math.max(0, cumVolume - lastVolume), amount: Math.max(0, cumAmount - lastAmount) });
    lastVolume = cumVolume; lastAmount = cumAmount;
  }
  return out;
}

/** Period start for a minute, counted from the session open like Yahoo's HK bars (lunch is not a reset). */
function bucketStart(time: number, step: number): number {
  const { date, minute } = equityExchangeClock('hk', time);
  const open = equitySessionOn('hk', date).segments[0]?.start ?? 0;
  return time - (((minute - open) % step) + step) % step * 60;
}

/**
 * Replace the bars from Yahoo's last (still forming, delayed) bar onward with bars built from real-time minutes,
 * keeping Yahoo's open/high/low for the bar it had started. Daily: refresh today's bar. Returns `data` untouched
 * when the minutes are not from the same exchange day as the latest bar, or bring nothing newer.
 */
export function fillHkRealtimeTail(data: MarketData, minutes: readonly HkMinute[], nowSec: number): MarketData {
  const last = data.candles.at(-1);
  if (!last || !minutes.length) return data;
  const day = equityExchangeClock('hk', minutes[0].time).date;
  if (equityExchangeClock('hk', last.time).date !== day || equityExchangeClock('hk', nowSec).date !== day) return data;
  const step = STEP[data.interval];
  const end = equitySessionOn('hk', day).segments.at(-1)?.end ?? 0;
  const dayClosed = equityExchangeClock('hk', nowSec).minute >= end;
  if (data.interval === '1d') {
    const high = Math.max(last.high, ...minutes.map(m => m.price)), low = Math.min(last.low, ...minutes.map(m => m.price));
    const close = minutes.at(-1)!.price;
    if (close === last.close && high === last.high && low === last.low) return data;
    const volume = minutes.reduce((s, m) => s + m.volume, 0), amount = minutes.reduce((s, m) => s + m.amount, 0);
    const bar: Candle = { ...last, high, low, close, volume: Math.max(last.volume, volume), amount, closed: dayClosed };
    return withNote({ ...data, candles: [...data.candles.slice(0, -1), bar] });
  }
  if (!step) return data;
  const fresh = minutes.filter(m => m.time >= last.time);
  if (!fresh.length || bucketStart(fresh.at(-1)!.time, step) < last.time) return data;
  const buckets = new Map<number, HkMinute[]>();
  for (const m of fresh) { const k = bucketStart(m.time, step); buckets.set(k, [...(buckets.get(k) ?? []), m]); }
  const built: Candle[] = [...buckets].sort(([a], [b]) => a - b).map(([time, rows]) => {
    const prices = rows.map(r => r.price);
    const yahoo = time === last.time ? last : null;
    const bucketEnd = time + step * 60;
    return {
      time, open: yahoo?.open ?? prices[0],
      high: Math.max(...prices, yahoo?.high ?? -Infinity), low: Math.min(...prices, yahoo?.low ?? Infinity), close: prices.at(-1)!,
      volume: rows.reduce((s, r) => s + r.volume, 0), amount: rows.reduce((s, r) => s + r.amount, 0),
      closed: dayClosed || nowSec >= bucketEnd + 60,
    };
  });
  if (built.length === 1 && built[0].close === last.close && built[0].high === last.high && built[0].low === last.low) return data;
  const kept = data.candles.slice(0, -1);
  return withNote({ ...data, candles: [...kept, ...built] });
}

function withNote(data: MarketData): MarketData {
  return { ...data, delayNotice: data.delayNotice.replace(/约延迟20分钟/, '历史约延迟20分钟，最新部分实时'),
    warnings: [...data.warnings, 'Yahoo港股行情延迟约15分钟；最新一段K线由腾讯实时分时补齐（按分钟最新价构成，可能漏掉分钟内的极值）。'] };
}

/** `code` overrides the derived stock code — HK indices pass their Tencent minute code (e.g. `hkHSTECH`). */
export async function loadTencentHkMinutes(symbol: string, fetcher: typeof fetch, code: string | null = tencentHkCode(symbol)): Promise<HkMinute[]> {
  if (!code) return [];
  const response = await fetcher(`https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=${code}`, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) return [];
  return parseTencentHkMinutes(await response.json(), code);
}

export type TencentDayRow = [string, string, string, string, string, string?];

/**
 * Yahoo sometimes returns a recent HK daily row with empty OHLC (dropped downstream), leaving a hole. Fill holes
 * among the latest days from Tencent's daily bars, but only when every day both sources have agrees on the close
 * (within 0.5%): Tencent is not split-adjusted, so any disagreement means the two series are not comparable.
 */
export function fillHkDailyGaps(data: MarketData, rows: readonly TencentDayRow[], nowSec: number, closedAt: (time: number) => boolean): MarketData {
  if (data.interval !== '1d' || !data.candles.length) return data;
  const recent = rows.filter(r => Array.isArray(r) && /^\d{4}-\d{2}-\d{2}$/.test(String(r[0]))).slice(-10);
  const byDate = new Map(data.candles.map(c => [equityExchangeClock('hk', c.time).date, c]));
  const shared = recent.filter(r => byDate.has(r[0]));
  if (!shared.length || shared.some(r => Math.abs(Number(r[2]) / byDate.get(r[0])!.close - 1) > 0.005)) return data;
  const from = shared[0][0];
  const added: MarketData['candles'] = recent.filter(r => r[0] > from && !byDate.has(r[0])).map(r => {
    const time = Date.parse(`${r[0]}T09:30:00+08:00`) / 1000;
    return { time, open: Number(r[1]), close: Number(r[2]), high: Number(r[3]), low: Number(r[4]), volume: Number(r[5]) || 0, closed: closedAt(time) };
  }).filter(c => [c.open, c.high, c.low, c.close].every(v => v > 0) && c.high >= c.low && c.time <= nowSec);
  if (!added.length) return data;
  return { ...data, candles: [...data.candles, ...added].sort((a, b) => a.time - b.time),
    warnings: [...data.warnings, `Yahoo缺少 ${added.map(c => equityExchangeClock('hk', c.time).date).join('、')} 的日K，已用腾讯日线补齐（重叠日期收盘价一致）。`] };
}

export async function loadTencentHkDaily(symbol: string, fetcher: typeof fetch): Promise<TencentDayRow[]> {
  const code = tencentHkCode(symbol);
  if (!code) return [];
  const response = await fetcher(`https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${code},day,,,12,`, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) return [];
  const day = ((await response.json()) as { data?: Record<string, { day?: unknown }> })?.data?.[code]?.day;
  return Array.isArray(day) ? day as TencentDayRow[] : [];
}
