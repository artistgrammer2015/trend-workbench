"use client";

import {useEffect, useMemo, useState} from 'react';
import type {Instrument} from '@/lib/market-types';
import {readMarketResponse} from '@/lib/market-response';
import {dailyChangeDetail,type DailyChange} from '@/lib/daily-change';

const REFRESH_MS=30000, WORKERS=2;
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
        const value=dailyChangeDetail(data.candles);
        if(stopped||value===null)return;
        setChanges(prev=>{const old=prev.get(keyOf(instrument));if(old&&old.value===value.value&&old.price===value.price&&old.time===value.time&&old.priorClose===value.priorClose)return prev;const next=new Map(prev);next.set(keyOf(instrument),value);return next;});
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
