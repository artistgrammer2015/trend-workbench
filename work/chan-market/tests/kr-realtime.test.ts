import test from 'node:test';
import assert from 'node:assert/strict';
import { fillKrRealtimeTail, parseNaverKrMinutes } from '../lib/kr-realtime.ts';
import type { MarketData } from '../lib/market-types';

const kr = (hm: string, day = '2026-12-15') => Date.parse(`${day}T${hm}:00+09:00`) / 1000;
const row = (stamp: string, o: number, h: number, l: number, c: number, v: number) =>
  ({ localDateTime: `${stamp}00`, openPrice: o, highPrice: h, lowPrice: l, currentPrice: c, accumulatedTradingVolume: v });
const base = (interval: '1m' | '15m', candles: MarketData['candles']): MarketData => ({
  instrument: { id: 'kr:005930.KS', symbol: '005930.KS', name: 'x', market: 'kr', exchange: 'KOSPI', currency: 'KRW' }, interval, candles,
  source: 'Yahoo', asOf: '', delayNotice: '约延迟20分钟，非交易所直连', adjustment: '', warnings: [], availableIntervals: [],
});

test('Naver minutes: keeps only the latest date and drops malformed rows', () => {
  const m = parseNaverKrMinutes([row('202612141529', 1, 1, 1, 1, 5), row('202612150900', 100, 101, 99, 100, 10), { localDateTime: '202612150901', currentPrice: 0 }]);
  assert.deepEqual(m.map(r => [r.time, r.close, r.volume]), [[kr('09:00'), 100, 10]]);
});

test("today's delayed Yahoo bars are rebuilt from Naver minute OHLC", () => {
  const data = base('15m', [
    { time: kr('15:15', '2026-12-14'), open: 90, high: 92, low: 89, close: 91, volume: 1, closed: true },
    { time: kr('09:00'), open: 100, high: 105, low: 99, close: 104, volume: 30, closed: true },
    { time: kr('09:15'), open: 104, high: 104, low: 103, close: 103, volume: 5, closed: false },
  ]);
  const minutes = parseNaverKrMinutes([
    row('202612150900', 100, 103, 99, 102, 10), row('202612150914', 102, 105, 101, 104, 20),
    row('202612150915', 104, 104, 102, 103, 7), row('202612150929', 103, 106, 103, 106, 8), row('202612150930', 106, 107, 105, 105, 3),
  ]);
  const out = fillKrRealtimeTail(data, minutes, kr('09:31') + 5);
  assert.deepEqual(out.candles.map(c => [c.time, c.open, c.high, c.low, c.close, c.volume, c.closed]), [
    [kr('15:15', '2026-12-14'), 90, 92, 89, 91, 1, true],
    [kr('09:00'), 100, 105, 99, 104, 30, true],
    [kr('09:15'), 104, 106, 102, 106, 15, true],
    [kr('09:30'), 106, 107, 105, 105, 3, false],
  ]);
  assert.match(out.delayNotice, /今日实时/);
  assert.match(out.warnings.at(-1)!, /Naver/);
});

test('the closing-auction print folds into 15:29; stale or mismatched minutes leave Yahoo untouched', () => {
  const data = base('1m', [{ time: kr('15:28'), open: 100, high: 100, low: 100, close: 100, volume: 1, closed: true }]);
  const minutes = parseNaverKrMinutes([row('202612151528', 100, 100, 100, 100, 1), row('202612151529', 100, 101, 100, 101, 2), row('202612151530', 102, 102, 102, 102, 50)]);
  const out = fillKrRealtimeTail(data, minutes, kr('15:40'));
  assert.deepEqual(out.candles.map(c => [c.time, c.high, c.close, c.volume, c.closed]), [[kr('15:28'), 100, 100, 1, true], [kr('15:29'), 102, 102, 52, true]]);
  assert.equal(fillKrRealtimeTail(data, minutes, kr('09:10', '2026-12-16')), data);
  const wrong = base('1m', [{ time: kr('15:28'), open: 50, high: 50, low: 50, close: 50, volume: 1, closed: true }]);
  assert.equal(fillKrRealtimeTail(wrong, minutes, kr('15:40')), wrong);
});
