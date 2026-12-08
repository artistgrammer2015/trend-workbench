import type {Candle} from './market-types';

/** Percent change of the latest daily bar against the prior daily close; null when it cannot be computed. */
export function dailyChange(candles:readonly Candle[]):number|null {
  const last=candles.at(-1),prior=candles.at(-2);
  if(!last||!prior||!Number.isFinite(prior.close)||prior.close===0||!Number.isFinite(last.close))return null;
  return (last.close-prior.close)/Math.abs(prior.close)*100;
}

export interface DailyChange {value:number;price:number;time:number;priorTime:number}

/** Daily change with the bar dates it compares, so a stale latest bar is visible to the reader. */
export function dailyChangeDetail(candles:readonly Candle[]):DailyChange|null {
  const value=dailyChange(candles);
  return value===null?null:{value,price:candles.at(-1)!.close,time:candles.at(-1)!.time,priorTime:candles.at(-2)!.time};
}

const ZONES={crypto:'UTC',us:'America/New_York',cn:'Asia/Shanghai',commodity:'America/New_York'} as const;
/** Exchange-local trading date of a daily bar, e.g. 12/07. */
export function barDate(time:number,market:keyof typeof ZONES):string {
  return new Intl.DateTimeFormat('en-US',{timeZone:ZONES[market],month:'2-digit',day:'2-digit'}).format(new Date(time*1000));
}

export function formatChange(value:number):string {
  return `${value>0?'+':''}${value.toFixed(2)}%`;
}

/** Exchange-local trading date of a daily bar as YYYY-MM-DD. */
export function barIsoDate(time:number,market:keyof typeof ZONES):string {
  return new Intl.DateTimeFormat('en-CA',{timeZone:ZONES[market],year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(time*1000));
}
