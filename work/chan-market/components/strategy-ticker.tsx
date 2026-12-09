"use client";

import {useEffect, useState} from 'react';
import {Lightbulb} from 'lucide-react';
import {useLanguage} from '@/lib/language';

// Six ways to make money in stocks, condensed from 铁总博弈笔记 (@tieezongboyibiji).
const TIPS:[string,string][]=[
  ['① 等大跌买指数：闲钱等股灾，买宽基ETF','① Wait for a crash: buy broad-index ETFs with spare cash'],
  ['② 专注一两只做波段：涨卖跌买，做低成本','② Swing one or two stocks: keep cash, trim rallies, add on dips'],
  ['③ 攒高股息吃分红：分红再投，复利滚动','③ Collect dividends: reinvest payouts and let them compound'],
  ['④ 做事件套利：催化前布局，兑现即离场','④ Trade events: position before the catalyst, exit once priced in'],
  ['⑤ 价值投资等打折：只买龙头，便宜时重仓','⑤ Buy leaders on sale: scale in heavily when sentiment is extreme'],
  ['⑥ 赚企业成长的钱：深研行业，挖小盘成长','⑥ Own growth: deep industry work to find small caps that can multiply'],
];
const INTERVAL_MS=5000;

/** One-line rotating tip shown after the product name. Pauses on hover. */
export function StrategyTicker(){
  const {t}=useLanguage();
  const [index,setIndex]=useState(0);
  const [paused,setPaused]=useState(false);
  useEffect(()=>{
    if(paused)return;
    const id=window.setInterval(()=>setIndex(i=>(i+1)%TIPS.length),INTERVAL_MS);
    return ()=>window.clearInterval(id);
  },[paused]);
  return <div className="strategy-ticker" onMouseEnter={()=>setPaused(true)} onMouseLeave={()=>setPaused(false)}
    title={TIPS.map(([zh,en])=>t(zh,en)).join('\n')+t('\n—— 铁总博弈笔记','\n— 铁总博弈笔记')} aria-live="off">
    <Lightbulb size={14} aria-hidden="true"/>
    <div className="strategy-ticker-window">
      <div className="strategy-ticker-track" style={{transform:`translateY(-${index*100/TIPS.length}%)`}}>
        {TIPS.map(([zh,en],i)=><span key={i} aria-hidden={i!==index}>{t(zh,en)}</span>)}
      </div>
    </div>
  </div>;
}
