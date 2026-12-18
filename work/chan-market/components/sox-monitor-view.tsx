"use client";

import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, Cpu, Radio } from 'lucide-react';
import { useLanguage } from '@/lib/language';
import { soxBasketShare } from '@/lib/sox-stocks';
import type { SoxRefRow, SoxRow, SoxStatus, SoxSummary } from '@/lib/sox-stocks';
import type { SoxStreamStatus } from '@/lib/sox-stream';
import { sparkGeometry } from '@/lib/sox-spark';

const SPARK_W = 150, SPARK_H = 40;
/** The 24h open implied by the live price and its percent change, used as the sparkline baseline. */
const baselineOf = (price: number | null, pct: number | null) => price !== null && price > 0 && pct !== null && pct !== -100 ? price / (1 + pct / 100) : null;
/** Base intraday closes plus the live price as the moving tip. */
const sparkValues = (series: Map<string, number[]>, pair: string, price: number | null) => {
  const base = series.get(pair) ?? [];
  return price !== null && price > 0 ? [...base, price] : base;
};

/** The direction of the latest price change, with a nonce that bumps each tick so the flash animation restarts. */
function useTick(price: number | null): { dir: 'up' | 'down'; n: number } | null {
  const prev = useRef<number | null>(null);
  const [tick, setTick] = useState<{ dir: 'up' | 'down'; n: number } | null>(null);
  useEffect(() => {
    if (price === null) return;
    const p = prev.current; prev.current = price;
    if (p !== null && price !== p) setTick(t => ({ dir: price > p ? 'up' : 'down', n: (t?.n ?? 0) + 1 }));
  }, [price]);
  return tick;
}

/** A green up / red down arrow that flashes on each price refresh. */
function TickArrow({ price }: { price: number | null }) {
  const tick = useTick(price);
  if (!tick) return null;
  const Icon = tick.dir === 'up' ? ArrowUp : ArrowDown;
  return <span key={tick.n} className={`sox-tick sox-tick-${tick.dir}`}><Icon size={20} strokeWidth={3.25} /></span>;
}

function Sparkline({ values, baseline, up }: { values: number[]; baseline: number | null; up: boolean }) {
  const g = sparkGeometry(values, baseline, SPARK_W, SPARK_H);
  if (!g) return <div className="sox-spark sox-spark-empty" />;
  return <svg className="sox-spark" viewBox={`0 0 ${SPARK_W} ${SPARK_H}`} preserveAspectRatio="none" aria-hidden="true">
    {g.baseY !== null && <line className="sox-spark-base" x1={0} x2={SPARK_W} y1={g.baseY} y2={g.baseY} />}
    <path d={g.line} fill="none" strokeWidth={1.4} strokeLinejoin="round" strokeLinecap="round" className={up ? 'positive' : 'negative'} stroke="currentColor" />
  </svg>;
}

const price = (v: number | null) => v === null ? '—' : v >= 1000 ? v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v.toFixed(2);
const pct = (v: number | null) => v === null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
const toneOf = (v: number | null) => v === null ? '' : v > 0 ? 'positive' : v < 0 ? 'negative' : '';

type Lang = (zh: string, en: string) => string;
const statusLabel = (s: SoxStatus, t: Lang) => s === 'opposite' ? t('反向', 'Opposite') : s === 'diverging' ? t('背离', 'Diverging')
  : s === 'benchmark' ? t('基准', 'Benchmark') : s === 'nodata' ? t('等待', 'Waiting') : t('同步', 'In step');

function LiveBadge({ status, t }: { status: SoxStreamStatus; t: Lang }) {
  const label = status === 'live' ? t('实时', 'Live') : status === 'connecting' ? t('连接中…', 'Connecting…') : t('重连中…', 'Reconnecting…');
  return <span className={`sox-live sox-live-${status}`}><Radio size={12} />{label}</span>;
}

/** Main area: the NVDA benchmark, a divergence banner, and the live grid of all constituents. */
export function SoxMonitorPanel({ summary, status, series, onClose }: { summary: SoxSummary; status: SoxStreamStatus; series: Map<string, number[]>; onClose: () => void }) {
  const { t } = useLanguage();
  const nvda = summary.rows.find(r => r.status === 'benchmark');
  const others = summary.rows.filter(r => r.status !== 'benchmark');
  const updated = summary.asOf ? new Date(summary.asOf).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '—';
  return <div className="sox-panel">
    <header className="xf-head">
      <button type="button" className="xf-back" onClick={onClose} title={t('返回K线', 'Back to chart')}><ArrowLeft size={16} /></button>
      <div className="xf-title"><Cpu size={18} /><b>{t('费半监测', 'SOX monitor')}</b>
        <small>{t('费城半导体 · 以 NVDA 为基准的背离 · Binance 币股实时', 'Philadelphia Semiconductor · NVDA-benchmarked divergence · Binance tokenized, live')} · {updated}</small></div>
      <LiveBadge status={status} t={t} />
    </header>

    <ol className="sox-refs">{summary.refs.map(r => <SoxRefCell key={r.ticker} ref={r} series={series} t={t} />)}</ol>

    <div className="sox-top">
      <div className={`sox-bench ${toneOf(nvda?.pct ?? null)}`}>
        <span className="sox-bench-tag">{t('基准 · NVDA 英伟达', 'Benchmark · NVDA')}</span>
        <b className="sox-bench-price">{price(nvda?.price ?? null)}</b>
        <i className={`sox-bench-pct ${toneOf(nvda?.pct ?? null)}`}>{pct(nvda?.pct ?? null)}</i>
        <span className="sox-breadth">{t(`上涨 ${summary.upCount} · 下跌 ${summary.downCount} · 均值 ${pct(summary.avgPct)}`,
          `${summary.upCount} up · ${summary.downCount} down · avg ${pct(summary.avgPct)}`)}</span>
      </div>
      <div className="sox-alert">
        <h3>{t('异动（相对 NVDA）', 'Divergence vs NVDA')}</h3>
        {summary.divergers.length === 0
          ? <p className="sox-alert-none">{status === 'live' ? t('暂无明显背离，板块基本同步。', 'No notable divergence; the group is in step.') : t('正在接入实时行情…', 'Connecting to live quotes…')}</p>
          : <ul className="sox-alert-list">{summary.divergers.map(r => <li key={r.ticker} className={`sox-flag sox-${r.status}`}>
              <b>{t(r.zh, r.en)}</b><span className={toneOf(r.pct)}>{pct(r.pct)}</span>
              <em>{statusLabel(r.status, t)}</em>
              <small>{t('较 NVDA', 'vs NVDA')} {pct(r.relToNvda)}</small>
            </li>)}</ul>}
      </div>
    </div>

    <ol className="sox-grid">{others.map(r => <SoxCell key={r.ticker} row={r} series={series} t={t} />)}</ol>
  </div>;
}

function SoxRefCell({ ref: r, series, t }: { ref: SoxRefRow; series: Map<string, number[]>; t: Lang }) {
  const tag = r.kind === 'index' ? t('指数ETF', 'Index ETF') : r.kind === 'bull3x' ? t('3× 做多', '3× Bull') : t('3× 做空', '3× Bear');
  return <li className={`sox-ref sox-ref-${r.kind}`}>
    <div className="sox-ref-head"><b>{r.ticker}</b><em className={`sox-ref-tag sox-ref-tag-${r.kind}`}>{tag}</em></div>
    <div className="sox-ref-price"><b>{price(r.price)}</b><TickArrow price={r.price} /><i className={toneOf(r.pct)}>{pct(r.pct)}</i></div>
    <Sparkline values={sparkValues(series, r.pair, r.price)} baseline={baselineOf(r.price, r.pct)} up={(r.pct ?? 0) >= 0} />
    <small>{t(r.zh, r.en)}</small>
  </li>;
}

function SoxCell({ row: r, series, t }: { row: SoxRow; series: Map<string, number[]>; t: Lang }) {
  const share = soxBasketShare(r.soxxWeight);
  return <li className={`sox-cell sox-${r.status}`}>
    <div className="sox-cell-head"><b>{r.ticker}</b><small>{t(r.zh, r.en)}</small>
      <em className="sox-weight" title={t('在监测的13只中按费半指数(SOXX)修正市值权重归一化到100%的占比（近似值）', 'Share within the 13 monitored names, normalized to 100% from approximate SOXX modified-market-cap weights')}>{share.toFixed(1)}%</em>
    </div>
    <div className="sox-cell-price"><b>{price(r.price)}</b><TickArrow price={r.price} /><i className={toneOf(r.pct)}>{pct(r.pct)}</i></div>
    <Sparkline values={sparkValues(series, r.pair, r.price)} baseline={baselineOf(r.price, r.pct)} up={(r.pct ?? 0) >= 0} />
    <div className="sox-cell-foot">
      <span className={`sox-tag sox-tag-${r.status}`}>{statusLabel(r.status, t)}</span>
      <small className={toneOf(r.relToNvda)}>{r.relToNvda === null ? '' : `${t('较NVDA', 'vs NVDA')} ${pct(r.relToNvda)}`}</small>
    </div>
  </li>;
}

/** Round to 2 decimals or null. */
const round2 = (v: number | null) => v === null ? null : Math.round(v * 100) / 100;
/** Evenly sample a series (plus the live price) down to ~8 points so the model sees the shape cheaply. */
function sampleTrend(series: Map<string, number[]>, pair: string, price: number | null): number[] {
  const base = series.get(pair) ?? [];
  const vals = price !== null && price > 0 ? [...base, price] : base;
  if (vals.length <= 8) return vals.map(v => round2(v)!);
  const step = (vals.length - 1) / 7, out: number[] = [];
  for (let i = 0; i < 8; i++) out.push(round2(vals[Math.round(i * step)])!);
  return out;
}
/** US regular-session status via the America/New_York clock (holidays ignored). */
function usMarketOpen(now = new Date()): boolean {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(now).map(x => [x.type, x.value]));
  if (p.weekday === 'Sat' || p.weekday === 'Sun') return false;
  const mins = Number(p.hour) * 60 + Number(p.minute);
  return mins >= 570 && mins < 960; // 09:30–16:00 ET
}
function buildSoxContext(summary: SoxSummary, series: Map<string, number[]>) {
  // Estimated contribution to the SOXX index move: weight(%) × pct_24h / 100 (percentage points of index move).
  const contrib = (weight: number, pct: number | null) => pct === null ? null : round2(weight * pct / 100);
  const estIndexMove = round2(summary.rows.reduce((s, r) => s + (r.pct === null ? 0 : r.soxxWeight * r.pct / 100), 0));
  return {
    as_of: new Date().toISOString(),
    pct_basis: 'binance_rolling_24h',
    market_hours: usMarketOpen() ? 'us_regular_open' : 'us_closed_or_offhours',
    soxx_weight_note: '每只 soxx_weight 为该股在 iShares SOXX / 纽约半导体指数中的近似权重（%），指数按修正市值加权、定期调仓，仅供参考不精确；index_contribution_pp = soxx_weight × pct_24h / 100，表示它对指数涨跌的估算贡献（百分点）。basket_share_pct 是把这 13 只按 soxx_weight 归一化到 100% 后的篮子占比（卡片上显示的数字）。这 13 只是 SOXX 约 30 只成分的子集，故 soxx_weight 不合计 100%，而 basket_share_pct 合计 100%。',
    est_index_move_from_these_pp: estIndexMove,
    benchmark: { ticker: 'NVDA', pct_24h: round2(summary.nvdaPct), soxx_weight: summary.rows.find(r => r.ticker === 'NVDA')?.soxxWeight ?? null },
    breadth: { up: summary.upCount, down: summary.downCount, avg_pct: round2(summary.avgPct) },
    constituents: summary.rows.map(r => ({ ticker: r.ticker, name: r.zh, pct_24h: round2(r.pct), rel_to_nvda: round2(r.relToNvda), status: r.status, soxx_weight: r.soxxWeight, basket_share_pct: round2(soxBasketShare(r.soxxWeight)), index_contribution_pp: contrib(r.soxxWeight, r.pct), trend: sampleTrend(series, r.pair, r.price) })),
    references: summary.refs.map(r => ({ ticker: r.ticker, name: r.zh, kind: r.kind, pct_24h: round2(r.pct), trend: sampleTrend(series, r.pair, r.price) })),
    divergers: summary.divergers.map(r => r.ticker),
  };
}

function inline(s: string) {
  return s.split(/\*\*(.+?)\*\*/g).map((p, i) => i % 2 ? <b key={i}>{p}</b> : <span key={i}>{p}</span>);
}
function Markdownish({ text }: { text: string }) {
  return <div className="sox-ai-out">{text.split('\n').map((ln, i) => {
    const h = ln.match(/^#{1,4}\s+(.*)/); if (h) return <h4 key={i}>{h[1]}</h4>;
    const b = ln.match(/^\s*[-*]\s+(.*)/); if (b) return <p key={i} className="sox-ai-li">{inline(b[1])}</p>;
    if (!ln.trim()) return <div key={i} className="sox-ai-gap" />;
    return <p key={i}>{inline(ln)}</p>;
  })}</div>;
}

/** AI analysis of the live board via the configured LLM. */
function SoxAiPanel({ summary, series }: { summary: SoxSummary; series: Map<string, number[]> }) {
  const { t } = useLanguage();
  const [running, setRunning] = useState(false), [text, setText] = useState(''), [error, setError] = useState(''), [meta, setMeta] = useState('');
  const runRef = useRef(0);
  async function run() {
    const id = ++runRef.current;
    setRunning(true); setError('');
    try {
      const start = await fetch('/api/llm/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'sox', context: buildSoxContext(summary, series) }) });
      const started = await start.json(); if (!start.ok) throw new Error(started.error);
      for (; ;) {
        await new Promise(r => setTimeout(r, 1500));
        if (runRef.current !== id) return;
        const poll = await fetch(`/api/llm/job?id=${encodeURIComponent(started.id)}`, { cache: 'no-store' });
        const job = await poll.json();
        if (!poll.ok || job.status === 'error') throw new Error(job.error);
        if (job.status === 'done') {
          if (runRef.current === id) { setText(String(job.result.text || '')); setMeta(`${job.result.model || ''} · ${new Date(job.result.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`); }
          break;
        }
      }
    } catch (e) { if (runRef.current === id) setError(e instanceof Error && e.message ? e.message : t('AI 分析失败', 'AI analysis failed')); }
    finally { if (runRef.current === id) setRunning(false); }
  }
  return <section className="panel xf-card sox-ai">
    <h2>{t('大模型分析', 'AI analysis')}</h2>
    <button type="button" className="sox-ai-run" onClick={run} disabled={running}>{running ? t('分析中…', 'Analyzing…') : t('分析当前走势与背离', 'Analyze trend & divergence')}</button>
    {error && <p className="xf-note sox-ai-error">{error}</p>}
    {text && <Markdownish text={text} />}
    {meta && text && <p className="xf-note sox-ai-meta">{meta}</p>}
    {!text && !error && <p className="xf-note">{t('用项目已配置的 AI 模型，解读这 13 只成分股的实时走势与相对 NVDA 的背离（约需十几秒）。', 'Uses your configured AI model to read the 13 constituents’ live trend and divergence vs NVDA (~10–20s).')}</p>}
  </section>;
}

/** Right rail: AI analysis, how to read the board, the constituent list and source note. */
export function SoxMonitorRail({ summary, series }: { summary: SoxSummary; series: Map<string, number[]> }) {
  const { t } = useLanguage();
  return <aside className="analysis-rail sox-rail">
    <section className="panel xf-card">
      <h2>{t('怎么看', 'How to read')}</h2>
      <ul className="sox-legend">
        <li><span className="sox-dot sox-opposite" />{t('反向：与 NVDA 方向相反（整体涨它跌）', 'Opposite: moving against NVDA')}</li>
        <li><span className="sox-dot sox-diverging" />{t('背离：同向但与 NVDA 差距 ≥ 2 个百分点', 'Diverging: same way but ≥ 2pt gap to NVDA')}</li>
        <li><span className="sox-dot sox-aligned" />{t('同步：与 NVDA 基本一致', 'In step with NVDA')}</li>
      </ul>
    </section>
    <section className="panel xf-card">
      <h2>{t('成分股', 'Constituents')}</h2>
      <ul className="sox-list">{summary.rows.map(r => <li key={r.ticker}>
        <b>{r.ticker}</b><small>{t(r.zh, r.en)}</small>
        <span className={toneOf(r.pct)}>{pct(r.pct)}</span>
      </li>)}</ul>
    </section>
    <section className="panel xf-card">
      <h2>{t('说明', 'Notes')}</h2>
      <p className="xf-note">{t('数据为 Binance 币股（tokenized stock）实时现货，24/7 交易、价格跟踪美股标的；美股开市时段的背离最有参考价值，盘后流动性低可能偏离。仅监测，非交易建议。',
        'Quotes are Binance tokenized stocks (24/7 spot tracking the US shares). Divergence is most meaningful during US market hours; after hours is thin and may drift. Monitoring only, not trading advice.')}</p>
    </section>
    <SoxAiPanel summary={summary} series={series} />
  </aside>;
}
