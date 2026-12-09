import test from 'node:test';
import assert from 'node:assert/strict';
import { findGaps, visibleExtremes } from '../lib/chart-gaps.ts';

const bar = (low: number, high: number) => ({ time: 0, open: low, high, low, close: high, volume: 1 });

test('up and down gaps report their price edges and fill bar', () => {
  const c = [bar(10, 11), bar(12, 13), bar(12.5, 13.5), bar(10.8, 12.6), bar(9, 9.5), bar(9.2, 11)];
  const gaps = findGaps(c, 0, c.length);
  assert.deepEqual(gaps, [
    { index: 1, low: 11, high: 12, direction: 'up', filledAt: 3 },
    { index: 4, low: 9.5, high: 10.8, direction: 'down', filledAt: 5 },
  ]);
});

test('only gaps fully inside the visible window count; unfilled gaps stay open; tiny gaps are ignored', () => {
  const c = [bar(10, 11), bar(12, 13), bar(12.5, 13.5), bar(13.501, 14)];
  assert.deepEqual(findGaps(c, 1, c.length), []);
  assert.equal(findGaps(c, 0, 3)[0].filledAt, null);
});

test('visible extremes pick the highest high and lowest low in range', () => {
  const c = [bar(1, 50), bar(10, 20), bar(8, 25), bar(9, 22)];
  assert.deepEqual(visibleExtremes(c, 1, 4), { high: 2, low: 2 });
  assert.equal(visibleExtremes(c, 0, 0), null);
});
