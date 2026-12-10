import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeWatchlists,moveInstrument,parseWatchlistFile,serializeWatchlist} from '../lib/watchlist-file.ts';
import type {Instrument} from '../lib/market-types.ts';

const a:Instrument={id:'cn:600519.SH',symbol:'600519.SH',name:'贵州茅台',market:'cn',exchange:'上交所',currency:'CNY'};
const b:Instrument={id:'us:AAPL',symbol:'AAPL',name:'Apple',market:'us',exchange:'NASDAQ',currency:'USD'};
const c:Instrument={id:'commodity:GC',symbol:'GC',name:'黄金',market:'commodity',exchange:'COMEX',currency:'USD',contract:'GCG7'};

test('export round-trips, including futures contracts',()=>{
  const text=serializeWatchlist([a,b,c],new Date('2026-12-09T00:00:00Z'));
  assert.equal(JSON.parse(text).count,3);
  assert.deepEqual(parseWatchlistFile(text),[a,b,c]);
});

test('bare arrays are accepted; invalid rows are dropped; foreign files are rejected',()=>{
  assert.deepEqual(parseWatchlistFile(JSON.stringify([a,{id:1},{...b,market:'fx'}])),[a]);
  assert.throws(()=>parseWatchlistFile('not json'),/JSON/);
  assert.throws(()=>parseWatchlistFile(JSON.stringify({kind:'other',items:[a]})),/自选文件/);
  assert.throws(()=>parseWatchlistFile(JSON.stringify([{id:1}])),/没有可用/);
});

test('merge keeps order, skips duplicates and counts additions',()=>{
  const r=mergeWatchlists([a],[b,a,b,c]);
  assert.deepEqual(r.list.map(i=>i.id),[a.id,b.id,c.id]);
  assert.equal(r.added,2);
  assert.equal(r.existing,1);
  assert.equal(r.repeated,1);
});

test('the same listing is a duplicate even when the file writes its id or symbol differently',()=>{
  const wly:Instrument={id:'cn:000858.SZ',symbol:'000858.SZ',name:'五粮液',market:'cn',exchange:'深交所',currency:'CNY'};
  const r=mergeWatchlists([wly],[{...wly,id:'hand-edited'},{...wly,id:'cn:000858.sz',symbol:'000858.sz '},{...wly,id:'hk:000858.SZ',market:'hk'}]);
  assert.deepEqual(r.list.map(i=>`${i.market}:${i.symbol}`),['cn:000858.SZ','hk:000858.SZ']);
  assert.equal(r.added,1);assert.equal(r.existing,1);assert.equal(r.repeated,1);
});

test('moving keeps other markets in place and supports before/after',()=>{
  const d:Instrument={...a,id:'cn:000858.SZ',symbol:'000858.SZ',name:'五粮液'};
  const list=[a,b,d,c];
  assert.deepEqual(moveInstrument(list,d.id,a.id,'before').map(i=>i.id),[d.id,a.id,b.id,c.id]);
  assert.deepEqual(moveInstrument(list,a.id,d.id,'after').map(i=>i.id),[b.id,d.id,a.id,c.id]);
  assert.equal(moveInstrument(list,a.id,a.id,'after'),list);
  assert.equal(moveInstrument(list,'x',a.id,'after'),list);
});
