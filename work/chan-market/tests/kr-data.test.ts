import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeKrSymbol, parseNaverChart, naverKrCandles, yahooKrCandles, krPopular } from '../lib/kr-data.ts';
import { equitySessionOn, equityExchangeClock } from '../lib/equity-calendar.ts';
import { candleAvailableAt } from '../lib/timeframe-context.ts';
import { normalizeSymbol, parseInterval } from '../lib/market-data.ts';

const xml = `<?xml version="1.0" encoding="EUC-KR" ?><protocol><chartdata symbol="000660" name="SK" count="3" timeframe="day" precision="0" origintime="19961226">
<item data="20261207|1280000|1285000|1207000|1227000|3073966" />
<item data="20261208|1190000|1273000|1185000|1261000|3214110" />
<item data="20261209|1238000|1255000|1231000|1241000|1308118" />
</chartdata></protocol>`;
const respond = (body: string) => (async () => new Response(new TextEncoder().encode(body))) as unknown as typeof fetch;

test('Korean symbols normalise to Yahoo-style board suffixes', () => {
  assert.equal(normalizeKrSymbol('000660'), '000660.KS');
  assert.equal(normalizeKrSymbol('247540.kq'), '247540.KQ');
  assert.equal(normalizeKrSymbol('KQ247540'), '247540.KQ');
  assert.equal(normalizeKrSymbol('A005930'), '005930.KS');
  assert.equal(normalizeSymbol('kr', '005930'), '005930.KS');
  assert.throws(() => normalizeKrSymbol('AAPL'));
  assert.throws(() => normalizeKrSymbol('KS000660.KQ'));
});

test('Korean market offers no 4H interval', () => {
  assert.equal(parseInterval('1d', 'kr'), '1d');
  assert.throws(() => parseInterval('4h', 'kr'));
});

test('KRX calendar: regular 09:00–15:30 session, weekends and year-end closed', () => {
  assert.deepEqual(equitySessionOn('kr', '2026-12-09'), { status: 'open', segments: [{ start: 540, end: 930 }] });
  assert.equal(equitySessionOn('kr', '2026-12-12').status, 'closed');
  assert.equal(equitySessionOn('kr', '2026-12-31').status, 'closed');
  assert.equal(equityExchangeClock('kr', Date.parse('2026-12-09T00:00:00Z') / 1000).minute, 540);
});

test('a Korean daily bar becomes available after the 15:30 KST close plus delay', () => {
  const open = Date.parse('2026-12-09T09:00:00+09:00') / 1000;
  assert.equal(candleAvailableAt({ time: open }, 'kr', '1d'), Date.parse('2026-12-09T15:30:00+09:00') / 1000 + 1200);
});

test('Naver chart XML parses into Seoul-stamped OHLCV with closed flags', async () => {
  assert.equal(parseNaverChart(xml).rows.length, 3);
  const now = Date.parse('2026-12-09T13:00:00+09:00');
  const data = await naverKrCandles('000660.KS', '1d', 100, respond(xml), now);
  assert.equal(data.instrument.id, 'kr:000660.KS');
  assert.equal(data.instrument.currency, 'KRW');
  assert.equal(data.candles[0].time, Date.parse('2026-12-07T09:00:00+09:00') / 1000);
  assert.deepEqual(data.candles.map(c => c.closed), [true, true, false]);
  assert.equal(data.candles[2].close, 1241000);
});

test('Yahoo Korean minute bars keep the regular session and drop the closing-auction print', async () => {
  const base = Date.parse('2026-12-08T15:15:00+09:00') / 1000;
  const body = JSON.stringify({ chart: { result: [{ meta: { symbol: '000660.KS', dataGranularity: '5m', exchangeTimezoneName: 'Asia/Seoul', fullExchangeName: 'KSE' },
    timestamp: [base, base + 300, base + 900],
    indicators: { quote: [{ open: [10, 11, 12], high: [11, 12, 13], low: [9, 10, 11], close: [11, 12, 12], volume: [5, 6, 7] }] } }] } });
  const data = await yahooKrCandles('000660.KS', '5m', 100, respond(body), Date.parse('2026-12-09T13:00:00+09:00'));
  assert.deepEqual(data.candles.map(c => c.time), [base, base + 300]);
  assert.equal(data.instrument.name, 'SK海力士');
  const wrong = JSON.stringify({ chart: { result: [{ meta: { exchangeTimezoneName: 'America/New_York' }, timestamp: [], indicators: { quote: [{ open: [], high: [], low: [], close: [], volume: [] }] } }] } });
  await assert.rejects(yahooKrCandles('000660.KS', '5m', 100, respond(wrong)));
});

test('popular Korean listings match Chinese, Korean and English names', () => {
  assert.equal(krPopular('三星')[0].symbol, '005930.KS');
  assert.equal(krPopular('하이닉스')[0].symbol, '000660.KS');
  assert.equal(krPopular('ecopro')[0].exchange, 'KOSDAQ');
});

test('Korean indices resolve to Yahoo symbols and Naver index codes', async () => {
  const { naverKrCode } = await import('../lib/kr-data.ts');
  for (const alias of ['.KOSPI', 'KOSPI', '^KS11', 'ks11']) assert.equal(normalizeKrSymbol(alias), '^KS11');
  assert.equal(normalizeKrSymbol('KOSDAQ'), '^KQ11');
  assert.equal(normalizeKrSymbol('KOSPI200'), '^KS200');
  assert.equal(normalizeKrSymbol('000660.KOSPI'), '000660.KS');
  assert.equal(naverKrCode('^KS200'), 'KPI200');
  assert.equal(naverKrCode('005930.KS'), '005930');
  assert.equal(krPopular('.KOSPI')[0].symbol, '^KS11');
  assert.equal(krPopular('kosdaq')[0].symbol, '^KQ11');
});

test('A-share and US index aliases resolve and appear in presets', async () => {
  const { searchInstruments } = await import('../lib/market-data.ts');
  for (const [alias, symbol] of [['.INX', '^GSPC'], ['SPX', '^GSPC'], ['.IXIC', '^IXIC'], ['.DJI', '^DJI'], ['VIX', '^VIX'], ['^NDX', '^NDX'], ['QQQ', 'QQQ']])
    assert.equal(normalizeSymbol('us', alias), symbol);
  assert.equal(normalizeSymbol('cn', '000001.SH'), '000001.SH');
  const empty = await searchInstruments('cn', '');
  assert.equal(empty.results[0].symbol, '000001.SH');
});
