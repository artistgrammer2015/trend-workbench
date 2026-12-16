import type { Candle, Instrument, Interval, MarketData } from './market-types';
import { MarketError, sanitizeCandles, stockBarClosed } from './market-data.ts';
import { chooseEquityHistory } from './equity-history.ts';
import { fetchText, yahooAsiaCandles, type YahooAsiaMarket } from './yahoo-asia.ts';
import { fillKrRealtimeTail, parseNaverKrMinutes, type KrMinute } from './kr-realtime.ts';

/** Korea Exchange (KOSPI / KOSDAQ) via public web endpoints: Yahoo Finance and Naver Finance. */
export const KR_INTERVALS: Interval[] = ['1m', '5m', '15m', '30m', '1h', '1d', '1w', '1M'];

/** Popular listings: symbol, "中文名 한국어", board. The first token is the display name. */
export const KR_POPULAR: [string, string, string][] = [
  ['^KS11', '韩国综合指数_KOSPI 코스피 .KOSPI ks11', 'KRX指数'],
  ['^KQ11', 'KOSDAQ指数 KOSDAQ 코스닥 .KOSDAQ kq11', 'KRX指数'],
  ['^KS200', 'KOSPI200指数 KOSPI200 코스피200 kpi200 ks200', 'KRX指数'],
  ['005930.KS', '三星电子 삼성전자 samsung', 'KOSPI'],
  ['000660.KS', 'SK海力士 SK하이닉스 hynix', 'KOSPI'],
  ['373220.KS', 'LG新能源 LG에너지솔루션', 'KOSPI'],
  ['207940.KS', '三星生物 삼성바이오로직스', 'KOSPI'],
  ['005380.KS', '现代汽车 현대차 hyundai', 'KOSPI'],
  ['012450.KS', '韩华航空航天 한화에어로스페이스 hanwha', 'KOSPI'],
  ['035420.KS', 'NAVER 네이버', 'KOSPI'],
  ['035720.KS', 'Kakao 카카오', 'KOSPI'],
  ['068270.KS', '赛尔群 셀트리온 celltrion', 'KOSPI'],
  ['105560.KS', 'KB金融 KB금융', 'KOSPI'],
  ['247540.KQ', 'EcoPro_BM 에코프로비엠 ecopro', 'KOSDAQ'],
  ['069500.KS', 'KODEX200_ETF KODEX200', 'KOSPI'],
];

export function krInstrument(symbol: string, name: string, exchange?: string): Instrument {
  return { id: `kr:${symbol}`, market: 'kr', symbol, name, exchange: exchange || (symbol.startsWith('^') ? 'KRX指数' : symbol.endsWith('.KQ') ? 'KOSDAQ' : 'KOSPI'), currency: 'KRW' };
}
export function krPopular(q: string): Instrument[] {
  const key = q.toLowerCase().replace(/[\s/]/g, '');
  return KR_POPULAR.filter(row => !key || (row[0] + row[1]).toLowerCase().replace(/[\s_.^]/g, '').includes(key.replace(/[.^]/g, '')))
    .map(([symbol, names, board]) => krInstrument(symbol, names.split(' ')[0].replace(/_/g, ' '), board));
}

/** Market indices: Yahoo symbol (canonical) ↔ Naver index code, plus accepted aliases. */
const KR_INDICES: Record<string, { naver: string; aliases: string[] }> = {
  '^KS11': { naver: 'KOSPI', aliases: ['KOSPI', '.KOSPI', 'KS11', '.KS11', 'KOSPI指数'] },
  '^KQ11': { naver: 'KOSDAQ', aliases: ['KOSDAQ', '.KOSDAQ', 'KQ11', '.KQ11'] },
  '^KS200': { naver: 'KPI200', aliases: ['KOSPI200', '.KOSPI200', 'KPI200', 'KS200', '.KS200', 'KOSPI 200'] },
};
export const isKrIndex = (symbol: string) => symbol in KR_INDICES;
/** Naver chart code: the six-digit listing code, or the index code. */
export const naverKrCode = (symbol: string) => KR_INDICES[symbol]?.naver ?? symbol.slice(0, 6);

/** 000660, 000660.KS, KS000660, 247540.KQ, or an index (^KS11 / .KOSPI / KOSDAQ / KOSPI200). */
export function normalizeKrSymbol(input: string): string {
  const raw = input.trim().toUpperCase();
  for (const [symbol, { naver, aliases }] of Object.entries(KR_INDICES)) if (raw === symbol || raw === naver || aliases.includes(raw)) return symbol;
  const value = raw.replace(/^A(?=\d{6}$)/, '');
  const match = value.match(/^(?:(KS|KQ))?([0-9][0-9A-Z]{5})(?:\.(KS|KQ|KO|KOSPI|KOSDAQ))?$/);
  if (!match) throw new MarketError('请输入六位韩股代码，例如 005930、000660.KS、247540.KQ。', 400);
  const suffix = match[3] === 'KOSDAQ' ? 'KQ' : match[3] === 'KOSPI' || match[3] === 'KO' ? 'KS' : match[3];
  if (match[1] && suffix && match[1] !== suffix) throw new MarketError('韩股代码前后缀不一致。', 400);
  return `${match[2]}.${match[1] || suffix || 'KS'}`;
}

interface NaverSuggest { items?: { code?: string; name?: string; typeCode?: string; nationCode?: string; category?: string }[] }
/** Naver autocomplete understands Korean names, English names and codes. */
export async function searchKr(q: string, fetcher: typeof fetch = fetch): Promise<Instrument[]> {
  const text = await fetchText(`https://ac.stock.naver.com/ac?q=${encodeURIComponent(q)}&target=stock`, 'utf-8', fetcher);
  let payload: NaverSuggest;
  try { payload = JSON.parse(text) as NaverSuggest; } catch { throw new MarketError('韩股搜索返回格式异常。'); }
  return (payload.items ?? [])
    .filter(i => i.nationCode === 'KOR' && typeof i.code === 'string' && /^[0-9][0-9A-Z]{5}$/.test(i.code) && (i.typeCode === 'KOSPI' || i.typeCode === 'KOSDAQ'))
    .map(i => krInstrument(`${i.code}.${i.typeCode === 'KOSDAQ' ? 'KQ' : 'KS'}`, i.name || i.code!, i.typeCode));
}

const seoulStamp = (date: string, time = '09:00') => Date.parse(`${date}T${time}:00+09:00`) / 1000;

/** Parse Naver fchart XML rows: `YYYYMMDD|open|high|low|close|volume`. Weekly/monthly rows carry the period's last trading date. */
export function parseNaverChart(xml: string): { name?: string; rows: { date: string; open: number; high: number; low: number; close: number; volume: number }[] } {
  const name = xml.match(/<chartdata[^>]*\bname="([^"]*)"/)?.[1];
  const rows = [...xml.matchAll(/<item\s+data="([^"]*)"/g)].map(m => m[1].split('|')).filter(r => /^\d{8}$/.test(r[0]) && r.length >= 6)
    .map(r => ({ date: `${r[0].slice(0, 4)}-${r[0].slice(4, 6)}-${r[0].slice(6, 8)}`, open: Number(r[1]), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]), volume: Number(r[5]) }));
  return { name, rows };
}

export async function naverKrCandles(symbol: string, interval: '1d' | '1w' | '1M', limit: number, fetcher: typeof fetch = fetch, nowMs = Date.now()): Promise<MarketData> {
  const code = naverKrCode(symbol), index = isKrIndex(symbol), timeframe = interval === '1d' ? 'day' : interval === '1w' ? 'week' : 'month';
  const xml = await fetchText(`https://fchart.stock.naver.com/sise.nhn?symbol=${code}&timeframe=${timeframe}&count=${Math.min(2000, limit)}&requestType=0`, 'euc-kr', fetcher);
  const { name, rows } = parseNaverChart(xml);
  if (!rows.length) throw new MarketError('Naver 未收录该韩股代码或该周期暂无行情。', 404);
  const now = nowMs / 1000;
  const candles = sanitizeCandles(rows.map(r => {
    const time = seoulStamp(r.date);
    return { time, open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume, closed: stockBarClosed(time, interval, 'kr', now) };
  })).slice(-limit);
  if (!candles.length) throw new MarketError('Naver 返回的韩股K线无有效OHLC。', 404);
  const warnings = ['韩股展示看多/看空倾向；看空信号不代表可以直接卖空。'];
  if (interval !== '1d') warnings.push(`${interval === '1w' ? '周' : '月'}线由 Naver 按周期最后交易日标记；当前周期在收盘后才确认。`);
  if (candles.length < 200) warnings.push(`行情源本次仅返回${candles.length}根K线，历史统计样本可能不足。`);
  return {
    instrument: krInstrument(symbol, popularName(symbol) || name || code), interval, candles,
    source: 'Naver 증권 K线 · fchart.stock.naver.com', asOf: new Date(nowMs).toISOString(),
    delayNotice: '公开网页行情可能延迟 · Asia/Seoul · 日/周/月K线',
    adjustment: index ? '指数点位，不复权；成交量为来源口径' : '按拆股等公司行动复权（Naver 수정주가，不含分红）；成交量同步调整，单位：股', warnings, availableIntervals: KR_INTERVALS,
  };
}
function popularName(symbol: string): string | undefined {
  return krPopular('').find(i => i.symbol === symbol)?.name;
}

const KR_YAHOO: YahooAsiaMarket = {
  market: 'kr', zone: 'Asia/Seoul', label: '韩股', intervals: KR_INTERVALS, adjustment: '来源原始OHLC（不复权）；成交量单位：股',
  instrument: (symbol, meta) => krInstrument(symbol, popularName(symbol) || meta.longName || meta.shortName || symbol, symbol.startsWith('^') ? 'KRX指数' : meta.fullExchangeName === 'KOSDAQ' ? 'KOSDAQ' : 'KOSPI'),
};
export function yahooKrCandles(symbol: string, interval: Interval, limit: number, fetcher: typeof fetch = fetch, nowMs = Date.now()): Promise<MarketData> {
  return yahooAsiaCandles(KR_YAHOO, symbol, interval, limit, fetcher, nowMs);
}

/** Today's real-time minute OHLC from Naver (stocks and the three indices). */
export async function loadNaverKrMinutes(symbol: string, fetcher: typeof fetch = fetch): Promise<KrMinute[]> {
  const text = await fetchText(`https://api.stock.naver.com/chart/domestic/${isKrIndex(symbol) ? 'index' : 'item'}/${naverKrCode(symbol)}/minute`, 'utf-8', fetcher);
  try { return parseNaverKrMinutes(JSON.parse(text)); } catch { return []; }
}

/** Daily/weekly/monthly prefer Naver's deep history (Yahoo daily competes); minutes use Yahoo. Sources are never spliced. */
export async function getKrCandles(symbol: string, interval: Interval, limit: number): Promise<MarketData> {
  const calendar = interval === '1d' || interval === '1w' || interval === '1M';
  const candidates: (() => Promise<MarketData>)[] = calendar
    ? [() => naverKrCandles(symbol, interval, limit), ...(interval === '1d' ? [() => yahooKrCandles(symbol, interval, limit)] : [])]
    : [() => yahooKrCandles(symbol, interval, limit)];
  const results = await Promise.allSettled(candidates.map(c => c()));
  const data = results.flatMap(r => r.status === 'fulfilled' ? [r.value] : []);
  // Naver may name the listing in Korean; keep one identity so the selector accepts both feeds.
  const best = chooseEquityHistory(data.map(d => ({ ...d, instrument: { ...d.instrument, symbol } })));
  if (best && !calendar) return fillKrRealtimeTail(best, await loadNaverKrMinutes(symbol).catch(() => []), Date.now() / 1000);
  if (best) return best;
  const errors = results.flatMap(r => r.status === 'rejected' ? [r.reason as unknown] : []);
  const error = errors.find(e => e instanceof MarketError && e.status === 404) ?? errors[0];
  if (error instanceof MarketError) throw error;
  throw new MarketError('该韩股标的在当前周期暂时没有可用行情。');
}
