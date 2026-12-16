"use client";

import {useEffect, useMemo, useRef, useState} from 'react';
import {ArrowLeft, ExternalLink, Megaphone, RefreshCw, Repeat2, Reply, Save, X} from 'lucide-react';
import {useLanguage} from '@/lib/language';
import type {XAccountStatus, XFeed, XPost} from '@/lib/x-feed';
import {CloudSyncCard} from './cloud-sync-card';

type Lang=(zh:string,en:string)=>string;
/** How an account entry reads: X handles as @name, 淘股吧 users as 淘股吧·ID. */
const accountLabel=(a:string)=>a.startsWith('tgbr:')?`淘股吧跟帖·${a.slice(5)}`:a.startsWith('tgb:')?`淘股吧·${a.slice(4)}`:`@${a}`;
const accountInput=(a:string)=>/^tgbr?:/.test(a)?a:`@${a}`;
const chipName=(a:{handle:string;name:string})=>a.handle.startsWith('tgbr:')?`${a.name}·跟帖`:a.name;
const stamp=(time:number)=>new Date(time*1000).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
function ago(time:number,t:Lang,now=Date.now()/1000){
  const s=Math.max(0,now-time);
  if(s<60)return t('刚刚','just now');
  if(s<3600)return t(`${Math.floor(s/60)}分钟前`,`${Math.floor(s/60)}m ago`);
  if(s<86400)return t(`${Math.floor(s/3600)}小时前`,`${Math.floor(s/3600)}h ago`);
  return stamp(time);
}
function Avatar({src,name,size=36}:{src:string;name:string;size?:number}){
  const [broken,setBroken]=useState(false);
  return src&&!broken?<img className="xf-avatar" src={src} alt="" width={size} height={size} loading="lazy" referrerPolicy="no-referrer" onError={()=>setBroken(true)}/>
    :<span className="xf-avatar fallback" style={{width:size,height:size}}>{[...name][0]?.toUpperCase()||'?'}</span>;
}

/** Main area: the merged timeline of followed X accounts, newest first. */
export function XFeedPanel({feed,error,loading,seen,onReload,onSeen,onClose}:{feed:XFeed|null;error:string;loading:boolean;seen:number;onReload:()=>void;onSeen:(time:number)=>void;onClose:()=>void}){
  const {t}=useLanguage();
  const [who,setWho]=useState<string>('all');
  const [hideReplies,setHideReplies]=useState(true);
  // Posts newer than what was seen when the panel opened stay marked for this visit.
  const newSince=useRef(seen);
  const newest=feed?.posts[0]?.time??0;
  useEffect(()=>{if(newest)onSeen(newest);},[newest,onSeen]);
  const posts=useMemo(()=>(feed?.posts??[]).filter(p=>(who==='all'||p.handle===who)&&(!hideReplies||!p.reply)),[feed,who,hideReplies]);
  const accounts=feed?.accounts??[];
  return <div className="xf-panel">
    <header className="xf-head">
      <button type="button" className="xf-back" onClick={onClose} title={t('返回K线','Back to chart')}><ArrowLeft size={16}/></button>
      <div className="xf-title"><Megaphone size={18}/><b>{t('大V动态','Influencer posts')}</b><small>{feed?t(`${accounts.length}个账号 · 每${feed.refreshSeconds}秒刷新`,`${accounts.length} accounts · every ${feed.refreshSeconds}s`):''}</small></div>
      <label className="xf-toggle"><input type="checkbox" checked={hideReplies} onChange={e=>setHideReplies(e.target.checked)}/>{t('隐藏回复','Hide replies')}</label>
      <button type="button" className="xf-refresh" onClick={onReload} disabled={loading} title={t('立即刷新','Refresh now')}><RefreshCw size={15} className={loading?'spin':''}/></button>
    </header>
    <nav className="xf-chips" aria-label={t('按账号筛选','Filter by account')}>
      <button type="button" className={who==='all'?'active':''} onClick={()=>setWho('all')}>{t('全部','All')}</button>
      {accounts.map(a=><button type="button" key={a.handle} className={`${who===a.handle?'active':''}${a.ok?'':' failed'}`} onClick={()=>setWho(a.handle)} title={a.error||accountLabel(a.handle)}>
        <Avatar src={a.avatar} name={a.name} size={18}/>{chipName(a)}</button>)}
    </nav>
    {error&&!feed&&<p className="xf-empty">{t('加载失败：','Failed: ')}{error}</p>}
    {feed&&!feed.configured&&<p className="xf-empty">{t('尚未配置 RSSHub，请在右侧填写地址和访问密钥。','RSSHub is not configured yet; fill in the address and access key on the right.')}</p>}
    {!feed&&!error&&<p className="xf-empty">{t('正在加载…首次需要几秒钟。','Loading… the first load takes a few seconds.')}</p>}
    {feed&&feed.configured&&!posts.length&&<p className="xf-empty">{t('暂无帖子。','No posts.')}</p>}
    <ol className="xf-list">{posts.map(p=><PostCard key={p.id} post={p} fresh={newSince.current>0&&p.time>newSince.current} t={t}/>)}</ol>
  </div>;
}

function PostCard({post:p,fresh,t}:{post:XPost;fresh:boolean;t:Lang}){
  const [expanded,setExpanded]=useState(false);
  const long=[...p.text].length>280||p.text.split('\n').length>8;
  return <li className={`xf-post${fresh?' fresh':''}`}>
    <Avatar src={p.avatar} name={p.name}/>
    <div className="xf-body">
      <div className="xf-meta">
        <b>{p.name}</b>{p.source==='tgb'?<span className="xf-src tgb">{t('淘股吧','Taoguba')}</span>:p.source==='tgbr'?<span className="xf-src tgb">{t('淘股吧跟帖','Taoguba reply')}</span>:<span>@{p.handle}</span>}<span>·</span><time dateTime={new Date(p.time*1000).toISOString()} title={stamp(p.time)}>{ago(p.time,t)}</time>
        {fresh&&<em>{t('新','NEW')}</em>}
        {p.retweet&&<i><Repeat2 size={13}/>{t('转推','Repost')}</i>}{p.reply&&<i><Reply size={13}/>{t('回复','Reply')}</i>}
        <a href={p.link} target="_blank" rel="noopener noreferrer" title={p.source!=='x'?t('在淘股吧打开原文','Open on Taoguba'):t('在 X 打开原帖','Open on X')}><ExternalLink size={13}/>{t('原帖','Open')}</a>
      </div>
      {p.title&&<h3 className="xf-post-title">{p.title}</h3>}
      <p className={`xf-text${long&&!expanded?' clamped':''}`}>{p.text}</p>
      {long&&<button type="button" className="xf-more" onClick={()=>setExpanded(v=>!v)}>{expanded?t('收起','Less'):t('展开全文','Show more')}</button>}
      {p.images.length>0&&<a className={`xf-media n${p.images.length}`} href={p.link} target="_blank" rel="noopener noreferrer">
        {p.images.map(src=><img key={src} src={src} alt="" loading="lazy" referrerPolicy="no-referrer"/>)}{p.video&&<span className="xf-video">▶</span>}</a>}
      {p.quote&&<blockquote className="xf-quote">{p.quote.author&&<b>{p.quote.author}</b>}<span>{p.quote.text}</span></blockquote>}
    </div>
  </li>;
}

interface PublicConfig{rsshubUrl:string;accounts:string[];hasKey:boolean;configPath:string;syncNote?:string;synced?:boolean}

/** Most of the owner's RSSHub access key, baked into private builds so a new install only types the last digits. Empty in public builds. */
const RSSHUB_KEY_PREFILL=(process.env.RSSHUB_KEY_PREFILL||'').trim();

/** Right rail: per-account status plus local settings (RSSHub address, access key, followed accounts). */
export function XFeedRail({feed,onSaved,onSyncChanged}:{feed:XFeed|null;onSaved:()=>void;onSyncChanged?:()=>void}){
  const {t}=useLanguage();
  const [cfg,setCfg]=useState<PublicConfig|null>(null);
  const [url,setUrl]=useState(''),[key,setKey]=useState(''),[accounts,setAccounts]=useState(''),[msg,setMsg]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{void (async()=>{try{const r=await fetch('/api/x-feed/config');const v=await r.json();if(r.ok){setCfg(v);setUrl(v.rsshubUrl);setAccounts(v.accounts.map(accountInput).join('\n'));}}catch{}})();},[]);
  // A private build bakes most of the access key in; the user types only the last digits and we prepend the prefix.
  const fullKey=()=>{const e=key.trim();return e&&RSSHUB_KEY_PREFILL&&e.length<RSSHUB_KEY_PREFILL.length?RSSHUB_KEY_PREFILL+e:e;};
  async function save(){
    setBusy(true);setMsg('');
    try{
      const k=fullKey();
      const body={rsshubUrl:url,accounts:accounts.split(/[\s,，]+/).filter(Boolean),...(k?{accessKey:k}:{})};
      const r=await fetch('/api/x-feed/config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const v=await r.json();if(!r.ok)throw new Error(v.error||`HTTP ${r.status}`);
      setCfg(v);setKey('');setAccounts(v.accounts.map(accountInput).join('\n'));setMsg(v.syncNote?t(`已保存到本机；云同步失败：${v.syncNote}`,`Saved locally; cloud sync failed: ${v.syncNote}`):v.synced?t('已保存并同步到云端，正在刷新…','Saved and synced; refreshing…'):t('已保存，正在刷新…','Saved; refreshing…'));onSaved();
    }catch(e){setMsg(e instanceof Error?e.message:t('保存失败','Save failed'));}
    finally{setBusy(false);}
  }
  return <aside className="analysis-rail xf-rail">
    <section className="panel xf-card">
      <h2>{t('账号状态','Accounts')}</h2>
      <ul className="xf-status">{(feed?.accounts??[]).map((a:XAccountStatus)=><li key={a.handle}>
        <Avatar src={a.avatar} name={a.name} size={26}/>
        <div><b>{chipName(a)}</b><small>{accountLabel(a.handle)}</small></div>
        <span className={a.ok?'ok':'bad'} title={a.error||''}>{a.ok?(a.latest?ago(a.latest,t):t('无帖子','No posts')):(a.stale?t('旧数据','Stale'):t('失败','Failed'))}</span>
      </li>)}</ul>
      {feed?.accounts.some(a=>!a.ok)&&<p className="xf-note">{feed.accounts.filter(a=>!a.ok).map(a=>`${accountLabel(a.handle)}：${a.error}`).join('；')}</p>}
    </section>
    <section className="panel xf-card">
      <h2>{t('设置','Settings')}</h2>
      <label>{t('关注账号（每行一个；X 填 @用户名，淘股吧发帖填 tgb:用户ID，跟帖填 tgbr:用户ID，也可直接粘贴链接）','Accounts (one per line; X as @handle, Taoguba posts as tgb:userID, replies as tgbr:userID, or paste a link)')}<textarea rows={6} value={accounts} onChange={e=>setAccounts(e.target.value)} spellCheck={false}/></label>
      <label>{t('RSSHub 地址','RSSHub address')}<input value={url} onChange={e=>setUrl(e.target.value)} placeholder="http://host:1200" spellCheck={false}/></label>
      <label>{t('访问密钥','Access key')}<span className="xf-keystate">{cfg?.hasKey?t('已保存（不显示）','Saved (hidden)'):t('未设置','Not set')}</span>
        <input type="password" value={key} onChange={e=>setKey(e.target.value)} placeholder={RSSHUB_KEY_PREFILL?t('已预设，只需输入末4位','Preset; type the last 4 digits'):cfg?.hasKey?t('留空则保持不变','Leave blank to keep'):''} autoComplete="off"/></label>
      <button type="button" className="xf-save" onClick={save} disabled={busy}><Save size={14}/>{t('保存','Save')}</button>
      {msg&&<p className="xf-note">{msg}<button type="button" onClick={()=>setMsg('')} aria-label={t('关闭','Close')}><X size={12}/></button></p>}
      <p className="xf-note">{t('数据来自你自建的 RSSHub（X 每分钟、淘股吧每10分钟更新）；密钥只保存在本机配置文件，不会发送到页面。','Data comes from your self-hosted RSSHub; the key stays in a local config file and is never sent to the page.')}</p>
    </section>
    <CloudSyncCard onChanged={()=>{onSyncChanged?.();onSaved();}}/>
  </aside>;
}
