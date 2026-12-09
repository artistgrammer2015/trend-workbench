"use client";

import {useCallback, useEffect, useRef, useState} from 'react';
import type {XFeed} from '@/lib/x-feed';

const SEEN_KEY='x-feed-seen-v1';
const readSeen=()=>{try{return Number(localStorage.getItem(SEEN_KEY))||0;}catch{return 0;}};

/** 大V动态 polls the local server every minute (the server caches RSSHub per account), so the unread badge stays live. */
export function useXFeed(){
  const [feed,setFeed]=useState<XFeed|null>(null);
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(false);
  const [seen,setSeen]=useState(0);
  const timer=useRef<number|undefined>(undefined),alive=useRef(true);
  const load=useCallback(async()=>{
    window.clearTimeout(timer.current);
    setLoading(true);
    let delay=60000;
    try{
      const r=await fetch('/api/x-feed',{cache:'no-store',signal:AbortSignal.timeout(60000)});
      const v=await r.json();if(!r.ok)throw new Error(v.error||`HTTP ${r.status}`);
      if(alive.current){
        const next=v as XFeed;setFeed(next);setError('');delay=Math.max(30,next.refreshSeconds||60)*1000;
        // First use: today's backlog is the baseline, so only posts that arrive later count as new.
        const newest=next.posts[0]?.time;
        if(newest&&!readSeen()){try{localStorage.setItem(SEEN_KEY,String(newest));}catch{}setSeen(newest);}
      }
    }catch(e){if(alive.current)setError(e instanceof Error?e.message:'大V动态加载失败');}
    finally{if(alive.current){setLoading(false);timer.current=window.setTimeout(load,delay);}}
  },[]);
  useEffect(()=>{alive.current=true;setSeen(readSeen());void load();return ()=>{alive.current=false;window.clearTimeout(timer.current);};},[load]);
  const markSeen=useCallback((time:number)=>{setSeen(prev=>{const next=Math.max(prev,time);try{localStorage.setItem(SEEN_KEY,String(next));}catch{}return next;});},[]);
  const unread=feed?feed.posts.filter(p=>p.time>seen).length:0;
  return {feed,error,loading,reload:load,seen,unread,markSeen};
}
