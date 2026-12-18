import test from 'node:test';
import assert from 'node:assert/strict';
import { SOX_PAIRS, summarizeSox, type SoxQuote } from '../lib/sox-stocks.ts';
import { parseSoxSeed, parseSoxTick, soxStreamUrl, subscribeSoxTickers } from '../lib/sox-stream.ts';

const q = (price: number, open: number, at = 1000): SoxQuote => ({ price, open, at });
// pair helper: ticker -> Binance pair used by SOX_STOCKS
const P: Record<string, string> = { NVDA: 'NVDABUSDT', AVGO: 'AVGOBUSDT', TSM: 'TSMBUSDT', AMD: 'AMDBUSDT', INTC: 'INTCBUSDT' };

test('summarizeSox benchmarks against NVDA: opposite, diverging, aligned, nodata', () => {
  const quotes = new Map<string, SoxQuote>([
    [P.NVDA, q(102, 100)],   // +2.0%  benchmark
    [P.AVGO, q(99, 100)],    // -1.0%  opposite direction
    [P.TSM, q(104.5, 100)],  // +4.5%  same dir, gap 2.5pt -> diverging
    [P.AMD, q(102.4, 100)],  // +2.4%  gap 0.4pt -> aligned
    // INTC: no quote -> nodata
  ]);
  const s = summarizeSox(quotes, 2000);
  const by = Object.fromEntries(s.rows.map(r => [r.ticker, r]));
  assert.equal(by.NVDA.status, 'benchmark');
  assert.equal(by.AVGO.status, 'opposite');
  assert.equal(by.TSM.status, 'diverging');
  assert.equal(by.AMD.status, 'aligned');
  assert.equal(by.INTC.status, 'nodata');
  assert.equal(by.INTC.pct, null);
  assert.ok(Math.abs(by.AVGO.relToNvda! - (-3)) < 1e-9); // -1.0 - 2.0
  // divergers: opposite + diverging, sorted by |rel| desc (AVGO 3 > TSM 2.5)
  assert.deepEqual(s.divergers.map(r => r.ticker), ['AVGO', 'TSM']);
  assert.equal(s.nvdaPct!.toFixed(2), '2.00');
});

test('reference ETFs are reported with pct but never scored as diverging/opposite', () => {
  const quotes = new Map<string, SoxQuote>([
    ['NVDABUSDT', q(102, 100)],   // +2%
    ['SOXXBUSDT', q(102, 100)],   // index +2%
    ['SOXLBUSDT', q(106, 100)],   // 3x bull +6%
    ['SOXSBUSDT', q(94, 100)],    // 3x bear -6% (inverse)
  ]);
  const s = summarizeSox(quotes, 1000);
  const soxRefs = s.refs.filter(r => ['SOXX', 'SOXL', 'SOXS'].includes(r.ticker));
  assert.deepEqual(soxRefs.map(r => [r.ticker, r.pct]), [['SOXX', 2], ['SOXL', 6], ['SOXS', -6]]);
  // none of the index/leveraged ETFs (Nasdaq or SOX) may appear in the divergence list
  assert.ok(!s.divergers.some(r => ['QQQ', 'TQQQ', 'SQQQ', 'SOXX', 'SOXL', 'SOXS'].includes(r.ticker)));
  assert.ok(SOX_PAIRS.includes('SQQQBUSDT') && SOX_PAIRS.includes('SOXSBUSDT'));
});

test('tiny moves count as flat, so noise is not read as opposite', () => {
  const quotes = new Map<string, SoxQuote>([
    [P.NVDA, q(100.05, 100)], // +0.05% < MIN_MOVE -> flat
    [P.AVGO, q(99.95, 100)],  // -0.05% < MIN_MOVE -> flat, not opposite
  ]);
  const s = summarizeSox(quotes, 1000);
  assert.equal(s.rows.find(r => r.ticker === 'AVGO')!.status, 'aligned');
  assert.equal(s.upCount, 0);
  assert.equal(s.downCount, 0);
});

test('breadth and average reflect only quoted stocks', () => {
  const quotes = new Map<string, SoxQuote>([[P.NVDA, q(103, 100)], [P.AVGO, q(98, 100)]]);
  const s = summarizeSox(quotes, 1000);
  assert.equal(s.upCount, 1);
  assert.equal(s.downCount, 1);
  assert.equal(s.avgPct!.toFixed(2), '0.50'); // (+3 -2)/2
});

test('parseSoxTick handles combined and raw frames, rejects bad data', () => {
  assert.deepEqual(parseSoxTick({ stream: 'nvdabusdt@miniTicker', data: { s: 'NVDABUSDT', c: '134.5', o: '130', h: '135', l: '129', q: '5000' } }, 7),
    { pair: 'NVDABUSDT', quote: { price: 134.5, open: 130, at: 7, high: 135, low: 129, quoteVolume: 5000 } });
  assert.deepEqual(parseSoxTick({ s: 'AMDBUSDT', c: '100', o: '90' }, 3), { pair: 'AMDBUSDT', quote: { price: 100, open: 90, at: 3 } });
  assert.equal(parseSoxTick({ data: { s: 'X', c: '0', o: '1' } }, 1), null);
  assert.equal(parseSoxTick({ data: { c: '1', o: '1' } }, 1), null);
  assert.equal(parseSoxTick('nope', 1), null);
});

test('parseSoxSeed maps 24hr ticker rows and skips invalid ones', () => {
  const seed = parseSoxSeed([
    { symbol: 'NVDABUSDT', lastPrice: '134.5', openPrice: '130', highPrice: '135', lowPrice: '129', quoteVolume: '9' },
    { symbol: 'AMDBUSDT', lastPrice: '0', openPrice: '90' },
    { lastPrice: '1', openPrice: '1' },
  ], 5);
  assert.equal(seed.size, 1);
  assert.deepEqual(seed.get('NVDABUSDT'), { price: 134.5, open: 130, at: 5, high: 135, low: 129, quoteVolume: 9 });
});

test('soxStreamUrl builds a combined miniTicker stream', () => {
  assert.equal(soxStreamUrl(['NVDABUSDT', 'AMDBUSDT']), 'wss://data-stream.binance.vision/stream?streams=nvdabusdt@miniTicker/amdbusdt@miniTicker');
});

test('subscribeSoxTickers reports status and forwards quotes; unsubscribe closes', () => {
  const sockets: FakeSocket[] = [];
  class FakeSocket { url: string; onopen: (() => void) | null = null; onmessage: ((e: unknown) => void) | null = null; onerror: (() => void) | null = null; onclose: (() => void) | null = null; closed = false;
    constructor(url: string) { this.url = url; sockets.push(this); }
    close() { this.closed = true; } }
  const statuses: string[] = []; const quotes: string[] = [];
  const unsub = subscribeSoxTickers(['NVDABUSDT'], {
    onStatus: s => statuses.push(s), onQuote: pair => quotes.push(pair),
  }, url => new FakeSocket(url) as unknown as WebSocket, () => 42);
  assert.deepEqual(statuses, ['connecting']);
  sockets[0].onopen!();
  assert.equal(statuses.at(-1), 'live');
  sockets[0].onmessage!({ data: JSON.stringify({ data: { s: 'NVDABUSDT', c: '10', o: '9' } }) });
  assert.deepEqual(quotes, ['NVDABUSDT']);
  unsub();
  assert.equal(sockets[0].closed, true);
});
