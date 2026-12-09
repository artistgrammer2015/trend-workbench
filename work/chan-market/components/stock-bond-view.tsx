"use client";

import {useEffect, useMemo, useRef, useState} from 'react';
import {ArrowLeft, Info, Scale, TrendingUp} from 'lucide-react';
import {annualized, periodReturns, pointAtOrBefore, ratioOf, type StockBondSummary} from '@/lib/stock-bond';
import {useLanguage} from '@/lib/language';

type Range='1y'|'3y'|'5y'|'10y'|'all';
const RANGES:[Range,string,string,number][]=[['1y','1年','1Y',1],['3y','3年','3Y',3],['5y','5年','5Y',5],['10y','10年','10Y',10],['all','全部','All',0]];

const pct=(v:number|null|undefined,digits=2)=>v==null||!Number.isFinite(v)?'—':`${v>=0?'+':''}${v.toFixed(digits)}%`;
const level=(v:number)=>v.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const tone=(v:number|null|undefined)=>v==null?'':v>=0?'positive':'negative';

function useSize<T extends HTMLElement>(){
  const ref=useRef<T>(null);
  const [size,setSize]=useState({w:0,h:0});
  useEffect(()=>{
    const el=ref.current;if(!el)return;
    const ro=new ResizeObserver(([e])=>setSize({w:Math.floor(e.contentRect.width),h:Math.floor(e.contentRect.height)}));
    ro.observe(el);return ()=>ro.disconnect();
  },[]);
  return [ref,size] as const;
}

function niceTicks(lo:number,hi:number,count=4){
  const span=hi-lo||1,raw=span/count,mag=10**Math.floor(Math.log10(raw));
  const step=[1,2,2.5,5,10].map(m=>m*mag).find(s=>s>=raw)!;
  const out:number[]=[];for(let v=Math.ceil(lo/step)*step;v<=hi+1e-9;v+=step)out.push(+v.toFixed(10));
  return out;
}

/** Ascending-sorted copy of every daily ratio, for percentile lookups on hover. */
function useSortedRatios(data:StockBondSummary){
  return useMemo(()=>data.series.map(ratioOf).sort((a,b)=>a-b),[data]);
}
function percentileOf(sorted:number[],v:number){
  let lo=0,hi=sorted.length;while(lo<hi){const m=(lo+hi)>>1;if(sorted[m]<=v)lo=m+1;else hi=m;}
  return lo/sorted.length*100;
}

/** Full-width chart: both indexes (rebased to the range start) above, the ratio with its history bands below. */
export function StockBondChart({data,error,onClose}:{data:StockBondSummary|null;error:string;onClose:()=>void}){
  const {t}=useLanguage();
  const [range,setRange]=useState<Range>('all');
  const [hover,setHover]=useState<number|null>(null);
  const [ref,{w,h}]=useSize<HTMLDivElement>();
  return <>
    <div className="sb-chart-head">
      <div className="sb-chart-title">
        <button type="button" className="sb-back" onClick={onClose} title={t('返回K线','Back to chart')}><ArrowLeft size={15}/></button>
        <span className="asset-big sb-icon"><Scale size={16}/></span>
        <div><b>{t('股债对比','Stocks vs bonds')}</b><p>{t('沪深300全收益 vs 中证非纯债基','CSI 300 Total Return vs CSI Non-Pure Bond Funds')}{data&&<span> · {t('截至','as of')} {data.asOf}</span>}</p></div>
      </div>
      <div className="sb-legend"><span className="equity"><i/>{t('沪深300全收益','CSI 300 TR')}</span><span className="bond"><i/>{t('中证非纯债基','Bond funds')}</span><span className="ratio"><i/>{t('股/债比','Ratio')}</span></div>
      <div className="interval-buttons sb-ranges">{RANGES.map(([id,zh,en])=><button key={id} className={range===id?'active':''} onClick={()=>{setRange(id);setHover(null);}}>{t(zh,en)}</button>)}</div>
    </div>
    <div className="sb-chart-body" ref={ref}>
      {!data?<div className="sb-chart-empty">{error?t(`股债数据暂不可用：${error}`,`Unavailable: ${error}`):<><span className="spinner"/>{t('正在从中证指数加载历史数据','Loading history from CSI')}</>}</div>
        :w>0&&h>0&&<ChartSvg data={data} range={range} w={w} h={h} hover={hover} setHover={setHover}/>}
    </div>
  </>;
}

function ChartSvg({data,range,w,h,hover,setHover}:{data:StockBondSummary;range:Range;w:number;h:number;hover:number|null;setHover:(i:number|null)=>void}){
  const {t}=useLanguage();
  const sorted=useSortedRatios(data);
  const view=useMemo(()=>{
    const years=RANGES.find(r=>r[0]===range)![3];
    if(!years)return data.series;
    const d=new Date(data.asOf+'T00:00:00Z');d.setUTCFullYear(d.getUTCFullYear()-years);
    const start=pointAtOrBefore(data.series,d.toISOString().slice(0,10)).date;
    return data.series.filter(p=>p.date>=start);
  },[data,range]);
  const L=22,R=84,T=14,B=26,gap=26;
  const plotW=Math.max(10,w-L-R),topH=Math.max(60,(h-T-B-gap)*0.58),botH=Math.max(50,h-T-B-gap-topH);
  const botY0=T+topH+gap;
  const e0=view[0].ec,b0=view[0].bc;
  const eq=view.map(p=>p.ec/e0*1000),bd=view.map(p=>p.bc/b0*1000),rt=view.map(ratioOf);
  const x=(i:number)=>L+(view.length<2?0:i/(view.length-1))*plotW;
  const tLo=Math.min(...eq,...bd),tHi=Math.max(...eq,...bd),tPad=(tHi-tLo)*0.06||10;
  const yT=(v:number)=>T+topH-((v-(tLo-tPad))/((tHi+tPad)-(tLo-tPad)))*topH;
  const refs=[{v:data.ratioMax,label:t('最高','High'),cls:'max'},{v:data.ratioP80,label:'80%',cls:'band'},{v:data.ratioMedian,label:t('中位','Med'),cls:'median'},{v:data.ratioP20,label:'20%',cls:'band'},{v:data.ratioMin,label:t('最低','Low'),cls:'min'}];
  const rLoRaw=Math.min(...rt,data.ratioP20),rHiRaw=Math.max(...rt,data.ratioP80),rPad=(rHiRaw-rLoRaw)*0.08||0.02;
  const rLo=range==='all'?data.ratioMin-rPad:rLoRaw-rPad,rHi=range==='all'?data.ratioMax+rPad:rHiRaw+rPad;
  const yB=(v:number)=>botY0+botH-((v-rLo)/(rHi-rLo))*botH;
  const path=(vals:number[],y:(v:number)=>number)=>vals.map((v,i)=>`${i?'L':'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  // Year (or month for short ranges) gridlines.
  const xTicks=useMemo(()=>{
    const out:{i:number;label:string}[]=[];const short=view.length<300;
    let prev='';view.forEach((p,i)=>{const key=short?p.date.slice(0,7):p.date.slice(0,4);if(key!==prev){if(prev)out.push({i,label:short?p.date.slice(2,7):p.date.slice(0,4)});prev=key;}});
    const every=Math.max(1,Math.ceil(out.length/Math.max(2,Math.floor(plotW/70))));
    return out.filter((_,k)=>k%every===0);
  },[view,plotW]);
  const hv=hover!=null&&hover<view.length?hover:null;
  const onMove=(e:React.MouseEvent<SVGSVGElement>)=>{
    const rect=e.currentTarget.getBoundingClientRect();
    const i=Math.round(((e.clientX-rect.left-L)/plotW)*(view.length-1));
    setHover(i<0||i>=view.length?null:i);
  };
  const last=view.length-1,cur=hv??last,p=view[cur];
  return <div className="sb-chart-wrap">
    <svg width={w} height={h} className="sb-chart" onMouseMove={onMove} onMouseLeave={()=>setHover(null)}>
      {xTicks.map(tk=><g key={tk.i}><line className="grid" x1={x(tk.i)} x2={x(tk.i)} y1={T} y2={botY0+botH}/><text className="axis" x={x(tk.i)} y={h-8} textAnchor="middle">{tk.label}</text></g>)}
      {niceTicks(tLo-tPad,tHi+tPad).map(v=><g key={'t'+v}><line className="grid" x1={L} x2={L+plotW} y1={yT(v)} y2={yT(v)}/><text className="axis" x={L+plotW+6} y={yT(v)+4}>{v}</text></g>)}
      <text className="pane-label" x={L+4} y={T+12}>{t(`区间起点 ${view[0].date} = 1000`,`Rebased to 1000 on ${view[0].date}`)}</text>
      <path className="line bond" d={path(bd,yT)}/>
      <path className="line equity" d={path(eq,yT)}/>
      <rect className="band" x={L} width={plotW} y={yB(Math.min(data.ratioP80,rHi))} height={Math.max(0,yB(Math.max(data.ratioP20,rLo))-yB(Math.min(data.ratioP80,rHi)))}/>
      {refs.filter(r=>r.v>=rLo&&r.v<=rHi).map(r=><g key={r.cls+r.v}><line className={`ref ${r.cls}`} x1={L} x2={L+plotW} y1={yB(r.v)} y2={yB(r.v)}/><text className={`ref-label ${r.cls}`} x={L+plotW+6} y={yB(r.v)+4}>{r.label} {r.v.toFixed(2)}</text></g>)}
      <text className="pane-label" x={L+4} y={botY0+12}>{t(`股/债比（${data.baseDate} 同基期），阴影为 20%–80% 历史分位`,`Ratio (base ${data.baseDate}); shaded = 20–80th percentile`)}</text>
      <path className="line ratio" d={path(rt,yB)}/>
      <circle className="dot ratio" cx={x(last)} cy={yB(rt[last])} r={3.5}/>
      {hv!=null&&<g className="crosshair"><line x1={x(hv)} x2={x(hv)} y1={T} y2={botY0+botH}/><circle className="dot equity" cx={x(hv)} cy={yT(eq[hv])} r={3}/><circle className="dot bond" cx={x(hv)} cy={yT(bd[hv])} r={3}/><circle className="dot ratio" cx={x(hv)} cy={yB(rt[hv])} r={3}/></g>}
    </svg>
    <div className="sb-readout">
      <b>{p.date}</b>
      <span className="equity"><i/>{t('沪深300全收益','CSI 300 TR')} <em>{level(p.ec)}</em><small className={tone(eq[cur]/10-100)}>{t('区间','Range')} {pct(eq[cur]/10-100)}</small></span>
      <span className="bond"><i/>{t('中证非纯债基','Bond funds')} <em>{level(p.bc)}</em><small className={tone(bd[cur]/10-100)}>{t('区间','Range')} {pct(bd[cur]/10-100)}</small></span>
      <span className="ratio"><i/>{t('股/债比','Ratio')} <em>{rt[cur].toFixed(3)}</em><small>{t('历史分位','Pctl')} {Math.round(percentileOf(sorted,rt[cur]))}%</small></span>
    </div>
  </div>;
}

/** Right-rail details: distribution of the ratio, the two indexes and trailing returns. */
export function StockBondDetail({data,error}:{data:StockBondSummary|null;error:string}){
  const {t}=useLanguage();
  const returns=useMemo(()=>data?periodReturns(data.series):[],[data]);
  if(!data)return <section className="panel sb-panel"><div className="card-top"><span><Scale size={15}/>{t('股债对比','Stocks vs bonds')}</span></div><p className="empty-mini">{error||t('加载中…','Loading…')}</p></section>;
  const pos=(v:number)=>Math.max(0,Math.min(100,(v-data.ratioMin)/((data.ratioMax-data.ratioMin)||1)*100));
  const vs=(v:number)=>pct((data.ratio/v-1)*100,1);
  const rows:[string,number,string,string][]=[
    [t('历史最高','All-time high'),data.ratioMax,data.ratioMaxDate,'max'],
    [t('80% 分位','80th pctl'),data.ratioP80,'','band'],
    [t('中位数','Median'),data.ratioMedian,'','median'],
    [t('20% 分位','20th pctl'),data.ratioP20,'','band'],
    [t('历史最低','All-time low'),data.ratioMin,data.ratioMinDate,'min'],
  ];
  const all=returns.find(r=>r.label==='all');
  return <>
    <section className="panel sb-panel">
      <div className="card-top"><span><Scale size={15}/>{t('股债详细数据','Stocks vs bonds')}</span></div>
      <div className="sb-hero">
        <div><small>{t('当前股/债比','Current ratio')}</small><strong>{data.ratio.toFixed(3)}</strong></div>
        <div><small>{t('历史分位','Percentile')}</small><strong>{Math.round(data.percentile)}%</strong></div>
      </div>
      <div className="stock-bond-range"><div className="stock-bond-track"><i className="median" style={{left:`${pos(data.ratioMedian)}%`}}/><i className="now" style={{left:`${pos(data.ratio)}%`}}/></div>
        <div className="stock-bond-scale"><span>{t('低','Low')} <b>{data.ratioMin.toFixed(2)}</b></span><span>{t('中','Med')} <b>{data.ratioMedian.toFixed(2)}</b></span><span>{t('高','High')} <b>{data.ratioMax.toFixed(2)}</b></span></div></div>
      <table className="sb-table">
        <thead><tr><th>{t('统计','Stat')}</th><th>{t('股/债比','Ratio')}</th><th>{t('当前相对','Now vs')}</th></tr></thead>
        <tbody>{rows.map(([label,v,date,cls])=><tr key={label} className={cls}><td>{label}{date&&<small>{date}</small>}</td><td>{v.toFixed(3)}</td><td className={tone(data.ratio-v)}>{vs(v)}</td></tr>)}
          <tr className="now"><td>{t('当前','Now')}<small>{data.asOf}</small></td><td>{data.ratio.toFixed(3)}</td><td>{Math.round(data.percentile)}%</td></tr></tbody>
      </table>
      <p className="micro-copy">{t(`统计区间 ${data.baseDate} 至 ${data.asOf}，共 ${data.series.length} 个共同交易日。分位越低，股票相对债基越便宜。`,`${data.series.length} common trading days from ${data.baseDate}. Lower percentile = equities cheaper vs bond funds.`)}</p>
    </section>
    <section className="panel sb-panel">
      <div className="card-top"><span><TrendingUp size={15}/>{t('指数与区间收益','Indexes & returns')}</span></div>
      <div className="sb-legs">
        {[data.equity,data.bond].map((leg,k)=><div key={leg.code} className={k?'bond':'equity'}><span><i/><span><b>{t(leg.name,k?'Bond funds':'CSI 300 TR')}</b><small>{leg.code} · {leg.date.slice(5)}</small></span></span><span><em>{level(leg.close)}</em><small className={tone(leg.changePct)}>{pct(leg.changePct)}</small></span></div>)}
      </div>
      <table className="sb-table returns">
        <thead><tr><th>{t('区间','Period')}</th><th>{t('股票','Equity')}</th><th>{t('债基','Bonds')}</th><th>{t('差值','Diff')}</th></tr></thead>
        <tbody>{returns.map(r=><tr key={r.label}><td>{r.label==='all'?t(`${data.baseDate.slice(0,4)} 以来`,`Since ${data.baseDate.slice(0,4)}`):t(`近 ${r.label} 年`,`${r.label}Y`)}</td><td className={tone(r.equity)}>{pct(r.equity,1)}</td><td className={tone(r.bond)}>{pct(r.bond,1)}</td><td className={tone(r.equity-r.bond)}>{pct(r.equity-r.bond,1)}</td></tr>)}
          {all&&<tr className="now"><td>{t('年化','Annualized')}</td><td>{pct(annualized(all.equity,all.from,data.asOf),1)}</td><td>{pct(annualized(all.bond,all.from,data.asOf),1)}</td><td/></tr>}</tbody>
      </table>
    </section>
    <section className="panel sb-panel">
      <div className="card-top"><span><Info size={15}/>{t('计算说明','Method')}</span></div>
      <p className="micro-copy">{t(`股/债比 = 沪深300全收益 ÷ 债基指数，两者都以 ${data.baseDate} 为 1000 重新定基。历史分位为该日以来比值不高于当前值的交易日占比；换基期只会整体缩放比值，分位不变。`,`Ratio = CSI 300 TR ÷ bond-fund index, both rebased to 1000 on ${data.baseDate}. Percentile = share of days with a ratio at or below today's; it does not depend on the base date.`)}</p>
      <p className="micro-copy">{t(`债基指数用中证非纯债债券型基金指数（930897，含一级、二级债基）代替 ${data.substituteFor}；后者为 Wind 授权数据，无公开接口，因此绝对点位不同。数据：${data.source}，收盘后更新。`,`The bond leg uses CSI 930897 as a public stand-in for ${data.substituteFor}. Source: ${data.source}, updated after the close.`)}</p>
    </section>
  </>;
}
