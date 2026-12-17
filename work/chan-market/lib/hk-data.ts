import type { Instrument, Interval, MarketData } from './market-types';
import { MarketError, sanitizeCandles, stockBarClosed } from './market-data.ts';
import { fillHkDailyGaps, fillHkRealtimeTail, loadTencentHkDaily, loadTencentHkMinutes } from './hk-realtime.ts';
import { aggregateAsiaCalendar, fetchText, yahooAsiaCalendarCandles, type YahooAsiaMarket } from './yahoo-asia.ts';

/**
 * Hong Kong Exchange via Yahoo Finance (.HK), split-adjusted. Tencent serves Chinese-name search only:
 * its HK K-lines are not split-adjusted (Tencent's 2014 5:1 split still shows as 504 HKD), which would draw fake gaps.
 */
export const HK_INTERVALS: Interval[] = ['1m', '5m', '15m', '30m', '1h', '1d', '1w', '1M'];
const ADJUSTMENT = '按拆股调整（Yahoo收盘价口径，不含分红）；成交量单位：股';
const INDEX_ADJUSTMENT = '指数点位，不复权；成交量为来源口径';

/** symbol, "中文名 aliases" (underscores join a multi-word display name). */
export const HK_POPULAR: [string, string][] = [
  ['^HSI', '恒生指数 恒指 hsi .hsi hangseng hszs'],
  ['HSTECH.HK', '恒生科技指数 恒生科技 恒科 hstech .hstech hskj'],
  ['^HSCE', '恒生中国企业指数 国企指数 hscei hsce .hscei'],
  ['3033.HK', '南方恒生科技ETF 恒生科技ETF hstech_etf'],
  ['2800.HK', '盈富基金 tracker_fund yfjj'],
  ['0700.HK', '腾讯控股 腾讯 tencent txkg'],
  ['9988.HK', '阿里巴巴-W 阿里巴巴 阿里 alibaba albb'],
  ['3690.HK', '美团-W 美团 meituan mt'],
  ['9618.HK', '京东集团-SW 京东 jd jdjt'],
  ['0388.HK', '香港交易所 港交所 hkex xgjys'],
  ['1810.HK', '小米集团-W 小米 xiaomi xmjt'],
  ['1024.HK', '快手-W 快手 kuaishou ks'],
  ['1211.HK', '比亚迪股份 比亚迪 byd'],
  ['0981.HK', '中芯国际 smic zxgj'],
  ['9999.HK', '网易-S 网易 netease wy'],
  ['9888.HK', '百度集团-SW 百度 baidu bd'],
  ['0005.HK', '汇丰控股 汇丰 hsbc hfkg'],
  ['1299.HK', '友邦保险 友邦 aia ybbx'],
  ['0941.HK', '中国移动 china_mobile zgyd'],
  ['2318.HK', '中国平安 ping_an zgpa'],
];

export function hkInstrument(symbol: string, name: string): Instrument {
  return { id: `hk:${symbol}`, market: 'hk', symbol, name, exchange: symbol.startsWith('^') || symbol === 'HSTECH.HK' ? '恒生指数' : '港交所', currency: 'HKD' };
}
export function hkPopular(q: string): Instrument[] {
  const key = q.toLowerCase().replace(/[\s/]/g, '').replace(/[.^]/g, '');
  const digits = /^\d{1,5}$/.test(key) ? String(Number(key)).padStart(4, '0') : '';
  return HK_POPULAR.filter(row => !key || row.join('').toLowerCase().replace(/[\s_.^]/g, '').includes(key) || digits && row[0].startsWith(digits + '.'))
    .map(([symbol, names]) => hkInstrument(symbol, names.split(' ')[0].replace(/_/g, ' ')));
}
const popularName = (symbol: string) => hkPopular('').find(i => i.symbol === symbol)?.name;

const HK_INDICES: Record<string, { tencent: string; aliases: string[] }> = {
  '^HSI': { tencent: 'HSI', aliases: ['HSI', '.HSI', 'HSI.HK', '恒生指数', '恒指'] },
  'HSTECH.HK': { tencent: 'HSTECH', aliases: ['HSTECH', '.HSTECH', '^HSTECH', 'HSTECH.HK', '恒生科技指数', '恒生科技'] },
  '^HSCE': { tencent: 'HSCEI', aliases: ['HSCE', '.HSCE', 'HSCEI', '.HSCEI', '^HSCEI', '国企指数'] },
};
export const isHkIndex = (symbol: string) => symbol in HK_INDICES;

/** 700, 00700, 0700.HK, HK00700, 9988.HK, or an index (^HSI / .HSTECH / HSCEI). */
export function normalizeHkSymbol(input: string): string {
  const raw = input.trim().toUpperCase();
  for (const [symbol, { aliases }] of Object.entries(HK_INDICES)) if (raw === symbol || aliases.includes(raw)) return symbol;
  const match = raw.match(/^(?:HK)?(\d{1,5})(?:\.(HK|HKG))?$/);
  if (!match || Number(match[1]) === 0) throw new MarketError('请输入港股代码，例如 700、0700.HK、9988，或指数 ^HSI、HSTECH。', 400);
  return `${String(Number(match[1])).padStart(4, '0')}.HK`;
}

/** Tencent smartbox: `hk~00700~腾讯控股~txkg~GP^…`. GP = listed share or fund, ZS = index; warrants (QZ) are dropped. */
export function parseTencentHkSuggest(text: string): Instrument[] {
  const body = text.match(/v_hint="([^"]*)"/)?.[1] ?? '';
  const decode = (s: string) => { try { return JSON.parse(`"${s.replace(/"/g, '\\"')}"`) as string; } catch { return s; } };
  const out: Instrument[] = [];
  for (const row of body.split('^')) {
    const [market, code, name, , type] = row.split('~');
    if (market !== 'hk' || !code) continue;
    if (type === 'ZS') {
      const symbol = Object.entries(HK_INDICES).find(([, v]) => v.tencent === code)?.[0];
      if (symbol) out.push(hkInstrument(symbol, popularName(symbol) || decode(name)));
    } else if (type === 'GP' && /^\d{5}$/.test(code) && !/^8\d{4}$/.test(code)) {
      const symbol = normalizeHkSymbol(code);
      out.push(hkInstrument(symbol, popularName(symbol) || decode(name)));
    }
  }
  return out;
}
export async function searchHk(q: string, fetcher: typeof fetch = fetch): Promise<Instrument[]> {
  return parseTencentHkSuggest(await fetchText(`https://smartbox.gtimg.cn/s3/?q=${encodeURIComponent(q)}&t=hk`, 'utf-8', fetcher));
}

const HK_YAHOO: YahooAsiaMarket = {
  market: 'hk', zone: 'Asia/Hong_Kong', label: '港股', intervals: HK_INTERVALS, adjustment: ADJUSTMENT,
  instrument: (symbol, meta) => hkInstrument(symbol, popularName(symbol) || meta.longName || meta.shortName || symbol),
};
/** Tencent daily index points (`[date, open, close, high, low, volume]`). Indices never split, so the missing adjustment is harmless. */
export async function tencentHkIndexDaily(symbol: string, fetcher: typeof fetch = fetch, nowMs = Date.now()): Promise<MarketData> {
  const code = 'hk' + HK_INDICES[symbol].tencent;
  const text = await fetchText(`https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${code},day,,,2000,`, 'utf-8', fetcher);
  let rows: unknown;
  try { rows = (JSON.parse(text) as { data?: Record<string, { day?: unknown }> }).data?.[code]?.day; } catch { throw new MarketError('腾讯港股指数K线返回格式异常。'); }
  if (!Array.isArray(rows) || !rows.length) throw new MarketError('腾讯未返回该港股指数K线。', 404);
  const now = nowMs / 1000;
  const candles = sanitizeCandles(rows.filter((r): r is string[] => Array.isArray(r) && /^\d{4}-\d{2}-\d{2}$/.test(String(r[0]))).map(r => {
    const time = Date.parse(`${r[0]}T09:30:00+08:00`) / 1000;
    return { time, open: Number(r[1]), close: Number(r[2]), high: Number(r[3]), low: Number(r[4]), volume: Number(r[5]) || 0, closed: stockBarClosed(time, '1d', 'hk', now) };
  }));
  if (!candles.length) throw new MarketError('腾讯返回的港股指数K线无有效OHLC。', 404);
  return {
    instrument: hkInstrument(symbol, popularName(symbol) || symbol), interval: '1d', candles,
    source: '腾讯财经港股指数K线 · web.ifzq.gtimg.cn', asOf: new Date(nowMs).toISOString(),
    delayNotice: '公开网页行情可能延迟 · Asia/Hong_Kong · 日K线',
    adjustment: INDEX_ADJUSTMENT, warnings: ['港股展示看多/看空倾向；看空信号不代表可以直接卖空。'], availableIntervals: HK_INTERVALS,
  };
}

/**
 * Yahoo for everything; an index whose Yahoo daily history is missing (Yahoo keeps no HSTECH.HK daily bars)
 * takes Tencent daily points instead, aggregated to weeks/months the same way. Sources are never spliced.
 */
export async function getHkCandles(symbol: string, interval: Interval, limit: number, fetcher: typeof fetch = fetch, nowMs = Date.now()): Promise<MarketData> {
  const calendar = interval === '1d' || interval === '1w' || interval === '1M';
  if (!isHkIndex(symbol)) {
    let data = await yahooAsiaCalendarCandles(HK_YAHOO, symbol, interval, limit, fetcher, nowMs);
    if (interval === '1w' || interval === '1M') return data;
    if (interval === '1d') {
      const days = await loadTencentHkDaily(symbol, fetcher).catch(() => []);
      data = fillHkDailyGaps(data, days, nowMs / 1000, time => stockBarClosed(time, '1d', 'hk', nowMs / 1000));
    }
    // Yahoo HK runs ~15 minutes late; fill today's tail from Tencent's real-time minutes when they load.
    const minutes = await loadTencentHkMinutes(symbol, fetcher).catch(() => []);
    return fillHkRealtimeTail(data, minutes, nowMs / 1000);
  }
  // Index points carry no corporate actions: one label for every feed keeps higher-timeframe checks consistent.
  const yahooIndex = () => yahooAsiaCalendarCandles(HK_YAHOO, symbol, interval, limit, fetcher, nowMs).then(d => ({ ...d, adjustment: INDEX_ADJUSTMENT }));
  // Yahoo HK indices run ~15 minutes late; fill today's intraday tail from Tencent's real-time index minutes.
  if (!calendar) {
    const data = await yahooIndex();
    const minutes = await loadTencentHkMinutes(symbol, fetcher, 'hk' + HK_INDICES[symbol].tencent).catch(() => []);
    return fillHkRealtimeTail(data, minutes, nowMs / 1000);
  }
  const yahoo = await yahooIndex().catch(() => null);
  if (yahoo && yahoo.candles.length >= Math.min(200, limit)) return yahoo;
  const daily = await tencentHkIndexDaily(symbol, fetcher, nowMs).catch(error => { if (yahoo) return null; throw error; });
  if (!daily) return yahoo!;
  const candles = (interval === '1d' ? daily.candles : aggregateAsiaCalendar('hk', daily.candles, interval, nowMs / 1000)).slice(-limit);
  if (yahoo && yahoo.candles.length >= candles.length) return yahoo;
  const warnings = [...daily.warnings];
  if (interval !== '1d') warnings.push(`${interval === '1w' ? '周' : '月'}线由腾讯真实日线按Asia/Hong_Kong时间聚合，已丢弃起始不完整周期。`);
  if (candles.length < 200) warnings.push(`行情源本次仅返回${candles.length}根K线，历史统计样本可能不足。`);
  return { ...daily, interval, candles, warnings };
}
