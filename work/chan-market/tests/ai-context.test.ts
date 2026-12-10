import test from 'node:test';
import assert from 'node:assert/strict';
import { atr, dailyStats, relativeStrength, structureLevels, weeklyBars } from '../lib/ai-context.ts';

const day = (i: number) => Date.parse('2026-01-05T01:30:00Z') / 1000 + i * 86400; // Monday 09:30 Shanghai
const bars = Array.from({ length: 130 }, (_, i) => ({ time: day(i), open: 100 + i, high: 101 + i, low: 99 + i, close: 100 + i, volume: i === 129 ? 3000 : 1000 }));

test('daily stats: returns, moving averages, 52-week range, ATR and volume ratio', () => {
  const s = dailyStats(bars, 'cn')!;
  assert.equal(s.last_close, 229);
  assert.equal(s.returns_pct.d5, Number(((229 / 224 - 1) * 100).toFixed(2)));
  assert.equal(s.moving_averages.ma5, 227);
  assert.equal(s.range_52w.high, 230);
  assert.equal(s.range_52w.low, 99);
  assert.equal(s.range_52w.position_pct, Number(((229 - 99) / (230 - 99) * 100).toFixed(1)));
  assert.equal(atr(bars), 2); // gap-free +1 steps: true range = high - prior close = 2
  assert.equal(s.volume.ratio_vs_avg20, Number((3000 / 1100).toFixed(2)));
  assert.deepEqual(s.ranges.d20, { high: 230, low: 209 });
});

test('weekly bars group Monday-start weeks and report the weekly trend', () => {
  const w = weeklyBars(bars, 'cn', 5);
  assert.equal(w.weekly_bars.length, 5);
  assert.equal(w.weekly_bars[0].week_start.length, 10);
  assert.equal(w.weekly_trend.ma10w_slope, 'up');
  assert.equal(w.weekly_trend.up_weeks_of_last_10, 10);
});

test('relative strength compares returns over common dates; structure levels find the nearest support/resistance', () => {
  const index = bars.map(b => ({ ...b, close: 100 }));
  const rs = relativeStrength(bars, index, 'cn')!;
  assert.deepEqual(rs.d20, { stock_pct: Number(((229 / 209 - 1) * 100).toFixed(2)), index_pct: 0, excess_pct: Number(((229 / 209 - 1) * 100).toFixed(2)) });
  const pt = (price: number, i: number) => ({ index: i, time: day(i), price });
  const analysis = { centers: [{ startIndex: 0, endIndex: 5, low: 200, high: 220, level: 'stroke', status: 'active' }],
    strokes: [{ from: pt(200, 1), to: pt(240, 2), direction: 'up', confirmed: true, confirmedAt: 0 }, { from: pt(240, 2), to: pt(215, 3), direction: 'down', confirmed: true, confirmedAt: 0 }] } as never;
  const k = structureLevels(analysis, 229, 'cn', '1d')!;
  assert.deepEqual(k.nearest_support, { price: 220, distance_pct: Number(((220 / 229 - 1) * 100).toFixed(2)) });
  assert.equal(k.nearest_resistance!.price, 240);
  assert.deepEqual(k.recent_turning_points.map(t => t.type), ['high', 'low']);
  assert.equal(structureLevels(null, 1, 'cn', '1d'), null);
});
