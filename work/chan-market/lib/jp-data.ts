import type { Candle, Instrument, Interval, MarketData } from './market-types';
import { MarketError } from './market-data.ts';
import { aggregateAsiaCalendar, fetchText, yahooAsiaCandles, type YahooAsiaMarket } from './yahoo-asia.ts';

/** Tokyo Stock Exchange via Yahoo Finance (.T). No independent free fallback is wired. */
export const JP_INTERVALS: Interval[] = ['1m', '5m', '15m', '30m', '1h', '1d', '1w', '1M'];
const ADJUSTMENT = '按拆股调整（Yahoo收盘价口径，不含分红）；成交量单位：股';

/** symbol, "中文名 日本語 english" (underscores join a multi-word display name). */
export const JP_POPULAR: [string, string][] = [
  ['^N225', '日经225指数 日経平均 nikkei225 n225 .n225 nikkei'],
  ['^N500', '日经500指数 日経500 nikkei500 n500'],
  ['^N300', '日经300指数 日経300 nikkei300 n300'],
  ['1306.T', 'TOPIX_ETF(代指数) TOPIX連動 topix'],
  ['7203.T', '丰田汽车 トヨタ自動車 toyota'],
  ['6758.T', '索尼集团 ソニーグループ sony'],
  ['9984.T', '软银集团 ソフトバンクグループ softbank'],
  ['7974.T', '任天堂 nintendo'],
  ['8306.T', '三菱日联金融 三菱UFJ mufg'],
  ['8035.T', '东京电子 東京エレクトロン tokyo_electron'],
  ['6861.T', '基恩士 キーエンス keyence'],
  ['9983.T', '迅销(优衣库) ファーストリテイリング uniqlo fastretailing'],
  ['6501.T', '日立制作所 日立製作所 hitachi'],
  ['7011.T', '三菱重工 mitsubishi_heavy'],
  ['6857.T', '爱德万测试 アドバンテスト advantest'],
  ['1321.T', '日经225_ETF 日経225 nikkei225'],
];

export function jpInstrument(symbol: string, name: string): Instrument {
  return { id: `jp:${symbol}`, market: 'jp', symbol, name, exchange: symbol.startsWith('^') ? '日经指数' : '东证', currency: 'JPY' };
}
export function jpPopular(q: string): Instrument[] {
  const key = q.toLowerCase().replace(/[\s/]/g, '');
  return JP_POPULAR.filter(row => !key || row.join('').toLowerCase().replace(/[\s_.^]/g, '').includes(key.replace(/[.^]/g, '')))
    .map(([symbol, names]) => jpInstrument(symbol, names.split(' ')[0].replace(/_/g, ' ')));
}
const popularName = (symbol: string) => jpPopular('').find(i => i.symbol === symbol)?.name;

/** 7203, 7203.T, 7203.JP or new alphanumeric codes such as 130A. */
const JP_INDICES: Record<string, string[]> = {
  '^N225': ['N225', '.N225', 'NIKKEI', 'NIKKEI225', 'NIKKEI 225', 'NI225', '日经225', '日経平均'],
  '^N500': ['N500', '.N500', 'NIKKEI500'],
  '^N300': ['N300', '.N300', 'NIKKEI300'],
};
export function normalizeJpSymbol(input: string): string {
  const value = input.trim().toUpperCase();
  for (const [symbol, aliases] of Object.entries(JP_INDICES)) if (value === symbol || aliases.includes(value)) return symbol;
  const match = value.match(/^(\d{3}[0-9A-Z])(?:\.(T|JP|TYO))?$/);
  if (!match) throw new MarketError('请输入四位日股代码（例如 7203、6758.T）或指数 .N225。', 400);
  return `${match[1]}.T`;
}

interface YahooSearch { quotes?: { exchange?: string; quoteType?: string; symbol?: string; shortname?: string; longname?: string }[] }
/** Yahoo search understands English names and codes, not Japanese kana. */
export async function searchJp(q: string, fetcher: typeof fetch = fetch): Promise<Instrument[]> {
  const text = await fetchText(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=20&newsCount=0&enableFuzzyQuery=false`, 'utf-8', fetcher);
  let payload: YahooSearch;
  try { payload = JSON.parse(text) as YahooSearch; } catch { throw new MarketError('日股搜索返回格式异常。'); }
  return (payload.quotes ?? [])
    .filter(x => x.exchange === 'JPX' && typeof x.symbol === 'string' && /^\d{3}[0-9A-Z]\.T$/.test(x.symbol) && ['EQUITY', 'ETF'].includes(x.quoteType ?? ''))
    .map(x => jpInstrument(x.symbol!, popularName(x.symbol!) || x.shortname || x.longname || x.symbol!));
}

const JP_YAHOO: YahooAsiaMarket = {
  market: 'jp', zone: 'Asia/Tokyo', label: '日股', intervals: JP_INTERVALS, adjustment: ADJUSTMENT,
  instrument: (symbol, meta) => jpInstrument(symbol, popularName(symbol) || meta.longName || meta.shortName || symbol),
};

/** Aggregate genuine Tokyo daily OHLC into weeks/months; the first bucket is dropped as it may be partial. */
export function aggregateJpCalendar(daily: Candle[], interval: '1w' | '1M', now = Date.now() / 1000): Candle[] {
  return aggregateAsiaCalendar('jp', daily, interval, now);
}

export async function getJpCandles(symbol: string, interval: Interval, limit: number, fetcher: typeof fetch = fetch, nowMs = Date.now()): Promise<MarketData> {
  if (interval !== '1w' && interval !== '1M') return yahooAsiaCandles(JP_YAHOO, symbol, interval, limit, fetcher, nowMs);
  const daily = await yahooAsiaCandles(JP_YAHOO, symbol, '1d', 100000, fetcher, nowMs);
  const candles = aggregateJpCalendar(daily.candles, interval, nowMs / 1000).slice(-limit);
  if (!candles.length) throw new MarketError('日股日线不足以聚合周/月线。', 422);
  const warnings = daily.warnings.filter(w => !/本次仅返回/.test(w));
  warnings.push(`${interval === '1w' ? '周' : '月'}线由 Yahoo 真实日线按东京时间聚合，已丢弃起始不完整周期。`);
  if (candles.length < 200) warnings.push(`行情源本次仅返回${candles.length}根K线，历史统计样本可能不足。`);
  return { ...daily, interval, candles, warnings };
}
