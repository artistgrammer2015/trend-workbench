import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeHkSymbol, getHkCandles, hkPopular, parseTencentHkSuggest } from '../lib/hk-data.ts';
import { equitySessionOn } from '../lib/equity-calendar.ts';
import { candleAvailableAt, higherInterval } from '../lib/timeframe-context.ts';
import { normalizeSymbol, parseInterval } from '../lib/market-data.ts';
import { evaluateAjSignal } from '../lib/ajstock-signal.ts';

const respond = (body: unknown) => (async () => new Response(new TextEncoder().encode(JSON.stringify(body)))) as unknown as typeof fetch;
const hk = (s: string) => Date.parse(`${s}+08:00`) / 1000;
const chart = (granularity: string, times: number[], zone = 'Asia/Hong_Kong') => ({ chart: { result: [{ meta: { symbol: '0700.HK', dataGranularity: granularity, exchangeTimezoneName: zone },
  timestamp: times, indicators: { quote: [{ open: times.map(() => 10), high: times.map(() => 12), low: times.map(() => 9), close: times.map(() => 11), volume: times.map(() => 100) }] } }] } });

test('Hong Kong codes normalise to the four-digit Yahoo .HK form; indices have aliases', () => {
  assert.equal(normalizeHkSymbol('700'), '0700.HK');
  assert.equal(normalizeHkSymbol('00700'), '0700.HK');
  assert.equal(normalizeHkSymbol('hk09988'), '9988.HK');
  assert.equal(normalizeHkSymbol('0388.hk'), '0388.HK');
  assert.equal(normalizeHkSymbol('HSI'), '^HSI');
  assert.equal(normalizeHkSymbol('.HSTECH'), 'HSTECH.HK');
  assert.equal(normalizeHkSymbol('^HSTECH'), 'HSTECH.HK');
  assert.equal(normalizeHkSymbol('HSCEI'), '^HSCE');
  assert.equal(normalizeSymbol('hk', '恒生科技'), 'HSTECH.HK');
  assert.throws(() => normalizeHkSymbol('AAPL'));
  assert.throws(() => normalizeHkSymbol('0'));
  assert.throws(() => parseInterval('4h', 'hk'));
});

test('Hong Kong presets answer Chinese names, pinyin and bare codes', () => {
  assert.equal(hkPopular('恒生科技')[0].symbol, 'HSTECH.HK');
  assert.equal(hkPopular('腾讯')[0].symbol, '0700.HK');
  assert.equal(hkPopular('阿里')[0].symbol, '9988.HK');
  assert.equal(hkPopular('港交所')[0].symbol, '0388.HK');
  assert.equal(hkPopular('jd')[0].symbol, '9618.HK');
  assert.equal(hkPopular('700')[0].symbol, '0700.HK');
  assert.equal(hkPopular('美团')[0].name, '美团-W');
  assert.equal(hkPopular('^HSI')[0].exchange, '恒生指数');
  assert.equal(hkPopular('0700')[0].currency, 'HKD');
});

test('Tencent HK suggestions keep listings and known indices, drop warrants and RMB counters', () => {
  const text = 'v_hint="hk~00700~\\u817e\\u8baf\\u63a7\\u80a1~txkg~GP^hk~80700~\\u817e\\u8baf\\u63a7\\u80a1r~txkgr~GP^hk~13005~\\u817e\\u8baf\\u6cd5\\u5174~x~QZ^hk~HSI~\\u6052\\u751f\\u6307\\u6570~hszs~ZS^hk~01698~\\u817e\\u8baf\\u97f3\\u4e50~txyl~GP"';
  const rows = parseTencentHkSuggest(text);
  assert.deepEqual(rows.map(r => r.symbol), ['0700.HK', '^HSI', '1698.HK']);
  assert.equal(rows[0].name, '腾讯控股');
  assert.equal(rows[2].name, '腾讯音乐');
});

test('HKEX calendar has the 12:00–13:00 lunch break and the 16:00 close', () => {
  assert.deepEqual(equitySessionOn('hk', '2026-12-09'), { status: 'open', segments: [{ start: 570, end: 720 }, { start: 780, end: 960 }] });
  assert.equal(equitySessionOn('hk', '2026-12-25').status, 'closed');
  assert.equal(candleAvailableAt({ time: hk('2026-12-09T09:30:00') }, 'hk', '1d'), hk('2026-12-09T16:00:00') + 1200);
  assert.equal(higherInterval('hk', '1h'), '1d');
});

test('Yahoo Hong Kong hourly bars align to 09:30 and keep the 12:30 bar that carries 13:00–13:30 trades', async () => {
  const times = ['09:30', '10:30', '11:30', '12:30', '13:30', '14:30', '15:30', '16:00'].map(t => hk(`2026-12-08T${t}:00`));
  const data = await getHkCandles('0700.HK', '1h', 100, respond(chart('1h', times)), Date.parse('2026-12-09T12:00:00+08:00'));
  assert.deepEqual(data.candles.map(c => c.time), times.slice(0, 7));
  assert.equal(data.instrument.name, '腾讯控股');
  assert.equal(data.instrument.currency, 'HKD');
  assert.match(data.adjustment, /按拆股调整/);
});

test('Hong Kong rejects a Yahoo symbol from another exchange and aggregates weeks from daily bars', async () => {
  await assert.rejects(getHkCandles('0700.HK', '1d', 100, respond(chart('1d', [hk('2026-12-08T09:30:00')], 'Asia/Tokyo'))), /不属于所选港股市场/);
  const days = ['2026-11-27', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07'].map(d => hk(`${d}T09:30:00`));
  const weekly = await getHkCandles('0700.HK', '1w', 100, respond(chart('1d', days)), Date.parse('2026-12-08T12:00:00+08:00'));
  assert.deepEqual(weekly.candles.map(c => c.closed), [true, false]);
  assert.equal(weekly.candles[0].volume, 500);
});

test('AJStock evaluates Hong Kong stocks with the core rules only', () => {
  const candles = Array.from({ length: 260 }, (_, i) => ({ time: hk('2026-01-01T09:30:00') + i * 86400, open: 100 + i * 0.1, high: 101 + i * 0.1, low: 99 + i * 0.1, close: 100.5 + i * 0.1, volume: 1e6, closed: true }));
  const result = evaluateAjSignal(candles, { market: 'hk', symbol: '0700.HK', name: '腾讯控股' });
  assert.notEqual(result.status, 'unsupported');
  assert.ok(result.notes.some(n => n.startsWith('港股不适用')));
});

test('An HK index without Yahoo daily history falls back to Tencent daily points with one adjustment label', async () => {
  const days = Array.from({ length: 260 }, (_, i) => new Date(Date.parse('2025-12-01T00:00:00Z') + i * 86400000).toISOString().slice(0, 10));
  const fetcher = (async (input: string | URL) => {
    const url = String(input);
    if (url.includes('gtimg')) return new Response(JSON.stringify({ code: 0, data: { hkHSTECH: { day: days.map(d => [d, '10', '11', '12', '9', '100']) } } }));
    const intraday = !url.includes('interval=1d');
    return new Response(JSON.stringify(chart(intraday ? '1h' : '1d', [hk(intraday ? '2026-12-08T10:30:00' : '2026-12-08T09:30:00')])));
  }) as unknown as typeof fetch;
  const nowMs = Date.parse('2026-12-09T20:00:00+08:00');
  const daily = await getHkCandles('HSTECH.HK', '1d', 300, fetcher, nowMs);
  assert.match(daily.source, /腾讯/);
  assert.ok(daily.candles.length > 100);
  const hourly = await getHkCandles('HSTECH.HK', '1h', 300, fetcher, nowMs);
  assert.match(hourly.source, /Yahoo/);
  assert.equal(hourly.adjustment, daily.adjustment);
});
