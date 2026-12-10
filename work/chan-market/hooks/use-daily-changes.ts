"use client";

import {useEffect, useMemo, useState} from 'react';
import type {Instrument} from '@/lib/market-types';
import {readMarketResponse} from '@/lib/market-response';
import {barIsoDate,dailyChangeDetail,rebaseDailyChange,type DailyChange} from '@/lib/daily-change';

const REFRESH_MS=30000, WORKERS=2;
const EQUITY=new Set(['cn','us','hk','jp','kr']);
const keyOf=(i:Instrument)=>`${i.market}:${i.symbol}`;

/** Daily % change for the instruments shown in the sidebar. Two requests at most at a time,
 * refreshed every 30 seconds (the server's candle cache window) while the window is visible. Values survive list switches. */
export function useDailyChanges(instruments:Instrument[]):Map<string,DailyChange> {
  const [changes,setChanges]=useState<Map<string,DailyChange>>(()=>new Map());
  const list=useMemo(()=>{const seen=new Set<string>();return instruments.filter(i=>{const k=keyOf(i);if(seen.has(k))return false;seen.add(k);return true;});},[instruments]);
  const signature=list.map(keyOf).join('|');
  useEffect(()=>{
    if(!list.length)return;
    let stopped=false,timer:number|undefined;
    const controller=new AbortController();
    async function load(instrument:Instrument){
      try{
        const response=await fetch(`/api/candles?market=${instrument.market}&symbol=${encodeURIComponent(instrument.symbol)}&interval=1d&limit=5`,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(20000)])});
        const data=await readMarketResponse(response,{market:instrument.market,symbol:instrument.symbol,interval:'1d'});
        let value=dailyChangeDetail(data.candles);
        if(stopped||value===null)return;
        // Some daily feeds (e.g. the Sina fallback for A股) only publish today's bar after the close. When the latest
        // daily bar is older than the exchange's today, re-base on the newest 5-minute bar, as the selected row does.
        const market=instrument.market;
        if(EQUITY.has(market)&&barIsoDate(value.time,market)<barIsoDate(Date.now()/1000,market)){
          try{
            const r=await fetch(`/api/candles?market=${market}&symbol=${encodeURIComponent(instrument.symbol)}&interval=5m&limit=3`,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(20000)])});
            const bar=(await readMarketResponse(r,{market,symbol:instrument.symbol,interval:'5m'})).candles.at(-1);
            const rebased=bar?rebaseDailyChange(value,bar.close,barIsoDate(bar.time,market),market,bar.time):null;
            if(rebased)value=rebased;
          }catch{/* keep the daily figure */}
          if(stopped)return;
        }
        const fresh=value;
        setChanges(prev=>{const old=prev.get(keyOf(instrument));if(old&&old.value===fresh.value&&old.price===fresh.price&&old.time===fresh.time&&old.priorClose===fresh.priorClose)return prev;const next=new Map(prev);next.set(keyOf(instrument),fresh);return next;});
      }catch{/* Keep the last known value; the row shows a dash until one arrives. */}
    }
    async function round(){
      if(stopped)return;
      if(!document.hidden&&navigator.onLine){
        const queue=[...list];
        await Promise.all(Array.from({length:Math.min(WORKERS,queue.length)},async()=>{while(!stopped&&queue.length)await load(queue.shift()!);}));
      }
      if(!stopped)timer=window.setTimeout(round,REFRESH_MS);
    }
    void round();
    return ()=>{stopped=true;window.clearTimeout(timer);controller.abort();};
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[signature]);
  return changes;
}
