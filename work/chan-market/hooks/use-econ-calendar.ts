"use client";

import {useCallback, useEffect, useRef, useState} from 'react';
import type {CalMonth} from '@/lib/econ-calendar';

/** 财经日历 for one month; refetched every 15 minutes while the panel is open (the server caches the same span). */
export function useEconCalendar(month:string,open:boolean){
  const [data,setData]=useState<CalMonth|null>(null);
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(false);
  const seq=useRef(0);
  const load=useCallback(async()=>{
    const id=++seq.current;
    setLoading(true);
    try{
      const r=await fetch(`/api/econ-calendar?month=${encodeURIComponent(month)}`,{cache:'no-store',signal:AbortSignal.timeout(30000)});
      const v=await r.json();if(!r.ok)throw new Error(v.error||`HTTP ${r.status}`);
      if(id===seq.current){setData(v as CalMonth);setError('');}
    }catch(e){if(id===seq.current)setError(e instanceof Error?e.message:'财经日历加载失败');}
    finally{if(id===seq.current)setLoading(false);}
  },[month]);
  useEffect(()=>{
    if(!open)return;
    void load();
    const timer=window.setInterval(()=>void load(),15*60_000);
    return ()=>window.clearInterval(timer);
  },[open,load]);
  return {data:data?.month===month?data:null,error,loading,reload:load};
}
