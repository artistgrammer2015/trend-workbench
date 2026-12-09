import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeJpSymbol, getJpCandles, aggregateJpCalendar, jpPopular } from '../lib/jp-data.ts';
import { equitySessionOn } from '../lib/equity-calendar.ts';
import { candleAvailableAt, higherInterval } from '../lib/timeframe-context.ts';
import { parseInterval } from '../lib/market-data.ts';

const respond = (body: unknown) => (async () => new Response(new TextEncoder().encode(JSON.stringify(body)))) as unknown as typeof fetch;
const tokyo = (s: string) => Date.parse(`${s}+09:00`) / 1000;
const chart = (granularity: string, times: number[]) => ({ chart: { result: [{ meta: { symbol: '7203.T', dataGranularity: granularity, exchangeTimezoneName: 'Asia/Tokyo' },
  timestamp: times, indicators: { quote: [{ open: times.map(() => 10), high: times.map(() => 12), low: times.map(() => 9), close: times.map(() => 11), volume: times.map(() => 100) }] } }] } });

test('Japanese symbols normalise to the Tokyo .T suffix', () => {
  assert.equal(normalizeJpSymbol('7203'), '7203.T');
  assert.equal(normalizeJpSymbol('6758.t'), '6758.T');
  assert.equal(normalizeJpSymbol('130A'), '130A.T');
  assert.throws(() => normalizeJpSymbol('AAPL'));
  assert.throws(() => parseInterval('4h', 'jp'));
});

test('TSE calendar has the lunch break and the 15:30 close', () => {
  assert.deepEqual(equitySessionOn('jp', '2026-12-09'), { status: 'open', segments: [{ start: 540, end: 690 }, { start: 750, end: 930 }] });
  assert.equal(equitySessionOn('jp', '2027-01-01').status, 'closed');
  assert.equal(candleAvailableAt({ time: tokyo('2026-12-09T09:00:00') }, 'jp', '1d'), tokyo('2026-12-09T15:30:00') + 1200);
  assert.equal(higherInterval('jp', '1h'), '1d');
});

test('Yahoo Tokyo hourly bars keep the clock-hour 12:00 bar and drop the 15:30 auction print', async () => {
  const times = ['09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '15:30'].map(t => tokyo(`2026-12-08T${t}:00`));
  const data = await getJpCandles('7203.T', '1h', 100, respond(chart('1h', times)), Date.parse('2026-12-09T12:00:00+09:00'));
  assert.equal(data.candles.length, 7);
  assert.equal(data.instrument.name, '丰田汽车');
  assert.equal(data.instrument.currency, 'JPY');
  assert.ok(data.candles.every(c => c.closed));
});

test('weekly candles aggregate Tokyo daily bars and drop the first partial week', () => {
  const days = ['2026-11-27', '2026-11-30', '2026-12-01', '2026-12-07', '2026-12-08'].map((d, i) => ({ time: tokyo(`${d}T09:00:00`), open: 10 + i, high: 20 + i, low: 5 + i, close: 11 + i, volume: 1 }));
  const weeks = aggregateJpCalendar(days, '1w', tokyo('2026-12-09T12:00:00'));
  assert.equal(weeks.length, 2);
  assert.deepEqual([weeks[0].open, weeks[0].high, weeks[0].close, weeks[0].volume, weeks[0].closed], [11, 22, 13, 2, true]);
  assert.equal(weeks[1].closed, false);
});

test('popular Japanese listings match Chinese, Japanese and English names', () => {
  assert.equal(jpPopular('丰田')[0].symbol, '7203.T');
  assert.equal(jpPopular('ソニー')[0].symbol, '6758.T');
  assert.equal(jpPopular('uniqlo')[0].symbol, '9983.T');
});

test('Nikkei indices resolve from common aliases and are preset', () => {
  for (const alias of ['.N225', 'N225', '^N225', 'nikkei225']) assert.equal(normalizeJpSymbol(alias), '^N225');
  assert.equal(normalizeJpSymbol('.N500'), '^N500');
  assert.equal(jpPopular('.N225')[0].symbol, '^N225');
  assert.equal(jpPopular('日经225')[0].symbol, '^N225');
  assert.equal(jpPopular('topix')[0].symbol, '1306.T');
  assert.equal(jpPopular('')[0].exchange, '日经指数');
});
