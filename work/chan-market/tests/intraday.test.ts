import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIntraday, intradayBounds, localEpoch, sessionRanges } from '../lib/intraday.ts';

const sh = (s: string) => Date.parse(`${s}+08:00`) / 1000;
const bar = (time: number, close: number, volume = 100) => ({ time, open: close, high: close + 0.5, low: close - 0.5, close, volume, closed: true });

test('A-share session squeezes out the lunch break and labels it 11:30/13:00', () => {
  const minutes = [bar(sh('2026-12-09T09:30:00'), 10), bar(sh('2026-12-09T11:29:00'), 10.5), bar(sh('2026-12-09T13:00:00'), 10.2), bar(sh('2026-12-09T12:10:00'), 99), bar(sh('2026-12-09T14:59:00'), 10.8)];
  const daily = [bar(sh('2026-12-07T09:30:00'), 9.5), bar(sh('2026-12-08T09:30:00'), 10), bar(sh('2026-12-09T09:30:00'), 10.8)];
  const v = buildIntraday('cn', minutes, daily)!;
  assert.equal(v.date, '2026-12-09');
  assert.equal(v.prevClose, 10);
  assert.deepEqual(v.points.map(p => p.price), [10, 10.5, 10.2, 10.8]);
  assert.equal(v.points[0].x, 0);
  assert.equal(v.points[2].x, 0.5); // 13:00 sits right after 11:30, halfway through the 240-minute day
  assert.deepEqual(v.ticks.map(t => t.label), ['09:30', '10:00', '11:00', '11:30/13:00', '14:00', '15:00']);
  assert.ok(Math.abs(v.points[1].avg! - 10.25) < 1e-9);
  assert.deepEqual(v.points.map(p => p.up), [true, true, false, true]);
  const b = intradayBounds(v);
  assert.ok(Math.abs((b.max + b.min) / 2 - 10) < 1e-9 && b.max > v.high);
});

test('sessions: US uses New York time, crypto the UTC day, futures 18:00–17:00 New York', () => {
  const us = sessionRanges('us', Date.parse('2026-12-09T15:00:00Z') / 1000);
  assert.deepEqual(us.ranges, [{ start: Date.parse('2026-12-09T14:30:00Z') / 1000, end: Date.parse('2026-12-09T21:00:00Z') / 1000 }]);
  const crypto = sessionRanges('crypto', Date.parse('2026-12-09T23:59:00Z') / 1000);
  assert.deepEqual([crypto.date, crypto.ranges[0].end - crypto.ranges[0].start], ['2026-12-09', 86400]);
  const evening = sessionRanges('commodity', Date.parse('2026-12-09T23:30:00Z') / 1000); // 18:30 New York
  assert.equal(evening.date, '2026-12-10');
  assert.deepEqual(evening.ranges, [{ start: Date.parse('2026-12-09T23:00:00Z') / 1000, end: Date.parse('2026-12-10T22:00:00Z') / 1000 }]);
  assert.equal(localEpoch('2026-07-01', 570, 'America/New_York'), Date.parse('2026-07-01T13:30:00Z') / 1000);
  assert.deepEqual(sessionRanges('hk', sh('2026-12-25T10:00:00')).ranges, []);
});

test('no prior daily close still draws, without a baseline; an index without volume has no average', () => {
  const v = buildIntraday('hk', [bar(sh('2026-12-09T09:30:00'), 100, 0), bar(sh('2026-12-09T09:31:00'), 101, 0)], [])!;
  assert.equal(v.prevClose, null);
  assert.equal(v.hasVolume, false);
  assert.ok(v.points.every(p => p.avg === null));
  assert.equal(buildIntraday('cn', [], []), null);
});

test('first bar of each trading day: exchange date, UTC for crypto, 18:00 New York for futures', async () => {
  const { dayStarts, tradingDate } = await import('../lib/intraday.ts');
  const h = (s: string) => Date.parse(s) / 1000;
  // A-share hourly bars over two days; the view starts mid-day 1 so its first visible bar is not a day start.
  const cn = ['2026-12-08T10:30:00+08:00', '2026-12-08T14:00:00+08:00', '2026-12-09T10:30:00+08:00', '2026-12-09T11:30:00+08:00', '2026-12-10T10:30:00+08:00'].map(s => ({ time: h(s) }));
  assert.deepEqual(dayStarts(cn, 1, 5, 'cn'), [{ index: 2, date: '2026-12-09' }, { index: 4, date: '2026-12-10' }]);
  assert.deepEqual(dayStarts(cn, 0, 2, 'cn'), [{ index: 0, date: '2026-12-08' }]);
  // US 4h bars that cross UTC midnight stay on one New York date.
  assert.equal(tradingDate('us', h('2026-12-09T20:00:00Z')), '2026-12-09');
  assert.equal(tradingDate('crypto', h('2026-12-09T23:59:00Z')), '2026-12-09');
  assert.equal(tradingDate('commodity', h('2026-12-09T23:00:00Z')), '2026-12-10'); // 18:00 New York opens the next session
  assert.equal(tradingDate('commodity', h('2026-12-09T22:59:00Z')), '2026-12-09');
});
