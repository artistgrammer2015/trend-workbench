import test from 'node:test';
import assert from 'node:assert/strict';
import { getTgbPopularity, parsePopularity, resetPopularityCache, tgbSymbol } from '../lib/tgb-popularity.ts';

const row = (rank: number, code = `sz00${String(2000 + rank).padStart(4, '0')}`) => ({ fullCode: code, stockName: `股${rank}`, ranking: rank, continuenum: rank % 3,
  gnList: [{ gnName: '华为昇腾' }, { gnName: '稳定币' }, { gnName: 'A' }, { gnName: 'B' }], popularValue: 200 - rank, reason: ` 理由${rank} `, linkingBoard: rank === 1 ? '4连板' : '' });

test('tgbSymbol maps sh/sz/bj codes and rejects others', () => {
  assert.deepEqual(tgbSymbol('sz002685'), { symbol: '002685.SZ', exchange: '深交所' });
  assert.deepEqual(tgbSymbol('sh600839'), { symbol: '600839.SH', exchange: '上交所' });
  assert.deepEqual(tgbSymbol('bj830799'), { symbol: '830799.BJ', exchange: '北交所' });
  assert.equal(tgbSymbol('hk00700'), null);
});

test('parsePopularity keeps the top 10 in rank order with trimmed fields', () => {
  const items = parsePopularity({ status: true, dto: [row(12), ...Array.from({ length: 11 }, (_, i) => row(11 - i)), { fullCode: 'xx', stockName: 'bad' }] });
  assert.equal(items.length, 10);
  assert.deepEqual(items.map(s => s.rank), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(items[0].board, '4连板');
  assert.equal(items[0].reason, '理由1');
  assert.deepEqual(items[0].concepts, ['华为昇腾', '稳定币', 'A']);
  assert.throws(() => parsePopularity({ status: false, errorMessage: '系统繁忙' }), /系统繁忙/);
});

test('getTgbPopularity caches for two minutes and falls back to the cached board', async () => {
  resetPopularityCache();
  let calls = 0, fail = false;
  const fetcher = (async () => { calls++; if (fail) throw new Error('down'); return new Response(JSON.stringify({ status: true, dto: [row(1)] })); }) as typeof fetch;
  const now = Date.UTC(2026, 11, 10, 3);
  assert.equal((await getTgbPopularity(fetcher, now)).items[0].symbol, '002001.SZ');
  await getTgbPopularity(fetcher, now + 60_000);
  assert.equal(calls, 1);
  fail = true;
  assert.equal((await getTgbPopularity(fetcher, now + 5 * 60_000)).stale, true);
});
