"use client";

import {useEffect, useState} from 'react';
import type {Instrument, MarketData} from '@/lib/market-types';
import {readMarketResponse} from '@/lib/market-response';

const REFRESH_MS=5*60000;

/** Daily bars for the selected instrument, independent of the chart interval. */
export function useDailyBars(instrument:Instrument|null,enabled=true):{data:MarketData|null;error:string;loading:boolean} {
  const [state,setState]=useState<{key:string;data:MarketData|null;error:string}>({key:'',data:null,error:''});
  const key=instrument&&enabled?`${instrument.market}:${instrument.symbol}`:'';
  useEffect(()=>{
    if(!instrument||!key)return;
    const controller=new AbortController();
    let timer:number|undefined;
    async function load(){
      try{
        const response=await fetch(`/api/candles?market=${instrument!.market}&symbol=${encodeURIComponent(instrument!.symbol)}&interval=1d&limit=250`,
          {signal:AbortSignal.any([controller.signal,AbortSignal.timeout(25000)])});
        const data=await readMarketResponse(response,{market:instrument!.market,symbol:instrument!.symbol,interval:'1d'});
        if(!controller.signal.aborted)setState({key,data,error:''});
      }catch(error){
        if(!controller.signal.aborted)setState(prev=>({key,data:prev.key===key?prev.data:null,error:error instanceof Error?error.message:'日线加载失败'}));
      }finally{
        if(!controller.signal.aborted)timer=window.setTimeout(load,REFRESH_MS);
      }
    }
    void load();
    return ()=>{controller.abort();window.clearTimeout(timer);};
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[key]);
  const current=state.key===key;
  return {data:current?state.data:null,error:current?state.error:'',loading:Boolean(key)&&!current};
}
