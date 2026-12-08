import test from 'node:test';
import assert from 'node:assert/strict';
import {closeMaSeries,maPolylines} from '../lib/moving-average.ts';

const bars=(closes:number[])=>closes.map((close,i)=>({time:i,open:close,high:close,low:close,close,volume:1}));

test('close moving average waits for a full window',()=>{
  assert.deepEqual(closeMaSeries(bars([1,2,3,4,5]),3),[null,null,2,3,4]);
  assert.deepEqual(closeMaSeries(bars([1,2]),5),[null,null]);
});
test('polylines cover only the visible range and skip the warm-up gap',()=>{
  const series=closeMaSeries(bars([1,2,3,4,5,6]),3);
  assert.deepEqual(maPolylines(series,0,6,i=>i,v=>v),['2.0,2.0 3.0,3.0 4.0,4.0 5.0,5.0']);
  assert.deepEqual(maPolylines(series,4,6,i=>i,v=>v),['4.0,4.0 5.0,5.0']);
  assert.deepEqual(maPolylines(series,5,6,i=>i,v=>v),[]);
});
