import test from 'node:test';
import assert from 'node:assert/strict';
import { parseKlineCloses, sparkGeometry } from '../lib/sox-spark.ts';

test('parseKlineCloses takes the close (index 4) and drops bad rows', () => {
  assert.deepEqual(parseKlineCloses([
    [1, '10', '11', '9', '10.5', '100'],
    [2, '10.5', '12', '10', '11.8', '80'],
    [3, '0', '0', '0', '0', '0'],
    'bad',
  ]), [10.5, 11.8]);
  assert.deepEqual(parseKlineCloses('nope'), []);
});

test('sparkGeometry builds a path, includes the baseline in scaling, and reads up/down', () => {
  const up = sparkGeometry([10, 11, 12], 10, 100, 40);
  assert.ok(up && up.line.startsWith('M') && up.line.includes('L'));
  assert.equal(up!.up, true);
  assert.ok(up!.baseY !== null);
  const down = sparkGeometry([10, 9.5, 9], 10, 100, 40);
  assert.equal(down!.up, false);
  // baseline above all points sits at the top (y≈pad)
  const g = sparkGeometry([8, 9], 10, 100, 40, 2);
  assert.ok(g!.baseY !== null && g!.baseY <= 3);
  assert.equal(sparkGeometry([5], 5, 100, 40), null);
});
