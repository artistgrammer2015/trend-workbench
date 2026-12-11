import test from 'node:test';
import assert from 'node:assert/strict';
import { todayBarFromIntraday } from '../lib/today-bar.ts';

const t = (iso: string) => Date.parse(iso) / 1000;
const bar = (time: number, o: number, h: number, l: number, c: number, v = 100) => ({ time, open: o, high: h, low: l, close: c, volume: v, closed: true });
// 2026-12-09 (Wed) and 2026-12-10 (Thu) are A股 trading days.
const daily = [bar(t('2026-12-08T09:30:00+08:00'), 50, 52, 49, 51.5), bar(t('2026-12-09T09:30:00+08:00'), 51.5, 52, 50, 50.77)];
const minutes = [
  bar(t('2026-12-09T14:59:00+08:00'), 50.8, 50.9, 50.7, 50.77),
  bar(t('2026-12-10T09:31:00+08:00'), 51, 51.6, 50.9, 51.5, 300),
  bar(t('2026-12-10T10:15:00+08:00'), 51.5, 53.2, 51.4, 53, 500),
  bar(t('2026-12-10T11:30:00+08:00'), 53, 53.1, 52.6, 52.91, 200),
];

test('builds today\'s daily bar from today\'s minutes during the lunch break', () => {
  const b = todayBarFromIntraday('cn', daily, minutes, t('2026-12-10T11:40:00+08:00'))!;
  assert.equal(b.time, t('2026-12-10T09:30:00+08:00'));
  assert.deepEqual([b.open, b.high, b.low, b.close, b.volume, b.closed], [51, 53.2, 50.9, 52.91, 1000, false]);
});

test('marks the bar closed after the session ends', () => {
  assert.equal(todayBarFromIntraday('cn', daily, minutes, t('2026-12-10T15:30:00+08:00'))!.closed, true);
});

test('appends nothing before the open, when the feed already has today, or on a holiday', () => {
  assert.equal(todayBarFromIntraday('cn', daily, minutes, t('2026-12-10T09:00:00+08:00')), null);
  assert.equal(todayBarFromIntraday('cn', [...daily, bar(t('2026-12-10T09:30:00+08:00'), 51, 53, 50, 52)], minutes, t('2026-12-10T11:40:00+08:00')), null);
  assert.equal(todayBarFromIntraday('cn', daily, minutes, t('2026-12-12T11:00:00+08:00')), null); // Saturday
  assert.equal(todayBarFromIntraday('cn', daily, minutes.slice(0, 1), t('2026-12-10T11:40:00+08:00')), null); // no minutes from today
});

test("US: today's daily bar is built from 5-minute bars after the close, stamped 09:30 New York", () => {
  const ny = (d: string, hm: string) => Date.parse(`${d}T${hm}:00-05:00`) / 1000;
  const daily = [{ time: ny('2026-12-09', '09:30'), open: 350, high: 355, low: 349, close: 352.27, volume: 1 }];
  const five = [
    { time: ny('2026-12-09', '15:55'), open: 352, high: 353, low: 351, close: 352.27, volume: 10 },
    { time: ny('2026-12-10', '09:30'), open: 351, high: 352, low: 345, close: 346, volume: 100 },
    { time: ny('2026-12-10', '15:55'), open: 341.4, high: 342, low: 340, close: 341.39, volume: 200 },
  ];
  const bar = todayBarFromIntraday('us', daily, five, ny('2026-12-10', '20:24'));
  assert.deepEqual(bar, { time: ny('2026-12-10', '09:30'), open: 351, high: 352, low: 340, close: 341.39, volume: 300, closed: true });
});
