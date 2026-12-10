import type {Candle, Market} from './market-types';

/**
 * AJStock「正乖离趋势延续」买入信号，阈值与 AJStock config.json 的 signal/universe/filter/entry/exit 一致。
 * 只使用日线收盘已确认的K线。公告、财报、除权等事件过滤需要额外数据源，这里列为“未检查”。
 */
export const AJ_RULES = {
  maFast:20, maSlow:60,
  ma20BiasMin:8, ma20BiasMax:25, ma60BiasMin:5, ma60BiasMax:20,
  volumeRatioMin:1.3, volumeLookback:5,
  highLookback:20, highProximityMin:0.95,
  minBars:61, minPrice:5, minAvgAmountYi:1,
  excludedBoards:['sh688','sh689','sz300','sz301','sz302','bj'],
  limitTolerancePct:0.2, limitDownLookback:10,
  maxChasePct:2, hardStopPct:6, biasExitBelowPct:3, trailingActivatePct:12, trailingDrawdownPct:5, timeStopDays:10,
} as const;

export type AjCheckKey='bars'|'st'|'board'|'price'|'liquidity'|'bias'|'volume'|'trend'|'high'|'limitUp'|'limitDown';
export interface AjCheck {key:AjCheckKey;label:string;passed:boolean;value:string;threshold:string;reason?:string;core:boolean}
export interface AjMetrics {
  close:number;ma20:number|null;ma60:number|null;ma20Bias:number|null;ma60Bias:number|null;
  amountRatio:number|null;avgAmount20Yi:number|null;high20:number|null;closeToHigh:number|null;
  fastBiasSignal:boolean;slowBiasSignal:boolean;
}
export interface AjPlan {signalClose:number;maxBuyPrice:number;hardStop:number;ma20ExitBias:number}
export interface AjSignal {
  status:'ready'|'insufficient'|'unsupported';
  market:Market;
  signalTime:number|null;
  passed:boolean;
  /** Only the price/volume core conditions (bias, volume, trend, high). */
  corePassed:boolean;
  checks:AjCheck[];
  metrics:AjMetrics|null;
  plan:AjPlan|null;
  unchecked:string[];
  notes:string[];
}

export function sma(values:readonly number[],period:number,end=values.length):number|null {
  if(period<=0||end<period)return null;
  let sum=0;
  for(let i=end-period;i<end;i++)sum+=values[i];
  return sum/period;
}
export function biasPct(price:number,ma:number|null):number|null {
  return ma===null||!Number.isFinite(ma)||ma<=0?null:(price/ma-1)*100;
}
/** MA20/MA60 bias of every bar, for chart readouts on any interval. */
export function biasSeries(candles:readonly Candle[],period:number):(number|null)[] {
  const closes=candles.map(c=>c.close),out:(number|null)[]=[];
  let sum=0;
  for(let i=0;i<closes.length;i++){
    sum+=closes[i];
    if(i>=period)sum-=closes[i-period];
    out.push(i>=period-1?biasPct(closes[i],sum/period):null);
  }
  return out;
}

const inRange=(v:number|null,lo:number,hi:number)=>v!==null&&v>=lo&&v<=hi;
const pct=(v:number|null,d=2)=>v===null?'—':`${v>0?'+':''}${v.toFixed(d)}%`;
const ST_MARKERS=['ST','*ST','PT','退'];
export const isStName=(name:string)=>ST_MARKERS.some(m=>name.toUpperCase().includes(m));

/** 600519.SH → sh600519; 000001.SZ → sz000001; 430047.BJ → bj430047. */
export function exchangeCode(symbol:string):string {
  const [code='',suffix='']=symbol.toUpperCase().split('.');
  const venue=suffix==='SH'||suffix==='SS'?'sh':suffix==='SZ'?'sz':suffix==='BJ'?'bj':
    /^[69]/.test(code)?'sh':/^[48]/.test(code)?'bj':'sz';
  return venue+code;
}
export function limitThresholdPct(symbol:string,name:string):number {
  const code=exchangeCode(symbol);
  if(isStName(name))return 5;
  if(code.startsWith('bj'))return 30;
  if(/^sh68[89]/.test(code)||/^sz30[012]/.test(code))return 20;
  return 10;
}

/** Enough significant digits for any price: 2 decimals for ordinary prices, more for coins priced in cents or less. */
const priceDigits=(v:number)=>v.toFixed(Math.abs(v)>=1?2:Math.min(8,3-Math.floor(Math.log10(Math.abs(v)||1))));

export function evaluateAjSignal(daily:readonly Candle[],instrument:{market:Market;symbol:string;name:string}):AjSignal {
  const {market,symbol,name}=instrument;
  const base={market,signalTime:null,passed:false,corePassed:false,checks:[] as AjCheck[],metrics:null,plan:null,
    unchecked:[] as string[],notes:[] as string[]};
  const bars=daily.filter(c=>c.closed!==false);
  if(bars.length<AJ_RULES.maSlow+1)return {...base,status:'insufficient',signalTime:bars.at(-1)?.time??null,
    notes:[`已完成日线仅${bars.length}根，至少需要${AJ_RULES.minBars}根。`]};
  const cn=market==='cn',last=bars.at(-1)!,closes=bars.map(b=>b.close);
  // 行情源只给成交量（股），成交额按 成交量×收盘价 近似。
  const amounts=bars.map(b=>b.volume*b.close);
  const ma20=sma(closes,AJ_RULES.maFast),ma60=sma(closes,AJ_RULES.maSlow);
  const ma20Bias=biasPct(last.close,ma20),ma60Bias=biasPct(last.close,ma60);
  const lb=AJ_RULES.volumeLookback;
  const prevAvg=amounts.length>lb?amounts.slice(-lb-1,-1).reduce((a,b)=>a+b,0)/lb:0;
  const amountRatio=prevAvg>0?amounts.at(-1)!/prevAvg:null;
  const avg20=amounts.slice(-20).reduce((a,b)=>a+b,0)/Math.min(20,amounts.length);
  const avgAmount20Yi=cn?avg20/1e8:null;
  const high20=Math.max(...bars.slice(-AJ_RULES.highLookback).map(b=>b.high));
  const closeToHigh=high20>0?last.close/high20:null;
  const fastBiasSignal=inRange(ma20Bias,AJ_RULES.ma20BiasMin,AJ_RULES.ma20BiasMax);
  const slowBiasSignal=inRange(ma60Bias,AJ_RULES.ma60BiasMin,AJ_RULES.ma60BiasMax);
  const metrics:AjMetrics={close:last.close,ma20,ma60,ma20Bias,ma60Bias,amountRatio,avgAmount20Yi,high20,closeToHigh,fastBiasSignal,slowBiasSignal};
  const checks:AjCheck[]=[];
  checks.push({key:'bars',label:'数据长度',passed:bars.length>=AJ_RULES.minBars,value:`${bars.length}根`,threshold:`≥${AJ_RULES.minBars}根`,core:false});
  if(cn){
    const st=!isStName(name);
    checks.push({key:'st',label:'非ST/退市风险',passed:st,value:name,threshold:'非ST',reason:st?undefined:'ST/退市风险名称',core:false});
    const code=exchangeCode(symbol),board=!AJ_RULES.excludedBoards.some(p=>code.startsWith(p));
    checks.push({key:'board',label:'板块范围',passed:board,value:code,threshold:'排除科创/创业/北交所',reason:board?undefined:'特殊涨跌幅板块已排除',core:false});
    const price=last.close>=AJ_RULES.minPrice;
    checks.push({key:'price',label:'股价下限',passed:price,value:last.close.toFixed(2),threshold:`≥${AJ_RULES.minPrice}元`,reason:price?undefined:`收盘价低于${AJ_RULES.minPrice}元`,core:false});
    const liq=avgAmount20Yi!==null&&avgAmount20Yi>=AJ_RULES.minAvgAmountYi;
    checks.push({key:'liquidity',label:'20日日均成交额',passed:liq,value:`${(avgAmount20Yi??0).toFixed(2)}亿`,threshold:`≥${AJ_RULES.minAvgAmountYi}亿`,reason:liq?undefined:'流动性不足',core:false});
  }
  const biasOk=fastBiasSignal||slowBiasSignal;
  checks.push({key:'bias',label:'正乖离信号',passed:biasOk,value:fastBiasSignal&&slowBiasSignal?'双命中':fastBiasSignal?'MA20命中':slowBiasSignal?'MA60命中':'未命中',
    threshold:`MA20 ${AJ_RULES.ma20BiasMin}~${AJ_RULES.ma20BiasMax}% 或 MA60 ${AJ_RULES.ma60BiasMin}~${AJ_RULES.ma60BiasMax}%`,
    reason:biasOk?undefined:'乖离不在任一区间',core:true});
  const volOk=amountRatio!==null&&amountRatio>=AJ_RULES.volumeRatioMin;
  checks.push({key:'volume',label:`成交额量比(前${lb}日)`,passed:volOk,value:amountRatio===null?'—':`${amountRatio.toFixed(2)}×`,
    threshold:`≥${AJ_RULES.volumeRatioMin}×`,reason:volOk?undefined:'量能未放大',core:true});
  const trendOk=ma20!==null&&ma60!==null&&last.close>ma60&&ma20>ma60;
  checks.push({key:'trend',label:'趋势确认',passed:trendOk,value:trendOk?'满足':'不满足',
    threshold:`收盘>MA60 且 MA20>MA60${ma20!==null&&ma60!==null?`（MA20 ${priceDigits(ma20)} · MA60 ${priceDigits(ma60)}）`:''}`,reason:trendOk?undefined:'未站稳MA60或均线未多头',core:true});
  const highOk=closeToHigh!==null&&closeToHigh>=AJ_RULES.highProximityMin;
  checks.push({key:'high',label:`近${AJ_RULES.highLookback}日高位`,passed:highOk,value:closeToHigh===null?'—':`${(closeToHigh*100).toFixed(1)}%`,
    threshold:`≥${AJ_RULES.highProximityMin*100}%`,reason:highOk?undefined:'距离近期高点过远',core:true});
  if(cn){
    const limit=limitThresholdPct(symbol,name),upLine=limit-AJ_RULES.limitTolerancePct;
    const change=(i:number)=>i>0&&bars[i-1].close>0?(bars[i].close/bars[i-1].close-1)*100:null;
    const n=bars.length;
    const upHit=[n-2,n-1].some(i=>{const c=change(i);return c!==null&&c>=upLine;});
    checks.push({key:'limitUp',label:'当日/前一日未涨停',passed:!upHit,value:upHit?'出现涨停':'无',threshold:`涨幅<${upLine.toFixed(1)}%`,reason:upHit?'涨停次日不追':undefined,core:false});
    let downHit=false;
    for(let i=Math.max(1,n-AJ_RULES.limitDownLookback);i<n;i++){const c=change(i);if(c!==null&&c<=-upLine)downHit=true;}
    checks.push({key:'limitDown',label:`近${AJ_RULES.limitDownLookback}日无跌停`,passed:!downHit,value:downHit?'出现跌停':'无',threshold:`跌幅>-${upLine.toFixed(1)}%`,reason:downHit?'近期出现跌停':undefined,core:false});
  }
  const passed=checks.every(c=>c.passed),corePassed=checks.filter(c=>c.core).every(c=>c.passed);
  const maxBuyPrice=last.close*(1+AJ_RULES.maxChasePct/100);
  const notes=['成交额按“成交量×收盘价”估算；工作台行情为不复权价格，AJStock 使用前复权，除权前后数值可能略有差异。'];
  const label=market==='us'?'美股':market==='kr'?'韩股':market==='hk'?'港股':market==='jp'?'日股':market==='crypto'?'加密货币':'大宗商品';
  if(!cn)notes.push(`${label}不适用A股板块、涨跌停和成交额门槛，仅参考核心价量条件。`);
  if(market==='crypto')notes.push('加密货币 7×24 交易：日线按 UTC 自然日切分，周末也计入均线与量比；“10 个交易日”按 10 个自然日理解，波动通常远大于股票。');
  if(market==='commodity')notes.push('大宗商品为期货连续合约：换月可能造成价格跳空与成交量突变，量比与乖离需结合合约切换判断。');
  if(symbol.startsWith('^'))notes.push('当前标的为指数：AJStock 为个股规则，指数结果仅作趋势参考。');
  return {...base,status:'ready',signalTime:last.time,passed,corePassed,checks,metrics,
    plan:{signalClose:last.close,maxBuyPrice,hardStop:maxBuyPrice*(1-AJ_RULES.hardStopPct/100),ma20ExitBias:AJ_RULES.biasExitBelowPct},
    unchecked:cn?['财报披露窗口','除权除息窗口','退市/重大风险公告']:[],notes};
}
