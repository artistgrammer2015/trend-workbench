"use client";

import {useEffect, useState} from 'react';
import type {StockBondSummary} from '@/lib/stock-bond';

const REFRESH_MS=30*60000;

/** Stock vs bond-fund comparison; loads once enabled and refreshes every 30 minutes. */
export function useStockBond(enabled:boolean):{data:StockBondSummary|null;error:string}{
  const [state,setState]=useState<{data:StockBondSummary|null;error:string}>({data:null,error:''});
  useEffect(()=>{
    if(!enabled)return;
    const controller=new AbortController();
    let timer:number|undefined;
    async function load(){
      try{
        const response=await fetch('/api/stock-bond',{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(40000)])});
        const body=await response.json();
        if(!response.ok)throw new Error(body?.error||`HTTP ${response.status}`);
        if(!controller.signal.aborted)setState({data:body as StockBondSummary,error:''});
      }catch(error){
        if(!controller.signal.aborted)setState(prev=>({data:prev.data,error:error instanceof Error?error.message:'加载失败'}));
      }finally{
        if(!controller.signal.aborted)timer=window.setTimeout(load,REFRESH_MS);
      }
    }
    void load();
    return ()=>{controller.abort();window.clearTimeout(timer);};
  },[enabled]);
  return state;
}
