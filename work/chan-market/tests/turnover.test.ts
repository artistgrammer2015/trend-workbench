import test from 'node:test';
import assert from 'node:assert/strict';
import { candleTurnover, turnoverEstimable, turnoverText } from '../lib/turnover.ts';
import { todayBarFromIntraday } from '../lib/today-bar.ts';

test('source turnover wins; otherwise volume × typical price is flagged as an estimate', () => {
  assert.deepEqual(candleTurnover({ high: 11, low: 9, close: 10, volume: 100, amount: 1234 }), { value: 1234, estimated: false });
  assert.deepEqual(candleTurnover({ high: 11, low: 9, close: 10, volume: 100 }), { value: 1000, estimated: true });
  assert.equal(candleTurnover({ high: 11, low: 9, close: 10, volume: 0 }), null);
});

test('turnover text uses 亿/万 in Chinese and B/M/K in English', () => {
  assert.equal(turnoverText(6_132_000_000, true), '61.32亿');
  assert.equal(turnoverText(52_300, true), '5.23万');
  assert.equal(turnoverText(980, true), '980');
  assert.equal(turnoverText(6_132_000_000, false), '6.13B');
});

test("today's synthesized daily bar sums minute turnover only when every bar reports it", () => {
  const day = (d: string, hm: string) => Date.parse(`${d}T${hm}:00+08:00`) / 1000;
  const daily = [{ time: day('2026-12-09', '09:30'), open: 10, high: 10, low: 10, close: 10, volume: 1 }];
  const now = day('2026-12-10', '10:00');
  const bar = (hm: string, amount?: number) => ({ time: day('2026-12-10', hm), open: 10, high: 10, low: 10, close: 10, volume: 100, ...(amount === undefined ? {} : { amount }) });
  assert.equal(todayBarFromIntraday('cn', daily, [bar('09:31', 1000), bar('09:32', 2000)], now)?.amount, 3000);
  assert.equal(todayBarFromIntraday('cn', daily, [bar('09:31', 1000), bar('09:32')], now)?.amount, undefined);
});

test('indexes and futures never get a volume × price estimate', () => {
  for (const [m, sym] of [['cn', '000001.SH'], ['cn', '399001.SZ'], ['us', '^GSPC'], ['commodity', 'GC=F']] as const) assert.equal(turnoverEstimable(m, sym), false, sym);
  for (const [m, sym] of [['cn', '000858.SZ'], ['cn', '600519.SH'], ['crypto', 'BTCUSDT']] as const) assert.equal(turnoverEstimable(m, sym), true, sym);
  assert.equal(candleTurnover({ high: 11, low: 9, close: 10, volume: 100 }, false), null);
  assert.deepEqual(candleTurnover({ high: 11, low: 9, close: 10, volume: 100, amount: 5 }, false), { value: 5, estimated: false });
});
