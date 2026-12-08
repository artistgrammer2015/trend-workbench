import type {Candle} from './market-types';

export const MA_PERIODS=[5,10,20,30,60] as const;
export type MaPeriod=typeof MA_PERIODS[number];

/** Simple moving average of closes; null until a full window exists. */
export function closeMaSeries(candles:readonly Candle[],period:number):(number|null)[] {
  const out:(number|null)[]=new Array(candles.length).fill(null);
  if(period<1)return out;
  let sum=0;
  for(let i=0;i<candles.length;i++){
    sum+=candles[i].close;
    if(i>=period)sum-=candles[i-period].close;
    if(i>=period-1)out[i]=sum/period;
  }
  return out;
}

/** SVG polyline point strings for the visible range, split wherever the series has gaps. */
export function maPolylines(series:readonly (number|null)[],start:number,end:number,x:(i:number)=>number,y:(v:number)=>number):string[] {
  const lines:string[]=[];let current:string[]=[];
  for(let i=Math.max(0,start);i<Math.min(end,series.length);i++){
    const v=series[i];
    if(v===null||!Number.isFinite(v)){if(current.length>1)lines.push(current.join(' '));current=[];continue;}
    current.push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  }
  if(current.length>1)lines.push(current.join(' '));
  return lines;
}
