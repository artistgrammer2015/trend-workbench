"use client";

import {useEffect, useMemo, useRef, useState} from 'react';
import type {Candle, Market} from '@/lib/market-types';
import {readMarketResponse} from '@/lib/market-response';
import {buildIntraday, intradayBounds, sessionRanges} from '@/lib/intraday';
import {useLanguage} from '@/lib/language';
import {priceText} from '@/components/terminal-chart';

const REFRESH_MS=15000;
const ZONE:Record<Market,string>={crypto:'UTC',us:'America/New_York',cn:'Asia/Shanghai',kr:'Asia/Seoul',jp:'Asia/Tokyo',hk:'Asia/Hong_Kong',commodity:'America/New_York'};
const clock=(t:number,m:Market)=>new Intl.DateTimeFormat('zh-CN',{timeZone:ZONE[m],hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(t*1000));
const ZONE_NAME:Record<Market,[string,string]>={crypto:['UTC','UTC'],us:['纽约时间','New York'],cn:['北京时间','Beijing'],kr:['首尔时间','Seoul'],jp:['东京时间','Tokyo'],hk:['香港时间','Hong Kong'],commodity:['纽约时间','New York']};
const pct=(v:number)=>`${v>0?'+':''}${v.toFixed(2)}%`;
const volText=(v:number)=>v>=1e8?`${(v/1e8).toFixed(2)}亿`:v>=1e4?`${(v/1e4).toFixed(1)}万`:v.toFixed(v<10?2:0);

interface Feed{minutes:Candle[];daily:Candle[];source:string}

async function load(market:Market,symbol:string,signal:AbortSignal):Promise<Feed>{
  const get=async(interval:'1m'|'1d',limit:number)=>readMarketResponse(await fetch(`/api/candles?market=${market}&symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=${limit}`,{signal}),{market,symbol,interval});
  const [minute,daily]=await Promise.all([get('1m',1000),get('1d',10)]);
  let minutes=minute.candles;
  // A UTC day holds 1440 minutes; one request returns 1000, so crypto backfills the start of the day once.
  const first=minutes[0];
  if(market==='crypto'&&first){
    const {ranges}=sessionRanges(market,minutes.at(-1)!.time);
    if(first.time>ranges[0].start){
      try{
        const q=new URLSearchParams({market,symbol,interval:'1m',before:String(first.time),limit:'500',source:minute.source,adjustment:minute.adjustment});
        const r=await fetch(`/api/history?${q}`,{signal});const v=await r.json() as {candles?:Candle[]};
        if(r.ok&&Array.isArray(v.candles))minutes=[...v.candles.filter(c=>c.time<first.time),...minutes];
      }catch{/* The visible part of the day still draws. */}
    }
  }
  return {minutes,daily:daily.candles,source:minute.source};
}

/** 分时图: today's session as a price line with 均价, against the prior close, plus volume. */
export function IntradayChart({market,symbol}:{market:Market;symbol:string}){
  const {t}=useLanguage();
  const [feed,setFeed]=useState<Feed|null>(null),[error,setError]=useState('');
  const box=useRef<HTMLDivElement>(null),[size,setSize]=useState({w:0,h:0});
  const [hover,setHover]=useState<number|null>(null);
  useEffect(()=>{const el=box.current;if(!el)return;const ro=new ResizeObserver(([e])=>setSize({w:Math.floor(e.contentRect.width),h:Math.floor(e.contentRect.height)}));ro.observe(el);return ()=>ro.disconnect();},[]);
  useEffect(()=>{
    setFeed(null);setError('');
    const controller=new AbortController();let timer:number|undefined;
    async function tick(){
      try{const v=await load(market,symbol,AbortSignal.any([controller.signal,AbortSignal.timeout(40000)]));if(!controller.signal.aborted){setFeed(v);setError('');}}
      catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:t('分时数据加载失败','Intraday data failed'));}
      finally{if(!controller.signal.aborted)timer=window.setTimeout(tick,REFRESH_MS);}
    }
    void tick();
    return ()=>{controller.abort();window.clearTimeout(timer);};
  },[market,symbol,t]);
  const view=useMemo(()=>feed?buildIntraday(market,feed.minutes,feed.daily):null,[feed,market]);

  const pad={l:64,r:62,t:14,b:24},gap=10;
  const W=size.w,H=size.h,plotW=Math.max(0,W-pad.l-pad.r),volH=view?.hasVolume?Math.max(50,Math.round((H-pad.t-pad.b)*0.24)):0;
  const priceH=Math.max(0,H-pad.t-pad.b-(volH?volH+gap:0));
  const bounds=view?intradayBounds(view):{min:0,max:1};
  const base=view?.prevClose??(bounds.min+bounds.max)/2;
  const X=(x:number)=>pad.l+x*plotW,Y=(p:number)=>pad.t+(bounds.max-p)/(bounds.max-bounds.min)*priceH;
  const volTop=pad.t+priceH+gap,maxVol=view?Math.max(1,...view.points.map(p=>p.volume)):1;
  const line=view?view.points.map((p,i)=>`${i?'L':'M'}${X(p.x).toFixed(1)},${Y(p.price).toFixed(1)}`).join(''):'';
  const avg=view?view.points.filter(p=>p.avg!==null).map((p,i)=>`${i?'L':'M'}${X(p.x).toFixed(1)},${Y(p.avg!).toFixed(1)}`).join(''):'';
  const lastPt=view?.points.at(-1);
  const area=view&&lastPt?`${line}L${X(lastPt.x).toFixed(1)},${Y(base).toFixed(1)}L${X(view.points[0].x).toFixed(1)},${Y(base).toFixed(1)}Z`:'';
  const sessionMinutes=view?view.ranges.reduce((n,r)=>n+(r.end-r.start)/60,0):1,barW=Math.max(1,plotW/Math.max(1,sessionMinutes)*0.7);
  const levels=[0,.25,.5,.75,1].map(f=>bounds.max-(bounds.max-bounds.min)*f);
  const shown=hover!==null&&view?view.points[hover]:lastPt;
  const up='var(--chart-long)',down='var(--chart-short)';
  const tone=(p:number)=>p>=base?up:down;

  function onMove(e:React.MouseEvent<SVGSVGElement>){
    if(!view||!plotW)return;
    const r=e.currentTarget.getBoundingClientRect(),x=(e.clientX-r.left-pad.l)/plotW;
    if(x<0||x>1){setHover(null);return;}
    let best=0;for(let i=1;i<view.points.length;i++)if(Math.abs(view.points[i].x-x)<Math.abs(view.points[best].x-x))best=i;
    setHover(best);
  }

  return <div className="intraday-chart trading-chart">
    <div className="intraday-legend">
      {shown&&view?<>
        <span>{view.date} {clock(shown.time,market)} <small>{t(...ZONE_NAME[market])}</small></span>
        <span>{t('价格','Price')}<b style={{color:tone(shown.price)}}>{priceText(shown.price)}</b></span>
        {view.prevClose!==null&&<span>{t('涨跌','Chg')}<b style={{color:tone(shown.price)}}>{pct((shown.price-view.prevClose)/view.prevClose*100)}</b></span>}
        {shown.avg!==null&&<span className="avg">{t('均价','Avg')}<b>{priceText(shown.avg)}</b></span>}
        {view.hasVolume&&<span>{t('成交量','Vol')}<b>{volText(shown.volume)}</b></span>}
        {view.prevClose!==null&&<span>{t('昨收','Prev close')}<b>{priceText(view.prevClose)}</b></span>}
      </>:<span>{error?t('分时数据加载失败：','Intraday data failed: ')+error:t('正在加载分时数据…','Loading intraday data…')}</span>}
    </div>
    <div className="intraday-plot" ref={box}>
      {view&&W>0&&H>0&&<svg width={W} height={H} onMouseMove={onMove} onMouseLeave={()=>setHover(null)} role="img" aria-label={t('分时图','Intraday chart')}>
        {levels.map((p,i)=><g key={i}>
          <line x1={pad.l} x2={pad.l+plotW} y1={Y(p)} y2={Y(p)} className={i===2&&view.prevClose!==null?'intraday-base':'intraday-grid'}/>
          <text x={pad.l-6} y={Y(p)+4} textAnchor="end" className="intraday-axis" style={{fill:i===2?undefined:tone(p)}}>{priceText(p)}</text>
          {view.prevClose!==null&&<text x={pad.l+plotW+6} y={Y(p)+4} className="intraday-axis" style={{fill:i===2?undefined:tone(p)}}>{pct((p-view.prevClose)/view.prevClose*100)}</text>}
        </g>)}
        {view.ticks.map(k=><g key={k.x}><line x1={X(k.x)} x2={X(k.x)} y1={pad.t} y2={volTop+volH} className="intraday-grid"/>
          <text x={X(k.x)} y={H-6} textAnchor={k.x<0.02?'start':k.x>0.98?'end':'middle'} className="intraday-axis">{k.label}</text></g>)}
        <path d={area} className="intraday-area"/>
        <path d={line} className="intraday-line"/>
        {avg&&<path d={avg} className="intraday-avg"/>}
        {lastPt&&<circle cx={X(lastPt.x)} cy={Y(lastPt.price)} r={3} className="intraday-dot"/>}
        {volH>0&&view.points.map(p=><rect key={p.time} x={X(p.x)-barW/2} width={barW} y={volTop+volH-(p.volume/maxVol)*volH} height={(p.volume/maxVol)*volH} style={{fill:p.up?up:down}} opacity={.75}/>)}
        {volH>0&&<text x={pad.l-6} y={volTop+10} textAnchor="end" className="intraday-axis">{volText(maxVol)}</text>}
        {hover!==null&&shown&&<g className="intraday-cross"><line x1={X(shown.x)} x2={X(shown.x)} y1={pad.t} y2={volTop+volH}/><line x1={pad.l} x2={pad.l+plotW} y1={Y(shown.price)} y2={Y(shown.price)}/></g>}
      </svg>}
    </div>
    {feed&&<div className="intraday-foot">{t('1分钟K线收盘价连线；均价＝成交量加权平均价；每15秒刷新','1-minute closes; average = volume-weighted price; refreshes every 15 s')} · {feed.source}</div>}
  </div>;
}
