import test from 'node:test';
import assert from 'node:assert/strict';
import { fillHkRealtimeTail, parseTencentHkMinutes, tencentHkCode } from '../lib/hk-realtime.ts';
import type { MarketData } from '../lib/market-types';

const hk = (hm: string) => Date.parse(`2026-12-11T${hm}:00+08:00`) / 1000;
const payload = (rows: string[]) => ({ code: 0, data: { hk07709: { data: { date: '20261211', data: rows } } } });

test('Tencent HK minutes: codes, open prints, lunch rows and per-minute volume', () => {
  assert.equal(tencentHkCode('7709.HK'), 'hk07709');
  assert.equal(tencentHkCode('0700.HK'), 'hk00700');
  assert.equal(tencentHkCode('^HSI'), null);
  const m = parseTencentHkMinutes(payload(['0930 14.20 100 1000', '0931 14.08 150 1700', '1200 13.84 300 3000', '1300 13.84 300 3000', '1301 13.85 320 3300']), 'hk07709');
  assert.deepEqual(m.map(r => [r.time, r.volume, r.amount]), [[hk('09:30'), 100, 1000], [hk('09:30'), 50, 700], [hk('11:59'), 150, 1300], [hk('13:00'), 0, 0], [hk('13:00'), 20, 300]]);
});

test('index minutes (hkHSTECH) parse and complete a delayed index tail just like stocks', () => {
  const idxPayload = (rows: string[]) => ({ code: 0, data: { hkHSTECH: { data: { date: '20261211', data: rows } } } });
  const minutes = parseTencentHkMinutes(idxPayload(['0930 3550.0 100 1000', '0931 3560.9 150 1700']), 'hkHSTECH');
  assert.deepEqual(minutes.map(r => [r.time, r.price]), [[hk('09:30'), 3550.0], [hk('09:30'), 3560.9]]);
  const data: MarketData = {
    instrument: { id: 'hk:HSTECH.HK', symbol: 'HSTECH.HK', name: '恒生科技指数', market: 'hk', exchange: '恒生指数', currency: 'HKD' }, interval: '15m',
    candles: [{ time: hk('09:30'), open: 3545, high: 3552, low: 3540, close: 3548, volume: 0, closed: false }],
    source: 'Yahoo', asOf: '', delayNotice: '约延迟20分钟，非交易所直连', adjustment: 'index', warnings: [], availableIntervals: [],
  };
  const out = fillHkRealtimeTail(data, parseTencentHkMinutes(idxPayload(['0931 3560.9 150 1700', '0944 3566.0 200 2400']), 'hkHSTECH'), hk('09:44') + 90);
  assert.equal(out.candles.at(-1)!.close, 3566.0);
  assert.match(out.warnings.at(-1)!, /腾讯实时分时/);
});

const base = (interval: '15m' | '1d', candles: MarketData['candles']): MarketData => ({
  instrument: { id: 'hk:7709.HK', symbol: '7709.HK', name: 'x', market: 'hk', exchange: 'HKEX', currency: 'HKD' }, interval, candles,
  source: 'Yahoo', asOf: '', delayNotice: '约延迟20分钟，非交易所直连', adjustment: '', warnings: [], availableIntervals: [],
});

test("Yahoo's delayed 15m tail is completed from real-time minutes", () => {
  const data = base('15m', [
    { time: hk('14:00'), open: 13.7, high: 13.75, low: 13.5, close: 13.54, volume: 1, closed: true },
    { time: hk('14:15'), open: 13.54, high: 13.6, low: 13.53, close: 13.55, volume: 1, closed: false },
  ]);
  const rows = ['1416 13.55 100 1000', '1429 13.70 200 2400', '1430 13.62 260 3200', '1436 13.60 300 3700'];
  const out = fillHkRealtimeTail(data, parseTencentHkMinutes(payload(rows), 'hk07709'), hk('14:36') + 30);
  assert.deepEqual(out.candles.map(c => [c.time, c.open, c.high, c.low, c.close, c.closed]), [
    [hk('14:00'), 13.7, 13.75, 13.5, 13.54, true],
    [hk('14:15'), 13.54, 13.7, 13.53, 13.62, true],
    [hk('14:30'), 13.6, 13.6, 13.6, 13.6, false],
  ]);
  assert.match(out.warnings.at(-1)!, /腾讯实时分时/);
  assert.match(out.delayNotice, /最新部分实时/);
});

test('minutes from another day leave the data untouched; daily bars take the live close', () => {
  const data = base('15m', [{ time: hk('14:15'), open: 1, high: 1, low: 1, close: 1, volume: 1 }]);
  const old = parseTencentHkMinutes({ data: { hk07709: { data: { date: '20261210', data: ['1500 2 10 20'] } } } }, 'hk07709');
  assert.equal(fillHkRealtimeTail(data, old, hk('14:36')), data);
  const daily = base('1d', [{ time: hk('09:30'), open: 14.2, high: 14.3, low: 13.5, close: 13.56, volume: 5 }]);
  const out = fillHkRealtimeTail(daily, parseTencentHkMinutes(payload(['0930 14.2 10 100', '1436 13.48 30 400']), 'hk07709'), hk('14:37'));
  assert.deepEqual([out.candles[0].close, out.candles[0].low, out.candles[0].high, out.candles[0].volume], [13.48, 13.48, 14.3, 30]);
});

test('a hole in Yahoo HK daily bars is filled from Tencent only when overlapping closes agree', async () => {
  const { fillHkDailyGaps } = await import('../lib/hk-realtime.ts');
  const d = (iso: string) => Date.parse(`${iso}T09:30:00+08:00`) / 1000;
  const daily = base('1d', [
    { time: d('2026-12-09'), open: 15.46, high: 16.01, low: 15.2, close: 15.41, volume: 1 },
    { time: d('2026-12-11'), open: 14.2, high: 14.27, low: 13.53, close: 13.56, volume: 1 },
  ]);
  const rows: [string, string, string, string, string, string][] = [['2026-12-09', '15.46', '15.41', '16.01', '15.2', '9'], ['2026-12-10', '16.2', '16.03', '16.67', '15.8', '8'], ['2026-12-11', '14.2', '13.56', '14.27', '13.53', '7']];
  const out = fillHkDailyGaps(daily, rows, d('2026-12-11') + 3600, () => true);
  assert.deepEqual(out.candles.map(c => c.close), [15.41, 16.03, 13.56]);
  assert.match(out.warnings.at(-1)!, /2026-12-10/);
  const split = rows.map(r => [r[0], r[1], String(Number(r[2]) * 5), r[3], r[4], r[5]] as typeof r);
  assert.equal(fillHkDailyGaps(daily, split, d('2026-12-11') + 3600, () => true), daily);
});
