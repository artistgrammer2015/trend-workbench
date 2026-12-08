"use client";

import {useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {Bot, Check, Settings2, Sparkles, X, AlertTriangle, Loader2} from 'lucide-react';
import type {Analysis, Instrument, Interval} from '@/lib/market-types';
import type {MarketForecast} from '@/lib/forecast-types';
import {useLanguage} from '@/lib/language';
import {useDailyBars} from '@/hooks/use-daily-bars';
import {AJ_RULES, evaluateAjSignal, type AjSignal} from '@/lib/ajstock-signal';
import {barIsoDate} from '@/lib/daily-change';
import {priceText} from './terminal-chart';
import {forecastSummary} from './forecast-copy';

interface LlmConfigView {baseUrl:string;model:string;fallbackModel:string;apiKeyEnv:string;temperature:number;maxTokens:number;timeoutS:number;hasKey:boolean;keySource:'env'|'saved'|'none'}
interface AiResult {
  verdict?:'buy'|'watch'|'avoid';signal_match?:'match'|'partial'|'no_match';confidence?:number;summary?:string;
  volume_view?:string;bias_view?:string;trend_view?:string;reasons?:string[];risks?:string[];
  plan?:{entry?:string;stop?:string;take_profit?:string};data_gaps?:string[];
}
interface StoredAnalysis {result:AiResult|null;text:string;model:string;at:string;signalTime:number|null}
const STORE_KEY='chan-ai-analysis-v1';
const readStore=():Record<string,StoredAnalysis>=>{try{const v=JSON.parse(localStorage.getItem(STORE_KEY)||'{}');return v&&typeof v==='object'?v:{};}catch{return {};}};
const strings=(v:unknown)=>Array.isArray(v)?v.filter((x):x is string=>typeof x==='string'&&x.trim()!==''):[];
const pct=(v:number|null|undefined)=>v===null||v===undefined?'—':`${v>0?'+':''}${v.toFixed(2)}%`;

function signalVerdict(s:AjSignal):{tone:'pass'|'partial'|'fail'|'idle';zh:string;en:string} {
  if(s.status==='unsupported')return {tone:'idle',zh:'不适用（仅股票）',en:'Stocks only'};
  if(s.status==='insufficient')return {tone:'idle',zh:'日线数据不足',en:'Not enough daily bars'};
  if(s.passed)return {tone:'pass',zh:'符合 AJStock 买入信号',en:'Meets the AJStock buy signal'};
  if(s.corePassed)return {tone:'partial',zh:'价量条件符合，过滤项未通过',en:'Core conditions met; filters failed'};
  return {tone:'fail',zh:'不符合买入信号',en:'No buy signal'};
}

function buildContext(instrument:Instrument,signal:AjSignal,bars:{time:number;open:number;high:number;low:number;close:number;volume:number}[],interval:Interval,analysis:Analysis|null,forecast:MarketForecast|undefined) {
  const recent=bars.slice(-60);
  return {
    task:'single_stock_analysis',
    generated_at:new Date().toISOString(),
    instrument:{symbol:instrument.symbol,name:instrument.name,market:instrument.market,exchange:instrument.exchange,currency:instrument.currency},
    ajstock:{
      rules:AJ_RULES,status:signal.status,passed:signal.passed,core_passed:signal.corePassed,
      signal_date:signal.signalTime?barIsoDate(signal.signalTime,instrument.market):null,
      metrics:signal.metrics,plan:signal.plan,
      checks:signal.checks.map(c=>({item:c.label,passed:c.passed,value:c.value,threshold:c.threshold,reason:c.reason??''})),
      not_checked:signal.unchecked,notes:signal.notes,
    },
    daily_bars:recent.map((b,i)=>{const prev=i>0?recent[i-1].close:bars[bars.length-recent.length-1]?.close;return {
      date:barIsoDate(b.time,instrument.market),open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume,
      pct_change:prev?Number(((b.close/prev-1)*100).toFixed(2)):null};}),
    chart_context:analysis?{
      interval,
      chan_decision:{title:analysis.decision.title,direction:analysis.decision.direction,state:analysis.decision.state,summary:analysis.decision.summary},
      structure_bias:{long_pct:Math.round(analysis.bias.long),short_pct:Math.round(analysis.bias.short),label:analysis.bias.label},
      macd:analysis.confluence?.macd??null,volume:analysis.confluence?.volume??null,
      higher_timeframe:analysis.confluence?{interval:analysis.confluence.higher.interval,status:analysis.confluence.higher.status,direction:analysis.confluence.higher.direction}:null,
      forecast:forecast?forecastSummary(forecast,'zh'):null,
    }:null,
  };
}

export default function IntelligencePanel({instrument,interval,analysis,forecast,tabs}:{instrument:Instrument;interval:Interval;analysis:Analysis|null;forecast?:MarketForecast;tabs:ReactNode}) {
  const {language}=useLanguage();
  const t=(zh:string,en:string)=>language==='zh'?zh:en;
  const daily=useDailyBars(instrument);
  const signal=useMemo(()=>daily.data?evaluateAjSignal(daily.data.candles,instrument):null,[daily.data,instrument]);
  const verdict=signal?signalVerdict(signal):null;
  const market=instrument.market;

  const [config,setConfig]=useState<LlmConfigView|null>(null);
  const [configError,setConfigError]=useState('');
  const [settingsOpen,setSettingsOpen]=useState(false);
  const [draft,setDraft]=useState({baseUrl:'',model:'',fallbackModel:'',apiKeyEnv:'',apiKey:''});
  const [saving,setSaving]=useState(false);
  const [stored,setStored]=useState<StoredAnalysis|null>(null);
  const [running,setRunning]=useState(false);
  const [aiError,setAiError]=useState('');
  const runRef=useRef(0);

  useEffect(()=>{fetch('/api/llm/config',{cache:'no-store'}).then(async r=>{const v=await r.json();if(!r.ok)throw new Error(v.error);setConfig(v);}).catch(e=>setConfigError(e instanceof Error&&e.message?e.message:t('AI 配置读取失败','Could not read AI settings')));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);
  useEffect(()=>{setStored(readStore()[instrument.id]??null);setAiError('');setRunning(false);runRef.current++;},[instrument.id]);

  function openSettings(){
    if(config)setDraft({baseUrl:config.baseUrl,model:config.model,fallbackModel:config.fallbackModel,apiKeyEnv:config.apiKeyEnv,apiKey:''});
    setSettingsOpen(true);
  }
  async function saveSettings(clearKey=false){
    setSaving(true);setConfigError('');
    try{
      const r=await fetch('/api/llm/config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(clearKey?{...draft,apiKey:'',clearKey:true}:draft)});
      const v=await r.json();if(!r.ok)throw new Error(v.error);
      setConfig(v);setDraft(d=>({...d,apiKey:''}));if(!clearKey)setSettingsOpen(false);
    }catch(e){setConfigError(e instanceof Error?e.message:t('保存失败','Save failed'));}
    finally{setSaving(false);}
  }
  async function runAnalysis(){
    if(!signal||!daily.data)return;
    const run=++runRef.current,id=instrument.id;
    setRunning(true);setAiError('');
    try{
      const context=buildContext(instrument,signal,daily.data.candles.filter(c=>c.closed!==false),interval,analysis,forecast);
      const start=await fetch('/api/llm/analyze',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({context})});
      const started=await start.json();if(!start.ok)throw new Error(started.error);
      for(;;){
        await new Promise(r=>setTimeout(r,1500));
        if(runRef.current!==run)return;
        const poll=await fetch(`/api/llm/job?id=${encodeURIComponent(started.id)}`,{cache:'no-store'});
        const job=await poll.json();
        if(!poll.ok)throw new Error(job.error);
        if(job.status==='error')throw new Error(job.error);
        if(job.status==='done'){
          const value:StoredAnalysis={result:job.result.result,text:job.result.text,model:job.result.model,at:job.result.at,signalTime:signal.signalTime};
          const all=readStore();all[id]=value;
          try{localStorage.setItem(STORE_KEY,JSON.stringify(all));}catch{}
          if(runRef.current===run)setStored(value);
          break;
        }
      }
    }catch(e){if(runRef.current===run)setAiError(e instanceof Error&&e.message?e.message:t('AI 分析失败','AI analysis failed'));}
    finally{if(runRef.current===run)setRunning(false);}
  }

  const r=stored?.result;
  const verdictText={buy:t('可考虑买入','Consider buying'),watch:t('观察','Watch'),avoid:t('回避','Avoid')};
  const matchText={match:t('符合信号','Signal match'),partial:t('部分符合','Partial match'),no_match:t('不符合信号','No match')};

  return <section className="confluence-card intelligence-card panel" aria-label={t('智能分析','Smart analysis')}>
    <div className="card-top">{tabs}<span className="confluence-mode">{t('辅助参考','Supporting context')}</span></div>

    <div className="aj-block">
      <div className="aj-head">
        <h3>{t('AJStock 买入信号','AJStock buy signal')}</h3>
        {signal?.signalTime&&<small>{t('信号日','Signal day')} {barIsoDate(signal.signalTime,market)}</small>}
      </div>
      {!signal?<p className="empty-mini">{daily.error?`${t('日线加载失败：','Daily bars failed: ')}${daily.error}`:t('正在加载日线','Loading daily bars')}</p>:<>
        <p className={`aj-verdict ${verdict!.tone}`}>{verdict!.tone==='pass'?<Check size={16}/>:verdict!.tone==='fail'?<X size={16}/>:<AlertTriangle size={16}/>}{t(verdict!.zh,verdict!.en)}</p>
        {signal.metrics&&<dl className="aj-metrics">
          <div className={signal.metrics.fastBiasSignal?'hit':''}><dt>{t('MA20乖离','MA20 bias')}</dt><dd>{pct(signal.metrics.ma20Bias)}</dd><small>{AJ_RULES.ma20BiasMin}~{AJ_RULES.ma20BiasMax}%</small></div>
          <div className={signal.metrics.slowBiasSignal?'hit':''}><dt>{t('MA60乖离','MA60 bias')}</dt><dd>{pct(signal.metrics.ma60Bias)}</dd><small>{AJ_RULES.ma60BiasMin}~{AJ_RULES.ma60BiasMax}%</small></div>
          <div className={signal.metrics.amountRatio!==null&&signal.metrics.amountRatio>=AJ_RULES.volumeRatioMin?'hit':''}><dt>{t('量比','Volume ratio')}</dt><dd>{signal.metrics.amountRatio===null?'—':`${signal.metrics.amountRatio.toFixed(2)}×`}</dd><small>≥{AJ_RULES.volumeRatioMin}×</small></div>
          <div className={signal.metrics.closeToHigh!==null&&signal.metrics.closeToHigh>=AJ_RULES.highProximityMin?'hit':''}><dt>{t('距20日高点','vs 20-day high')}</dt><dd>{signal.metrics.closeToHigh===null?'—':`${(signal.metrics.closeToHigh*100).toFixed(1)}%`}</dd><small>≥{AJ_RULES.highProximityMin*100}%</small></div>
        </dl>}
        {signal.checks.length>0&&<ul className="aj-checks">{signal.checks.map(c=><li key={c.key} className={c.passed?'pass':'fail'} title={c.reason}>
          {c.passed?<Check size={13}/>:<X size={13}/>}<span>{c.label}</span><b>{c.value}</b><small>{c.threshold}</small></li>)}
          {signal.unchecked.map(u=><li key={u} className="unknown"><AlertTriangle size={13}/><span>{u}</span><b>{t('未检查','Not checked')}</b><small>{t('需公告数据','Needs filings data')}</small></li>)}
        </ul>}
        {signal.plan&&signal.status==='ready'&&(signal.passed||signal.corePassed)&&<p className="aj-plan">{t('参考执行：','Reference: ')}{t('次日买价 ≤ ','next-day buy ≤ ')}<b>{priceText(signal.plan.maxBuyPrice)}</b>{t(' · 硬止损 ',' · hard stop ')}<b>{priceText(signal.plan.hardStop)}</b>{t(` · 跌破MA20或MA20乖离<${AJ_RULES.biasExitBelowPct}%出场`,` · exit below MA20 or MA20 bias <${AJ_RULES.biasExitBelowPct}%`)}</p>}
        {signal.notes.map(n=><p className="micro-copy aj-note" key={n}>{n}</p>)}
      </>}
    </div>

    <div className="ai-block">
      <div className="aj-head">
        <h3><Bot size={16}/>{t('AI 个股分析','AI stock analysis')}</h3>
        <button type="button" className="ai-settings-button" onClick={()=>settingsOpen?setSettingsOpen(false):openSettings()} aria-expanded={settingsOpen} title={t('AI 设置','AI settings')}><Settings2 size={15}/></button>
      </div>
      {config&&<p className="micro-copy">{t('模型：','Model: ')}{config.model}{config.fallbackModel?` → ${config.fallbackModel}`:''} · {config.hasKey?(config.keySource==='env'?t(`密钥来自环境变量 ${config.apiKeyEnv}`,`Key from ${config.apiKeyEnv}`):t('已保存密钥','Key saved')):t('未配置密钥','No API key')}</p>}
      {settingsOpen&&<form className="ai-settings" onSubmit={e=>{e.preventDefault();void saveSettings();}}>
        <label>Base URL<input value={draft.baseUrl} onChange={e=>setDraft({...draft,baseUrl:e.target.value})} placeholder="https://api.deepseek.com/v1" required/></label>
        <label>{t('模型','Model')}<input value={draft.model} onChange={e=>setDraft({...draft,model:e.target.value})} placeholder="deepseek-chat" required/></label>
        <label>{t('备用模型','Fallback model')}<input value={draft.fallbackModel} onChange={e=>setDraft({...draft,fallbackModel:e.target.value})} placeholder={t('可留空','Optional')}/></label>
        <label>API Key<input type="password" autoComplete="off" value={draft.apiKey} onChange={e=>setDraft({...draft,apiKey:e.target.value})} placeholder={config?.keySource==='saved'?t('已保存，留空则不修改','Saved; leave blank to keep'):'sk-...'}/></label>
        <label>{t('密钥环境变量（优先）','Key environment variable (preferred)')}<input value={draft.apiKeyEnv} onChange={e=>setDraft({...draft,apiKeyEnv:e.target.value})} placeholder="DEEPSEEK_API_KEY"/></label>
        <div className="ai-settings-actions">
          <button type="submit" className="ai-primary" disabled={saving}>{t('保存','Save')}</button>
          {config?.keySource==='saved'&&<button type="button" onClick={()=>void saveSettings(true)} disabled={saving}>{t('删除已存密钥','Remove saved key')}</button>}
          <button type="button" onClick={()=>setSettingsOpen(false)}>{t('取消','Cancel')}</button>
        </div>
        <p className="micro-copy">{t('支持任何 OpenAI 兼容接口（DeepSeek、通义千问、OpenAI、本机 Magpie 等）。密钥只保存在本机，不会显示在页面上。','Any OpenAI-compatible API works. The key stays on this computer and is never shown here.')}</p>
      </form>}
      {configError&&<p className="ai-error">{configError}</p>}
      <button type="button" className="ai-run" disabled={running||!signal||signal.status==='unsupported'||!daily.data} onClick={()=>void runAnalysis()}>
        {running?<><Loader2 size={15} className="spin"/>{t('分析中…（约 10–60 秒）','Analyzing… (10–60 s)')}</>:<><Sparkles size={15}/>{stored?t('重新分析','Analyze again'):t('AI 分析这只股票','Analyze with AI')}</>}
      </button>
      {aiError&&<p className="ai-error">{aiError}</p>}
      {stored&&<div className="ai-result">
        {r?<>
          <div className="ai-verdict-row">
            {r.verdict&&<span className={`ai-verdict ${r.verdict}`}>{verdictText[r.verdict]??r.verdict}</span>}
            {r.signal_match&&<span className="ai-tag">{matchText[r.signal_match]??r.signal_match}</span>}
            {typeof r.confidence==='number'&&<span className="ai-tag">{t('把握','Confidence')} {Math.round((r.confidence>1?r.confidence/100:r.confidence)*100)}%</span>}
          </div>
          {r.summary&&<p className="ai-summary">{r.summary}</p>}
          <dl className="ai-views">
            {r.volume_view&&<div><dt>{t('量能','Volume')}</dt><dd>{r.volume_view}</dd></div>}
            {r.bias_view&&<div><dt>{t('乖离','Bias')}</dt><dd>{r.bias_view}</dd></div>}
            {r.trend_view&&<div><dt>{t('趋势','Trend')}</dt><dd>{r.trend_view}</dd></div>}
          </dl>
          {strings(r.reasons).length>0&&<><h4>{t('依据','Reasons')}</h4><ul>{strings(r.reasons).map((x,i)=><li key={i}>{x}</li>)}</ul></>}
          {strings(r.risks).length>0&&<><h4>{t('风险','Risks')}</h4><ul className="ai-risks">{strings(r.risks).map((x,i)=><li key={i}>{x}</li>)}</ul></>}
          {r.plan&&(r.plan.entry||r.plan.stop||r.plan.take_profit)&&<dl className="ai-views">
            {r.plan.entry&&<div><dt>{t('买入','Entry')}</dt><dd>{r.plan.entry}</dd></div>}
            {r.plan.stop&&<div><dt>{t('止损','Stop')}</dt><dd>{r.plan.stop}</dd></div>}
            {r.plan.take_profit&&<div><dt>{t('止盈','Exit')}</dt><dd>{r.plan.take_profit}</dd></div>}
          </dl>}
          {strings(r.data_gaps).length>0&&<p className="micro-copy">{t('数据缺口：','Data gaps: ')}{strings(r.data_gaps).join('；')}</p>}
        </>:<pre className="ai-raw">{stored.text}</pre>}
        <p className="micro-copy">{stored.model} · {new Date(stored.at).toLocaleString(language==='zh'?'zh-CN':'en-US')}{stored.signalTime&&signal?.signalTime&&stored.signalTime!==signal.signalTime?t(' · 基于较早的日线，建议重新分析',' · Based on older bars; analyze again'):''}</p>
      </div>}
      <p className="micro-copy">{t('AI 结论仅供参考，不构成投资建议。分析时会把这只股票的日线、指标和信号结果发送给你配置的模型服务。','AI output is for reference only and is not investment advice. The stock’s bars, indicators and signal results are sent to the model service you configure.')}</p>
    </div>
  </section>;
}
