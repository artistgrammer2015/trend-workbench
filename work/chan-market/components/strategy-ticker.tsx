"use client";

import {useEffect, useRef, useState} from 'react';
import {Lightbulb} from 'lucide-react';
import {useLanguage} from '@/lib/language';

// Six ways to make money in stocks, condensed from 铁总博弈笔记 (@tieezongboyibiji).
const TIEZONG:[string,string][]=[
  ['① 等大跌买指数：闲钱等股灾，买宽基ETF','① Wait for a crash: buy broad-index ETFs with spare cash'],
  ['② 专注一两只做波段：涨卖跌买，做低成本','② Swing one or two stocks: keep cash, trim rallies, add on dips'],
  ['③ 攒高股息吃分红：分红再投，复利滚动','③ Collect dividends: reinvest payouts and let them compound'],
  ['④ 做事件套利：催化前布局，兑现即离场','④ Trade events: position before the catalyst, exit once priced in'],
  ['⑤ 价值投资等打折：只买龙头，便宜时重仓','⑤ Buy leaders on sale: scale in heavily when sentiment is extreme'],
  ['⑥ 赚企业成长的钱：深研行业，挖小盘成长','⑥ Own growth: deep industry work to find small caps that can multiply'],
];
// 🔟老板's five trading rules.
const BOSS10:[string,string][]=[
  ['🔟老板 1 止损是核心，让你活下去','🔟 Rule 1 · Stop-losses are the core: they keep you alive'],
  ['🔟老板 2 做趋势，让利润跑：意外之财多来自没预判到的走势','🔟 Rule 2 · Ride trends, let profits run: windfalls come from moves you never predicted'],
  ['🔟老板 3 别追新闻，做情绪转折：低位都是利空，高位都是利好','🔟 Rule 3 · Trade sentiment turns, not news: lows are full of bad news, highs of good news'],
  ['🔟老板 4 等右侧确认再进，不抢左侧最低点','🔟 Rule 4 · Enter on right-side confirmation; don’t try to catch the bottom'],
  ['🔟老板 5 别把身家押在一个品种上，哪里有波动就去哪里','🔟 Rule 5 · Never bet everything on one market; go where the volatility is'],
];
// leto_bao's three deepest lessons of 2026 (overarching: protect capital above all).
const LETO:[string,string][]=[
  ['leto_bao 1 下降通道绝不死扛：对冲只是减震器、改不了下行，进通道立刻跑，不吃鱼尾。比如7月存储SKHY、MU','leto_bao 1 · Never hold through a downtrend: a hedge only cushions, it won’t reverse the fall—exit on the break, skip the last bite (e.g. July storage SKHY/MU)'],
  ['leto_bao 2 不碰困境反转：故事胜率低、看不到底，风险与回报完全不成正比。比如赌NFLX不收购华纳、NVDA','leto_bao 2 · Skip turnaround bets: low odds, no visible bottom, reward never matches the risk (e.g. betting NFLX won’t buy Warner, NVDA)'],
  ['leto_bao 3 只做主流、不恋过气票：再深的护城河、再便宜的估值，不是主流照样跌。主流如上半年光存、下半年防御股、近一月ANT；过气如ASML、TSM，护城河再深也跌','leto_bao 3 · Trade only what’s in favor: even deep moats and cheap valuations keep falling once out of fashion. In favor: H1 optical-storage, H2 defensives, ANT this past month; out of favor: ASML, TSM—fall despite the moat'],
];
const TIPS=[...TIEZONG,...BOSS10,...LETO];
const TITLE:[string,string]=[
  [...TIEZONG.map(([zh])=>zh),'—— 铁总博弈笔记','',...BOSS10.map(([zh])=>zh),'—— 🔟老板的交易规则','',...LETO.map(([zh])=>zh),'—— leto_bao 的 2026 三条教训（总纲：保住本金）'].join('\n'),
  [...TIEZONG.map(([,en])=>en),'— 铁总博弈笔记','',...BOSS10.map(([,en])=>en),'— 🔟老板’s trading rules','',...LETO.map(([,en])=>en),'— leto_bao’s three lessons of 2026 (above all: protect your capital)'].join('\n'),
];
const INTERVAL_MS=5000,HOLD_MS=1200,TAIL_MS=1500,SCROLL_PX_PER_S=40;

/** One-line rotating tip shown after the product name. A tip wider than the slot scrolls sideways to its end before
 * the next one. Pauses on hover. */
export function StrategyTicker(){
  const {t}=useLanguage();
  const [index,setIndex]=useState(0);
  const [paused,setPaused]=useState(false);
  const [shift,setShift]=useState(0);
  const track=useRef<HTMLDivElement>(null);
  const label=t(...TIPS[index]);
  useEffect(()=>{
    setShift(0);
    const span=track.current?.children[index] as HTMLElement|undefined,text=span?.firstElementChild as HTMLElement|null|undefined;
    const overflow=span&&text?Math.max(0,Math.ceil(text.scrollWidth-span.clientWidth)):0;
    if(paused)return;
    const scrollMs=overflow/SCROLL_PX_PER_S*1000;
    const start=overflow?window.setTimeout(()=>setShift(overflow),HOLD_MS):undefined;
    const next=window.setTimeout(()=>setIndex(i=>(i+1)%TIPS.length),overflow?Math.max(INTERVAL_MS,HOLD_MS+scrollMs+TAIL_MS):INTERVAL_MS);
    return ()=>{window.clearTimeout(start);window.clearTimeout(next);};
  },[index,paused,label]);
  const scrollMs=shift/SCROLL_PX_PER_S*1000;
  return <div className="strategy-ticker" onMouseEnter={()=>setPaused(true)} onMouseLeave={()=>setPaused(false)}
    title={t(...TITLE)} aria-live="off">
    <Lightbulb size={14} aria-hidden="true"/>
    <div className="strategy-ticker-window">
      <div ref={track} className="strategy-ticker-track" style={{transform:`translateY(-${index*100/TIPS.length}%)`}}>
        {TIPS.map(([zh,en],i)=><span key={i} aria-hidden={i!==index}><em style={i===index&&shift?{transform:`translateX(-${shift}px)`,transition:`transform ${scrollMs}ms linear`}:undefined}>{t(zh,en)}</em></span>)}
      </div>
    </div>
  </div>;
}
