import test from 'node:test';
import assert from 'node:assert/strict';
import {barDate,dailyChange,dailyChangeDetail,formatChange,rebaseDailyChange} from '../lib/daily-change.ts';

const bar=(time:number,close:number)=>({time,open:close,high:close,low:close,close,volume:1});

test('daily change compares the latest close with the prior close',()=>{
  assert.equal(dailyChange([bar(1,100),bar(2,105)])?.toFixed(4),'5.0000');
  assert.equal(dailyChange([bar(1,100),bar(2,110),bar(3,99)])?.toFixed(4),'-10.0000');
});
test('daily change is unavailable without a usable prior close',()=>{
  assert.equal(dailyChange([]),null);
  assert.equal(dailyChange([bar(1,100)]),null);
  assert.equal(dailyChange([bar(1,0),bar(2,5)]),null);
});
test('negative commodity prices keep the sign of the move',()=>{
  assert.ok(dailyChange([bar(1,-10),bar(2,-5)])!>0);
});
test('format adds a plus sign to gains only',()=>{
  assert.equal(formatChange(1.234),'+1.23%');
  assert.equal(formatChange(-0.5),'-0.50%');
  assert.equal(formatChange(0),'0.00%');
});
test('detail names the compared bars in exchange time',()=>{
  const d=dailyChangeDetail([bar(Date.UTC(2026,11,4,14,30)/1000,345.87),bar(Date.UTC(2026,11,7,14,30)/1000,349.46)])!;
  assert.equal(d.value.toFixed(2),'1.04');
  assert.equal(barDate(d.time,'us'),'12/07');
  assert.equal(barDate(d.priorTime,'us'),'12/04');
  assert.equal(barDate(Date.UTC(2026,11,7,16,0)/1000,'cn'),'12/08');
});

test('the selected row re-bases the daily change on the chart price by trading date', async () => {
  const { rebaseDailyChange } = await import('../lib/daily-change.ts');
  const sh = (d: string) => Date.parse(`${d}T09:30:00+08:00`) / 1000;
  const daily = { value: 1, price: 101, time: sh('2026-12-09'), priorTime: sh('2026-12-08'), priorClose: 100 };
  // Same session: compare with the prior close.
  assert.deepEqual(rebaseDailyChange(daily, 102, '2026-12-09', 'cn'), { value: 2, price: 102, time: daily.time, priorTime: daily.priorTime, priorClose: 100 });
  // A new session the daily feed has not caught up with: compare with the latest daily close.
  const next = rebaseDailyChange(daily, 99.99, '2026-12-10', 'cn')!;
  assert.equal(next.priorClose, 101);
  assert.equal(Math.round(next.value * 100) / 100, -1);
  // The chart is behind the daily feed: keep the daily figure.
  assert.equal(rebaseDailyChange(daily, 50, '2026-12-08', 'cn'), null);
  assert.equal(rebaseDailyChange({ ...daily, priorClose: 0 }, 50, '2026-12-09', 'cn'), null);
});

test('rebaseDailyChange uses the fresher bar time for a new session (Monday after a Friday bar)', () => {
  const fri = Date.UTC(2026, 11, 4, 1, 30) / 1000, thu = fri - 86400, mon = Date.UTC(2026, 11, 7, 2, 0) / 1000;
  const r = rebaseDailyChange({ value: 1, price: 50, time: fri, priorTime: thu, priorClose: 49.5 }, 51, '2026-12-07', 'cn', mon)!;
  assert.equal(r.time, mon);
  assert.equal(r.priorTime, fri);
  assert.equal(r.value.toFixed(2), '2.00');
});
