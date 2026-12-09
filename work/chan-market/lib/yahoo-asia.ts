import type { Candle, Instrument, Interval, MarketData } from './market-types';
import { MarketError, sanitizeCandles, stockBarClosed } from './market-data.ts';
import { equityExchangeClock, equitySessionOn } from './equity-calendar.ts';

/** Yahoo Finance chart feed for Asian listings (Korea .KS/.KQ, Tokyo .T). */
export interface YahooAsiaMarket {
  market: 'kr' | 'jp' | 'hk';
  zone: 'Asia/Seoul' | 'Asia/Tokyo' | 'Asia/Hong_Kong';
  label: string; // 韩股 / 日股 / 港股
  intervals: Interval[];
  instrument: (symbol: string, meta: YahooMeta) => Instrument;
  adjustment: string;
}
export interface YahooMeta { symbol?: string; dataGranularity?: string; exchangeTimezoneName?: string; longName?: string; shortName?: string; fullExchangeName?: string; currency?: string }
interface YahooChart { chart?: { error?: unknown; result?: { meta?: YahooMeta; timestamp?: number[]; indicators?: { quote?: { open: (number | null)[]; high: (number | null)[]; low: (number | null)[]; close: (number | null)[]; volume: (number | null)[] }[] } }[] } }
const MINUTES: Partial<Record<Interval, number>> = { '1m': 1, '5m': 5, '15m': 15, '30m': 30, '1h': 60 };
const UA = 'Mozilla/5.0 (compatible; ChanObservatory/1.0)';

export async function fetchText(url: string, encoding = 'utf-8', fetcher: typeof fetch = fetch): Promise<string> {
  let response: Response;
  try {
    response = await fetcher(url, { signal: AbortSignal.timeout(12000), headers: { 'User-Agent': UA, Accept: 'application/json,text/xml,text/plain,*/*' } });
  } catch { throw new MarketError('行情源暂时无法连接或请求超时，请重试。'); }
  if (!response.ok) throw new MarketError(response.status === 429 ? '行情源限流，请稍后重试。' : `行情源返回 HTTP ${response.status}。`, response.status === 404 ? 404 : 502, response.status);
  return new TextDecoder(encoding).decode(await response.arrayBuffer());
}

/** Native minute/hour/day bars. Yahoo labels bars by period start; the forming bar carries its last trade time. */
export async function yahooAsiaCandles(cfg: YahooAsiaMarket, symbol: string, interval: Interval, limit: number, fetcher: typeof fetch = fetch, nowMs = Date.now()): Promise<MarketData> {
  if (!(interval in MINUTES) && interval !== '1d') throw new MarketError(`Yahoo ${cfg.label}源不提供该周期。`, 422);
  const providerInterval = interval === '1h' ? '60m' : interval;
  const range = interval === '1m' ? 'range=7d' : interval === '1d' ? `period1=0&period2=${Math.floor(nowMs / 1000) + 86400}` : interval === '1h' ? 'range=730d' : 'range=60d';
  const query = `interval=${providerInterval}&${range}&includePrePost=false`;
  let host = 'query1.finance.yahoo.com', payload: YahooChart;
  const load = async () => JSON.parse(await fetchText(`https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?${query}`, 'utf-8', fetcher)) as YahooChart;
  try { payload = await load(); }
  catch (error) {
    if (error instanceof MarketError && (error.status === 404 || [403, 429].includes(error.upstreamStatus || 0))) throw error;
    host = 'query2.finance.yahoo.com';
    try { payload = await load(); } catch (retry) { if (retry instanceof MarketError) throw retry; throw new MarketError('Yahoo 返回格式异常。'); }
  }
  const result = payload?.chart?.result?.[0], meta = result?.meta;
  if (!result || !meta || payload.chart?.error) throw new MarketError(`Yahoo 未找到该${cfg.label}标的或该周期暂无数据。`, 404);
  if (meta.exchangeTimezoneName !== cfg.zone) throw new MarketError(`该代码不属于所选${cfg.label}市场，请重新选择。`, 422);
  const granularity = meta.dataGranularity;
  if (granularity && granularity !== providerInterval && !(interval === '1h' && granularity === '1h')) throw new MarketError('Yahoo 返回周期与所选周期不一致。');
  const q = result.indicators?.quote?.[0];
  if (!q || !Array.isArray(result.timestamp)) throw new MarketError('行情源缺少完整K线。');
  const now = nowMs / 1000, step = MINUTES[interval];
  const rows: Candle[] = result.timestamp.map((raw, i) => {
    // Floor the forming bar's last-trade stamp to its period start, measured from the session open.
    let time = raw;
    if (step) {
      const { date, minute } = equityExchangeClock(cfg.market, raw);
      const open = equitySessionOn(cfg.market, date).segments[0]?.start ?? 0;
      time = raw - raw % 60 - (((minute - open) % step) + step) % step * 60;
    }
    return {
      time, open: Number(q.open[i] ?? NaN), high: Number(q.high[i] ?? NaN), low: Number(q.low[i] ?? NaN), close: Number(q.close[i] ?? NaN),
      volume: Number(q.volume[i] ?? 0), closed: stockBarClosed(time, interval, cfg.market, now),
    };
  }).filter(c => {
    if (!step) return true;
    // Regular-session, clock-aligned bars only. Yahoo's Tokyo hourly bars run on the clock hour across
    // the lunch break (the 12:00 bar holds 12:30–13:00 trades); the closing-auction print is dropped.
    const { date, minute } = equityExchangeClock(cfg.market, c.time);
    const segments = equitySessionOn(cfg.market, date).segments;
    // Aligned to the session open (09:00 Seoul/Tokyo, 09:30 Hong Kong).
    return segments.length > 0 && minute >= segments[0].start && minute < segments.at(-1)!.end && (minute - segments[0].start) % step === 0;
  });
  const candles = sanitizeCandles(rows).slice(-limit);
  if (!candles.length) throw new MarketError(`Yahoo 返回的${cfg.label}K线无有效OHLC。`, 404);
  const warnings = [`${cfg.label}展示看多/看空倾向；看空信号不代表可以直接卖空。`];
  if (step) warnings.push('Yahoo 分钟K线标记周期起点，历史窗口有限（1分钟约7天、其他分钟约60天、1小时约2年）。');
  if (candles.length < 200) warnings.push(`行情源本次仅返回${candles.length}根K线，历史统计样本可能不足。`);
  return {
    instrument: cfg.instrument(symbol, meta), interval, candles,
    source: `Yahoo Finance ${cfg.label}网页行情 · ${host}`, asOf: new Date(nowMs).toISOString(),
    delayNotice: `约延迟20分钟，非交易所直连 · ${cfg.zone} 正常交易时段 · K线为周期起点`,
    adjustment: cfg.adjustment, warnings, availableIntervals: cfg.intervals,
  };
}

/** Aggregate genuine exchange-local daily OHLC into weeks/months; the first bucket is dropped as it may be partial. */
export function aggregateAsiaCalendar(market: YahooAsiaMarket['market'], daily: Candle[], interval: '1w' | '1M', now = Date.now() / 1000): Candle[] {
  const groups = new Map<string, Candle>();
  for (const c of sanitizeCandles(daily)) {
    const date = equityExchangeClock(market, c.time).date;
    let key = date.slice(0, 7);
    if (interval === '1w') { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); key = d.toISOString().slice(0, 10); }
    const prior = groups.get(key);
    if (prior) { prior.high = Math.max(prior.high, c.high); prior.low = Math.min(prior.low, c.low); prior.close = c.close; prior.volume += c.volume; }
    else groups.set(key, { ...c });
  }
  return [...groups.values()].slice(1).map(c => ({ ...c, closed: stockBarClosed(c.time, interval, market, now) }));
}

/** Yahoo-only market: native minutes/days; weeks and months aggregated from the full daily history. */
export async function yahooAsiaCalendarCandles(cfg: YahooAsiaMarket, symbol: string, interval: Interval, limit: number, fetcher: typeof fetch = fetch, nowMs = Date.now()): Promise<MarketData> {
  if (interval !== '1w' && interval !== '1M') return yahooAsiaCandles(cfg, symbol, interval, limit, fetcher, nowMs);
  const daily = await yahooAsiaCandles(cfg, symbol, '1d', 100000, fetcher, nowMs);
  const candles = aggregateAsiaCalendar(cfg.market, daily.candles, interval, nowMs / 1000).slice(-limit);
  if (!candles.length) throw new MarketError(`${cfg.label}日线不足以聚合周/月线。`, 422);
  const warnings = daily.warnings.filter(w => !/本次仅返回/.test(w));
  warnings.push(`${interval === '1w' ? '周' : '月'}线由 Yahoo 真实日线按${cfg.zone}时间聚合，已丢弃起始不完整周期。`);
  if (candles.length < 200) warnings.push(`行情源本次仅返回${candles.length}根K线，历史统计样本可能不足。`);
  return { ...daily, interval, candles, warnings };
}
