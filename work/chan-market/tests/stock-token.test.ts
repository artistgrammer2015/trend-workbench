import test from 'node:test';
import assert from 'node:assert/strict';
import { stockToken } from '../lib/stock-token.ts';

test('Binance bStocks pairs map to their underlying listing; ordinary coins ending in B do not', () => {
  assert.deepEqual(stockToken({ market: 'crypto', symbol: 'NVDABUSDT' }), { base: 'NVDAB', name: 'NVIDIA', underlying: { market: 'us', symbol: 'NVDA' } });
  assert.deepEqual(stockToken({ market: 'crypto', symbol: 'QQQBUSDC' })?.underlying, { market: 'us', symbol: 'QQQ' });
  assert.deepEqual(stockToken({ market: 'crypto', symbol: 'BRKBBUSDT' })?.underlying, { market: 'us', symbol: 'BRK-B' });
  assert.deepEqual(stockToken({ market: 'crypto', symbol: 'TENCENTBUSDT' })?.underlying, { market: 'hk', symbol: '0700.HK' });
  assert.deepEqual(stockToken({ market: 'crypto', symbol: 'SKHYBUSDT' })?.underlying, { market: 'kr', symbol: '000660.KS' });
  assert.equal(stockToken({ market: 'crypto', symbol: 'ANTBUSDT' })?.underlying, null); // private company
  for (const symbol of ['BNBUSDT', 'ARBUSDT', 'SHIBUSDT', 'TRBUSDT', 'CKBUSDT', 'BTCUSDT']) assert.equal(stockToken({ market: 'crypto', symbol }), null, symbol);
  assert.equal(stockToken({ market: 'us', symbol: 'NVDABUSDT' }), null);
});
