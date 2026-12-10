"use client";

import {useMemo} from 'react';
import {ArrowLeft, Flame, RefreshCw, Star} from 'lucide-react';
import {useLanguage} from '@/lib/language';
import type {Instrument} from '@/lib/market-types';
import type {PopularityBoard, PopularStock} from '@/lib/tgb-popularity';
import {useDailyChanges} from '@/hooks/use-daily-changes';
import {formatChange} from '@/lib/daily-change';

export const popularInstrument=(s:PopularStock):Instrument=>({id:`cn:${s.symbol}`,market:'cn',symbol:s.symbol,name:s.name,exchange:s.exchange,currency:'CNY'});
const price=(v:number)=>v>=1000?v.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):v.toFixed(2);

/** Main area: the top 10 of 淘股吧's 1-hour popularity board, with live price and day change from the workbench's own A股 feed. */
export function PopularityPanel({board,error,loading,onReload,onClose,onOpen,starred,onStar}:{board:PopularityBoard|null;error:string;loading:boolean;onReload:()=>void;onClose:()=>void;onOpen:(i:Instrument)=>void;starred:(id:string)=>boolean;onStar:(i:Instrument)=>void}){
  const {t}=useLanguage();
  const instruments=useMemo(()=>(board?.items??[]).map(popularInstrument),[board]);
  const changes=useDailyChanges(instruments);
  const max=Math.max(1,...(board?.items??[]).map(s=>s.popularity));
  const updated=board?new Date(board.asOf).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}):'';
  return <div className="pop-panel">
    <header className="xf-head">
      <button type="button" className="xf-back" onClick={onClose} title={t('返回K线','Back to chart')}><ArrowLeft size={16}/></button>
      <div className="xf-title pop-title"><Flame size={18}/><b>{t('人气榜','Popularity')}</b><small>{board?t(`淘股吧 · 1小时榜单前十 · ${updated} 更新${board.stale?' · 暂用缓存':''}`,`Taoguba · 1-hour top 10 · ${updated}${board.stale?' · cached':''}`):''}</small></div>
      <button type="button" className="xf-refresh" onClick={onReload} disabled={loading} title={t('立即刷新','Refresh now')}><RefreshCw size={15} className={loading?'spin':''}/></button>
    </header>
    {error&&!board&&<p className="xf-empty">{t('加载失败：','Failed: ')}{error}</p>}
    {!board&&!error&&<p className="xf-empty">{t('正在加载…','Loading…')}</p>}
    {board&&!board.items.length&&<p className="xf-empty">{t('榜单暂无数据。','The board is empty.')}</p>}
    <ol className="pop-list">{(board?.items??[]).map(s=>{
      const inst=popularInstrument(s),c=changes.get(`cn:${s.symbol}`),on=starred(inst.id);
      return <li key={s.symbol} className="pop-row">
        <span className={`pop-rank${s.rank<=3?' top':''}`}>{s.rank}</span>
        <button type="button" className="pop-main" onClick={()=>onOpen(inst)} title={t('打开K线','Open chart')}>
          <span className="pop-name"><b>{s.name}</b><small>{s.symbol}</small>
            {s.board&&<em className="pop-board">{s.board}</em>}
            {s.streak>1&&<em className="pop-streak">{t(`连续上榜${s.streak}次`,`${s.streak}× in a row`)}</em>}</span>
          <span className="pop-tags">{s.concepts.map(g=><i key={g}>{g}</i>)}</span>
          {s.reason&&<span className="pop-reason">{s.reason}</span>}
        </button>
        <span className="pop-quote">{c?<><b>{price(c.price)}</b><i className={c.value>=0?'positive':'negative'}>{formatChange(c.value)}</i></>:<b>—</b>}</span>
        <span className="pop-heat" title={t(`人气值 ${s.popularity}`,`Popularity ${s.popularity}`)}><span style={{width:`${Math.max(6,s.popularity/max*100)}%`}}/><small>{s.popularity}</small></span>
        <button type="button" className={`pop-star${on?' on':''}`} onClick={()=>onStar(inst)} title={on?t('移出自选','Remove from watchlist'):t('加入自选','Add to watchlist')} aria-label={`${on?t('移出自选','Remove from watchlist'):t('加入自选','Add to watchlist')} ${s.name}`}><Star size={14} fill={on?'currentColor':'none'}/></button>
      </li>;})}</ol>
  </div>;
}

/** Right rail: which themes dominate the top 10, plus the source note. */
export function PopularityRail({board}:{board:PopularityBoard|null}){
  const {t}=useLanguage();
  const themes=useMemo(()=>{const m=new Map<string,string[]>();for(const s of board?.items??[])for(const g of s.concepts){const a=m.get(g);if(a)a.push(s.name);else m.set(g,[s.name]);}return [...m].sort((a,b)=>b[1].length-a[1].length).slice(0,8);},[board]);
  const items=board?.items??[];
  return <aside className="analysis-rail pop-rail">
    <section className="panel xf-card">
      <h2>{t('热门题材','Hot themes')}</h2>
      {!themes.length?<p className="xf-empty">{t('暂无','None yet')}</p>:<ul className="pop-themes">{themes.map(([g,names])=><li key={g}><b>{g}</b><span>{names.length}</span><small>{names.join('、')}</small></li>)}</ul>}
    </section>
    <section className="panel xf-card">
      <h2>{t('榜单概况','Overview')}</h2>
      <dl className="pop-stats">
        <div><dt>{t('连板股','Limit-up streaks')}</dt><dd>{items.filter(s=>/连板|天\d+板/.test(s.board)).length}</dd></div>
        <div><dt>{t('连续上榜','Repeat entries')}</dt><dd>{items.filter(s=>s.streak>1).length}</dd></div>
        <div><dt>{t('新上榜','New entries')}</dt><dd>{items.filter(s=>s.streak<=1).length}</dd></div>
      </dl>
      <p className="xf-note">{t('数据来自淘股吧人气榜（1小时榜单），每3分钟刷新；价格与涨跌幅取自本工具的A股行情。点股票名打开K线，星标加入自选。','Source: Taoguba popularity board (1 hour), refreshed every 3 minutes; prices come from the workbench\'s own A-share feed.')}</p>
    </section>
  </aside>;
}
