import test from 'node:test';
import assert from 'node:assert/strict';
import {barDate,dailyChange,dailyChangeDetail,formatChange} from '../lib/daily-change.ts';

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
