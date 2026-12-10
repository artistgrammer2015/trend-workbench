"use client";

import {useMemo, useState} from 'react';
import {ArrowLeft, CalendarDays, ChevronLeft, ChevronRight, RefreshCw} from 'lucide-react';
import {useLanguage} from '@/lib/language';
import {eventsOn, monthGrid, type CalEvent, type CalMonth} from '@/lib/econ-calendar';

export type CalFilter='all'|'key'|'data'|'meeting'|'event';
const WEEK_ZH=['一','二','三','四','五','六','日'],WEEK_EN=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const LEVEL_ZH={3:'重大',2:'关注',1:'一般'} as const,LEVEL_EN={3:'Major',2:'Notable',1:'Minor'} as const;

export const matchesFilter=(e:CalEvent,f:CalFilter)=>f==='all'||(f==='key'?e.importance===3:f==='data'?e.kind==='data':f==='meeting'?e.kind==='meeting'||e.kind==='forum':e.kind==='event'||e.kind==='fed');

/** Today in China (the source's calendar is Beijing dates). */
export function calendarToday(now=Date.now()){const d=new Date(now+8*3600_000);return d.toISOString().slice(0,10);}
export function shiftMonth(month:string,by:number){const [y,m]=month.split('-').map(Number);const d=new Date(Date.UTC(y,m-1+by,1));return d.toISOString().slice(0,7);}

/** One line per indicator in a day cell: CPI 同比/环比/核心 releases collapse to one label, strongest first. */
export function cellLines(events:CalEvent[]):{label:string;importance:number;count:number}[]{
  const map=new Map<string,{label:string;importance:number;count:number}>();
  for(const e of events){const k=e.kind==='data'?e.short:e.id;const v=map.get(k);if(v){v.count++;v.importance=Math.max(v.importance,e.importance);}else map.set(k,{label:e.kind==='data'?e.short:e.title,importance:e.importance,count:1});}
  return [...map.values()].sort((a,b)=>b.importance-a.importance);
}

export function EconCalendarPanel({month,onMonth,data,error,loading,selected,onSelect,filter,onFilter,onReload,onClose}:{month:string;onMonth:(m:string)=>void;data:CalMonth|null;error:string;loading:boolean;selected:string;onSelect:(d:string)=>void;filter:CalFilter;onFilter:(f:CalFilter)=>void;onReload:()=>void;onClose:()=>void}){
  const {t,language}=useLanguage();
  const today=calendarToday();
  const grid=useMemo(()=>monthGrid(month),[month]);
  const byDay=useMemo(()=>{const m=new Map<string,CalEvent[]>();for(const e of data?.events??[]){if(!matchesFilter(e,filter))continue;const a=m.get(e.start);if(a)a.push(e);else m.set(e.start,[e]);}return m;},[data,filter]);
  const [y,mo]=month.split('-').map(Number);
  const filters:[CalFilter,string,string][]=[['all','全部','All'],['key','重大','Major'],['data','经济数据','Data'],['meeting','会议论坛','Meetings'],['event','政策事件','Events']];
  const max=6;
  return <div className="cal-panel">
    <header className="xf-head">
      <button type="button" className="xf-back" onClick={onClose} title={t('返回K线','Back to chart')}><ArrowLeft size={16}/></button>
      <div className="xf-title cal-title"><CalendarDays size={18}/><b>{t('财经日历','Economic calendar')}</b><small>{data?t(`${data.source} · 本月视图 ${data.events.length} 项${data.stale?' · 暂用缓存':''}`,`Eastmoney · ${data.events.length} items${data.stale?' · cached':''}`):''}</small></div>
      <button type="button" className="xf-refresh" onClick={onReload} disabled={loading} title={t('立即刷新','Refresh now')}><RefreshCw size={15} className={loading?'spin':''}/></button>
    </header>
    <div className="cal-month">
      <div className="cal-month-head">
        <button type="button" onClick={()=>onMonth(shiftMonth(month,-1))} aria-label={t('上个月','Previous month')}><ChevronLeft size={18}/></button>
        <h2>{language==='zh'?`${y}年${mo}月`:new Date(Date.UTC(y,mo-1,1)).toLocaleString('en-US',{month:'long',year:'numeric',timeZone:'UTC'})}</h2>
        <button type="button" onClick={()=>onMonth(shiftMonth(month,1))} aria-label={t('下个月','Next month')}><ChevronRight size={18}/></button>
        <button type="button" className="cal-today" onClick={()=>{onMonth(today.slice(0,7));onSelect(today);}}>{t('今天','Today')}</button>
        <nav className="cal-filters" aria-label={t('筛选','Filter')}>{filters.map(([id,zh,en])=><button type="button" key={id} className={filter===id?'active':''} aria-pressed={filter===id} onClick={()=>onFilter(id)}>{t(zh,en)}</button>)}</nav>
      </div>
      <div className="cal-week" aria-hidden="true">{(language==='zh'?WEEK_ZH:WEEK_EN).map((w,i)=><span key={w} className={i>=5?'weekend':''}>{language==='zh'?`周${w}`:w}</span>)}</div>
      {error&&!data&&<p className="xf-empty">{t('加载失败：','Failed: ')}{error}</p>}
      <div className="cal-grid" role="grid" aria-busy={!data&&!error}>
        {grid.days.map((d,i)=>{
          const lines=cellLines(byDay.get(d)??[]),inMonth=d.slice(0,7)===month,dow=i%7;
          return <button type="button" role="gridcell" key={d} aria-selected={d===selected} onClick={()=>onSelect(d)}
            className={`cal-cell${inMonth?'':' out'}${dow>=5?' weekend':''}${d===today?' today':''}${d===selected?' selected':''}`}>
            <span className="cal-day"><b>{Number(d.slice(8))}</b>{d===today&&<em>{t('今天','Today')}</em>}{lines.some(l=>l.importance===3)&&<i className="cal-hot" title={t('有重大事件','Major events')}/>}</span>
            <ul>{lines.slice(0,lines.length>max?max-1:max).map(l=><li key={l.label} className={`lv${l.importance}`} title={l.label}>{l.label}{l.count>1&&<small>×{l.count}</small>}</li>)}</ul>
            {lines.length>max&&<span className="cal-more">{t(`+${lines.length-max+1} 项`,`+${lines.length-max+1} more`)}</span>}
          </button>;
        })}
      </div>
      <p className="cal-legend"><span className="lv3">{t('重大','Major')}</span><span className="lv2">{t('关注','Notable')}</span><span className="lv1">{t('一般','Minor')}</span>{t('　日期为北京时间；多日会议标在开始日，点日期看当天全部事项。','　Beijing dates; multi-day events sit on their first day. Click a day for its full list.')}</p>
    </div>
  </div>;
}

const md=(d:string)=>d.slice(5).replace('-','/');
/** Beijing time of an event as shown on a given day: "21:30", "03:00 – 次日03:00", or the date span for multi-day items. */
export function eventWhen(e:CalEvent,day:string):{time:string;span:string}{
  if(e.end===e.start)return {time:e.startTime&&e.endTime&&e.endTime!==e.startTime?`${e.startTime}–${e.endTime}`:e.startTime,span:''};
  const from=`${md(e.start)}${e.startTime?' '+e.startTime:''}`,to=`${md(e.end)}${e.endTime?' '+e.endTime:''}`;
  return {time:day===e.start&&e.startTime?`${e.startTime} 开始`:day===e.end&&e.endTime?`${e.endTime} 结束`:'',span:`${from} – ${to}`};
}

function EventItem({e,day}:{e:CalEvent;day:string}){
  const {t}=useLanguage();
  const [open,setOpen]=useState(false);
  const when=eventWhen(e,day);
  return <li className={`cal-item lv${e.importance}`}>
    <div className="cal-item-meta">{when.time?<span className="cal-time">{when.time}</span>:<span className="cal-time none">{t('全天','All day')}</span>}<span className={`cal-tag ${e.kind}`}>{e.typeLabel}</span>{e.region&&<span>{e.region}</span>}{e.period&&<span>{t('报告期 ','Period ')}{e.period}</span>}</div>
    <b>{e.kind==='data'?e.title:e.name}</b>
    {when.span&&<small className="cal-span">{t('时间：','When: ')}{when.span}{t('（北京时间）',' (Beijing)')}</small>}
    {e.content&&<p className={open?'':'clamped'} onClick={()=>setOpen(v=>!v)} title={open?'':t('点击展开','Click to expand')}>{e.content}</p>}
    {e.sponsor&&<small>{t('主办：','Host: ')}{e.sponsor}</small>}
  </li>;
}

export function EconCalendarRail({data,selected}:{data:CalMonth|null;selected:string}){
  const {t,language}=useLanguage();
  // Within each level, timed items run in clock order and all-day items come last.
  const items=useMemo(()=>data?eventsOn(data.events,selected).map(e=>({e,at:eventWhen(e,selected).time||'99'})).sort((a,b)=>a.at.localeCompare(b.at)).map(x=>x.e):[],[data,selected]);
  const date=new Date(`${selected}T00:00:00Z`);
  const head=language==='zh'?`${date.getUTCMonth()+1}月${date.getUTCDate()}日 周${WEEK_ZH[(date.getUTCDay()+6)%7]}`:date.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric',timeZone:'UTC'});
  const levels=([3,2,1] as const).map(lv=>[lv,items.filter(e=>e.importance===lv)] as const).filter(([,a])=>a.length);
  return <aside className="analysis-rail cal-rail">
    <section className="panel xf-card cal-day-card">
      <h2>{head}<small>{t(`${items.length} 项 · 北京时间`,`${items.length} items · Beijing time`)}</small></h2>
      {!data?<p className="xf-empty">{t('正在加载…','Loading…')}</p>:!items.length?<p className="xf-empty">{t('这一天没有收录事项。','Nothing scheduled.')}</p>:
        levels.map(([lv,list])=><div key={lv} className="cal-level"><h3 className={`lv${lv}`}>{language==='zh'?LEVEL_ZH[lv]:LEVEL_EN[lv]}<small>{list.length}</small></h3><ul>{list.map(e=><EventItem key={e.id} e={e} day={selected}/>)}</ul></div>)}
      <p className="xf-note">{t('数据来自东方财富财经日历（data.eastmoney.com/cjrl），重要程度由本工具按国家和指标归类，仅供参考。','Data: Eastmoney economic calendar. Importance is this tool\'s own grouping by country and indicator.')}</p>
    </section>
  </aside>;
}
