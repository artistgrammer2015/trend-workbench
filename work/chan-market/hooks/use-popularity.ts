"use client";

import {useCallback, useEffect, useRef, useState} from 'react';
import type {PopularityBoard} from '@/lib/tgb-popularity';

const REFRESH_MS=3*60000;

/** 淘股吧 1-hour popularity board; loads while the panel is open and refreshes every 3 minutes (the server caches 2). */
export function usePopularity(open:boolean){
  const [board,setBoard]=useState<PopularityBoard|null>(null);
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(false);
  const alive=useRef(true);
  const load=useCallback(async()=>{
    setLoading(true);
    try{
      const r=await fetch('/api/popularity',{cache:'no-store',signal:AbortSignal.timeout(20000)});
      const v=await r.json();if(!r.ok)throw new Error(v.error||`HTTP ${r.status}`);
      if(alive.current){setBoard(v as PopularityBoard);setError('');}
    }catch(e){if(alive.current)setError(e instanceof Error?e.message:'人气榜加载失败');}
    finally{if(alive.current)setLoading(false);}
  },[]);
  useEffect(()=>{
    alive.current=true;
    if(!open)return;
    void load();
    const timer=window.setInterval(()=>void load(),REFRESH_MS);
    return ()=>{alive.current=false;window.clearInterval(timer);};
  },[open,load]);
  return {board,error,loading,reload:load};
}
