import test from 'node:test';
import assert from 'node:assert/strict';
import {biasSeries,evaluateAjSignal,exchangeCode,limitThresholdPct,sma} from '../lib/ajstock-signal.ts';
import type {Candle} from '../lib/market-types';

const day=86400;
function series(closes:number[],volumes?:number[]):Candle[] {
  return closes.map((close,i)=>({time:1_700_000_000+i*day,open:close,high:close,low:close,close,volume:volumes?.[i]??1_000_000}));
}
/** 80 bars rising slowly, then a strong breakout day with expanded volume. */
function breakout(lastClose=0,lastVolume=30_000_000):Candle[] {
  const closes=Array.from({length:79},(_,i)=>10+i*0.05);
  closes.push(lastClose||closes.at(-1)!*1.06);
  const volumes=closes.map((_,i)=>i===closes.length-1?lastVolume:20_000_000);
  return series(closes,volumes);
}
const cnStock={market:'cn' as const,symbol:'600519.SH',name:'贵州茅台'};

test('sma and bias series match the AJStock formula',()=>{
  assert.equal(sma([1,2,3,4],2),3.5);
  assert.equal(sma([1],2),null);
  const b=biasSeries(series([10,10,12]),2);
  assert.equal(b[0],null);
  assert.equal(b[1],0);
  assert.equal(b[2]!.toFixed(4),((12/11-1)*100).toFixed(4));
});

test('exchange code and limit thresholds follow A-share boards',()=>{
  assert.equal(exchangeCode('600519.SH'),'sh600519');
  assert.equal(exchangeCode('300750.SZ'),'sz300750');
  assert.equal(limitThresholdPct('300750.SZ','宁德时代'),20);
  assert.equal(limitThresholdPct('000001.SZ','*ST某某'),5);
  assert.equal(limitThresholdPct('600519.SH','贵州茅台'),10);
});

test('a trend breakout with bias and expanded volume passes all price rules',()=>{
  const s=evaluateAjSignal(breakout(),cnStock);
  assert.equal(s.status,'ready');
  assert.ok(s.metrics!.ma60Bias!>=5,`ma60 bias ${s.metrics!.ma60Bias}`);
  assert.ok(s.metrics!.amountRatio!>=1.3);
  assert.equal(s.corePassed,true);
  assert.equal(s.passed,true,JSON.stringify(s.checks.filter(c=>!c.passed)));
  assert.equal(s.plan!.maxBuyPrice.toFixed(4),(s.metrics!.close*1.02).toFixed(4));
  assert.deepEqual(s.unchecked,['财报披露窗口','除权除息窗口','退市/重大风险公告']);
});

test('weak volume fails the volume check',()=>{
  const s=evaluateAjSignal(breakout(0,20_000_000),cnStock);
  assert.equal(s.checks.find(c=>c.key==='volume')!.passed,false);
  assert.equal(s.passed,false);
});

test('limit-up on the signal day is vetoed for A-shares only',()=>{
  const bars=breakout();
  bars[bars.length-1]={...bars.at(-1)!,close:bars.at(-2)!.close*1.1,high:bars.at(-2)!.close*1.1};
  assert.equal(evaluateAjSignal(bars,cnStock).checks.find(c=>c.key==='limitUp')!.passed,false);
  const us=evaluateAjSignal(bars,{market:'us',symbol:'AAPL',name:'Apple'});
  assert.equal(us.checks.some(c=>c.key==='limitUp'),false);
});

test('excluded boards and short history are reported',()=>{
  assert.equal(evaluateAjSignal(breakout(),{...cnStock,symbol:'300750.SZ'}).checks.find(c=>c.key==='board')!.passed,false);
  assert.equal(evaluateAjSignal(series([1,2,3]),cnStock).status,'insufficient');
  const coin=evaluateAjSignal(breakout(),{market:'crypto',symbol:'DOGEUSDT',name:'Dogecoin'});
  assert.equal(coin.status,'ready');
  assert.ok(!coin.checks.some(c=>c.key==='limitUp'||c.key==='board'));
  assert.ok(coin.notes.some(n=>n.includes('7×24')));
  assert.ok(evaluateAjSignal(breakout(),{market:'commodity',symbol:'GC=F',name:'Gold'}).notes.some(n=>n.includes('换月')));
});

test('an unfinished daily bar is not used as the signal bar',()=>{
  const bars=breakout();
  bars[bars.length-1]={...bars.at(-1)!,closed:false};
  const s=evaluateAjSignal(bars,cnStock);
  assert.equal(s.signalTime,bars.at(-2)!.time);
});

test('Korean and Japanese stocks use the core price/volume rules; indices are flagged',()=>{
  for(const ins of [{market:'kr' as const,symbol:'000660.KS',name:'SK海力士'},{market:'jp' as const,symbol:'7203.T',name:'丰田汽车'}]){
    const s=evaluateAjSignal(breakout(),ins);
    assert.equal(s.status,'ready');
    assert.ok(!s.checks.some(c=>c.key==='limitUp'||c.key==='board'));
    assert.ok(s.notes.some(n=>n.includes(ins.market==='kr'?'韩股':'日股')));
  }
  assert.ok(evaluateAjSignal(breakout(),{market:'kr',symbol:'^KS11',name:'KOSPI'}).notes.some(n=>n.includes('指数')));
});
