import test from 'node:test';
import assert from 'node:assert/strict';
import {annualized,getStockBond,parseCsindexPerf,periodReturns,quantile,summarizeStockBond,type IndexRow,type StockBondPoint} from '../lib/stock-bond.ts';

const days=(n:number)=>Array.from({length:n},(_,i)=>`2008${String(Math.floor(i/28)+1).padStart(2,'0')}${String(i%28+1).padStart(2,'0')}`);

test('CSI payload parsing drops padding, bad rows and duplicates and sorts by date',()=>{
  const rows=parseCsindexPerf({data:[{tradeDate:'20080103',close:2,changePct:1},{tradeDate:'20080102',close:1,changePct:null},{tradeDate:'20080102',close:9},{tradeDate:'bad',close:5},{tradeDate:'20080104',close:0}]});
  assert.deepEqual(rows,[{date:'20080102',close:1,changePct:null},{date:'20080103',close:2,changePct:1}]);
  assert.throws(()=>parseCsindexPerf({code:'500'}));
});

test('both legs are rebased to 1000 on the first common day; ratio and percentile follow',()=>{
  const d=days(40);
  const equity:IndexRow[]=d.map((date,i)=>({date,close:5000*(i<20?1-i*0.02:0.62+(i-20)*0.005),changePct:0.1}));
  const bond:IndexRow[]=d.filter((_,i)=>i!==5).map((date,i)=>({date,close:1000+i,changePct:-0.02}));
  const s=summarizeStockBond([{date:'20071201',close:1,changePct:0},...equity],bond,'20080101');
  assert.equal(s.baseDate,'2008-01-01');
  assert.deepEqual(s.series[0],{date:'2008-01-01',ec:5000,bc:1000,equity:1000,bond:1000});
  assert.equal(s.series.length,39);
  assert.ok(s.ratioP20<=s.ratioMedian&&s.ratioMedian<=s.ratioP80);
  assert.equal(s.series.at(-1)!.date,s.asOf);
  const last=s.series.at(-1)!;
  assert.ok(Math.abs(s.ratio-last.equity/last.bond)<1e-3);
  assert.ok(s.percentile>0&&s.percentile<=100&&s.ratioMin<=s.ratio&&s.ratio<=s.ratioMax);
  assert.ok(s.ratioMin<=s.ratioMedian&&s.ratioMedian<=s.ratioMax);
  const ratios=s.series.map(p=>p.equity/p.bond);
  assert.equal(s.ratioMaxDate,'2008-01-01');
  assert.ok(Math.abs(s.ratioMin-Math.min(...ratios))<1e-3&&s.ratioMinDate>s.ratioMaxDate);
  assert.equal(s.equity.close,equity.at(-1)!.close);
  assert.equal(s.bond.code,'930897');
});

test('percentile does not depend on the base level of either index',()=>{
  const d=days(60);
  const e=d.map((date,i)=>({date,close:100+Math.sin(i/5)*20+i,changePct:null}));
  const b=d.map((date,i)=>({date,close:50+i*0.3,changePct:null}));
  const a=summarizeStockBond(e,b,'20080101');
  const scaled=summarizeStockBond(e.map(r=>({...r,close:r.close*7})),b.map(r=>({...r,close:r.close*3})),'20080101');
  assert.equal(a.percentile,scaled.percentile);
  assert.ok(Math.abs(a.ratio-scaled.ratio)<1e-9);
});

test('fetch errors keep the last good value; too little overlap is an error',async()=>{
  assert.throws(()=>summarizeStockBond([{date:'20080102',close:1,changePct:null}],[{date:'20080102',close:1,changePct:null}],'20080101'));
  const d=days(30);
  const body=(scale:number)=>({data:d.map((tradeDate,i)=>({tradeDate,close:scale+i,changePct:0}))});
  let fail=false,calls=0;
  const fetcher=async(url:string)=>{calls++;if(fail)throw new Error('offline');return new Response(JSON.stringify(body(url.includes('H00300')?5000:1000)));};
  const first=await getStockBond(fetcher as typeof fetch,0);
  assert.equal(first.equity.code,'H00300');
  fail=true;
  const later=await getStockBond(fetcher as typeof fetch,Date.now()+3600000);
  assert.equal(later,first);
  assert.ok(calls>=3);
});

test('quantile interpolates; trailing returns use raw closes and skip periods before the history',()=>{
  assert.equal(quantile([1,2,3,4],0.5),2.5);
  assert.equal(quantile([1,2,3,4,5],0.2),1.8);
  const pt=(date:string,ec:number,bc:number):StockBondPoint=>({date,ec,bc,equity:ec,bond:bc});
  const series=[pt('2020-01-02',100,100),pt('2023-01-03',150,110),pt('2025-12-05',180,118),pt('2026-12-07',200,121)];
  const r=periodReturns(series,[1,3,10]);
  assert.deepEqual(r.map(x=>x.label),['1','3','all']);
  assert.equal(r[0].from,'2025-12-05');
  assert.ok(Math.abs(r[0].equity-(200/180-1)*100)<1e-9);
  assert.equal(r[1].from,'2023-01-03');
  assert.ok(Math.abs(r[2].bond-21)<1e-9);
  assert.ok(Math.abs(annualized(100,'2016-01-01','2026-01-01')-7.177)<0.01);
});
