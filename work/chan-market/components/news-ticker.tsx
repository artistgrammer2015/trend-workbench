"use client";

import {useEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {ExternalLink, Newspaper, X} from 'lucide-react';
import {useLanguage} from '@/lib/language';
import {chunkLines, type NewsFeed, type NewsItem} from '@/lib/breaking-news';

const REFRESH_MS=60000, STEP_MS=3200;

const clock=(time:number)=>new Date(time*1000).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
const stamp=(time:number)=>new Date(time*1000).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
const headline=(n:NewsItem)=>n.title?`【${n.title}】${n.body}`:n.body;

/** Rolling 要闻 headline in the header; long items roll line by line. Click opens the full list. */
export function NewsTicker(){
  const {t}=useLanguage();
  const [feed,setFeed]=useState<NewsFeed|null>(null);
  const [error,setError]=useState('');
  const [open,setOpen]=useState(false);
  const [paused,setPaused]=useState(false);
  const [index,setIndex]=useState(0);
  const [width,setWidth]=useState(36);
  const [importantOnly,setImportantOnly]=useState(false);
  const box=useRef<HTMLButtonElement>(null);

  useEffect(()=>{
    let alive=true,timer:number|undefined;
    async function load(){
      try{
        const r=await fetch('/api/news',{cache:'no-store',signal:AbortSignal.timeout(20000)});
        const v=await r.json();if(!r.ok)throw new Error(v.error||`HTTP ${r.status}`);
        if(alive){setFeed(v);setError('');}
      }catch(e){if(alive)setError(e instanceof Error?e.message:'要闻加载失败');}
      finally{if(alive)timer=window.setTimeout(load,REFRESH_MS);}
    }
    void load();
    return ()=>{alive=false;window.clearTimeout(timer);};
  },[]);
  useEffect(()=>{
    const el=box.current;if(!el)return;
    // About 13px per CJK glyph at the ticker's font size; leave room for the icon and time.
    const ro=new ResizeObserver(([e])=>setWidth(Math.max(10,Math.floor((e.contentRect.width-70)/12))));
    ro.observe(el);return ()=>ro.disconnect();
  },[]);
  const slides=useMemo(()=>(feed?.items??[]).slice(0,15).flatMap(n=>chunkLines(headline(n),width).map((line,i)=>({id:n.id,line,time:i===0?clock(n.time):'',highlight:n.highlight}))),[feed,width]);
  // Jump back to the newest headline whenever a fresh one arrives.
  const newest=feed?.items[0]?.id;
  useEffect(()=>{setIndex(0);},[slides.length,newest]);
  useEffect(()=>{
    if(paused||open||slides.length<2)return;
    const id=window.setInterval(()=>setIndex(i=>(i+1)%slides.length),STEP_MS);
    return ()=>window.clearInterval(id);
  },[paused,open,slides.length]);
  useEffect(()=>{
    if(!open)return;
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape')setOpen(false);};
    window.addEventListener('keydown',key);return ()=>window.removeEventListener('keydown',key);
  },[open]);

  const current=slides[index%Math.max(1,slides.length)];
  return <>
    <button type="button" ref={box} className="news-ticker" onClick={()=>setOpen(true)} onMouseEnter={()=>setPaused(true)} onMouseLeave={()=>setPaused(false)}
      title={t('点击查看要闻列表','Click to open the headlines list')} aria-haspopup="dialog">
      <Newspaper size={14} aria-hidden="true"/>
      <span className="news-ticker-label">{t('要闻','News')}</span>
      <span className="news-ticker-window">
        {current?<span key={`${index}-${current.id}`} className={`news-ticker-line${current.highlight?' highlight':''}`}>{current.time&&<time>{current.time}</time>}{current.line}</span>
          :<span className="news-ticker-line muted">{error?t('要闻暂不可用','Headlines unavailable'):t('正在加载要闻…','Loading headlines…')}</span>}
      </span>
    </button>
    {open&&createPortal(<div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setOpen(false);}}>
      <section className="news-modal" role="dialog" aria-modal="true" aria-label={t('要闻列表','Headlines')}>
        <header>
          <div><h2><Newspaper size={17}/>{t('要闻','Headlines')}</h2>
            <small>{feed?.source??'老虎证券 7×24'}{feed?.asOf?` · ${t('更新于','updated')} ${clock(Date.parse(feed.asOf)/1000)}`:''}{feed?.stale?t(' · 网络异常，显示上次结果',' · offline, showing last result'):''}</small></div>
          <div className="news-modal-actions">
            <label className="news-filter"><input type="checkbox" checked={importantOnly} onChange={e=>setImportantOnly(e.target.checked)}/>{t('只看重要','Important only')}</label>
            <a href={feed?.sourceUrl??'https://www.itiger.com/hans/news/breaking'} target="_blank" rel="noopener noreferrer"><ExternalLink size={14}/>{t('打开原网页','Open source')}</a>
            <button type="button" onClick={()=>setOpen(false)} aria-label={t('关闭','Close')}><X size={18}/></button>
          </div>
        </header>
        <ol className="news-list">
          {(feed?.items??[]).filter(n=>!importantOnly||n.highlight).map(n=><li key={n.id} className={n.highlight?'highlight':''}>
            <div className="news-meta"><time>{stamp(n.time)}</time>{n.media&&<span>{n.media}</span>}</div>
            {n.title&&<h3>{n.title}</h3>}
            <p>{n.body}</p>
          </li>)}
          {!feed?.items.length&&<li className="news-empty">{error||t('暂无要闻','No headlines yet')}</li>}
        </ol>
      </section>
    </div>,document.body)}
  </>;
}
