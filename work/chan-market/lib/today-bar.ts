import type { Candle, EquityMarket as Market } from './market-types';
import { equityExchangeClock, equitySessionOn } from './equity-calendar.ts';

/**
 * Some free daily feeds (Sina for A股) publish today's daily bar only after the close. When the latest daily bar is
 * from an earlier session and today's session has opened, build today's bar from today's minute bars, stamped at the
 * session open like the feed's own daily bars. Returns null when nothing should be appended.
 */
export function todayBarFromIntraday(market: Market, daily: readonly Candle[], intraday: readonly Candle[], now: number): Candle | null {
  const last = daily.at(-1);
  if (!last) return null;
  const { date, minute } = equityExchangeClock(market, now);
  const segments = equitySessionOn(market, date).segments;
  if (!segments.length || minute < segments[0].start) return null;
  if (equityExchangeClock(market, last.time).date >= date) return null;
  const bars = intraday.filter(c => equityExchangeClock(market, c.time).date === date && [c.open, c.high, c.low, c.close].every(Number.isFinite));
  if (!bars.length) return null;
  const offset = last.time - dayStart(market, last.time); // keep the feed's stamp convention (e.g. 09:30 local)
  const end = segments.at(-1)!.end;
  return {
    time: dayStart(market, now) + offset,
    open: bars[0].open,
    high: Math.max(...bars.map(c => c.high)),
    low: Math.min(...bars.map(c => c.low)),
    close: bars.at(-1)!.close,
    volume: bars.reduce((sum, c) => sum + (Number.isFinite(c.volume) ? c.volume : 0), 0),
    ...(bars.every(c => Number.isFinite(c.amount)) ? { amount: bars.reduce((sum, c) => sum + c.amount!, 0) } : {}),
    closed: minute >= end,
  };
}

/** Exchange-local midnight of the day containing `time`, as epoch seconds. */
function dayStart(market: Market, time: number): number {
  const { minute } = equityExchangeClock(market, time);
  return Math.floor(time / 60) * 60 - minute * 60;
}
