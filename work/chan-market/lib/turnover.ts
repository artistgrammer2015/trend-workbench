import type { Candle, Market } from './market-types';

export interface Turnover { value: number; estimated: boolean }

/** Index points and futures contracts are not prices per traded unit, so volume × price means nothing there. */
export function turnoverEstimable(market: Market, symbol: string): boolean {
  if (market === 'commodity' || symbol.startsWith('^')) return false;
  return !(market === 'cn' && /^(?:000\d{3}\.SH|399\d{3}\.SZ|899\d{3}\.BJ)$/.test(symbol));
}

/** Source turnover when reported; otherwise (if estimable) volume × typical price (high+low+close)/3, flagged as an estimate. */
export function candleTurnover(c: Pick<Candle, 'high' | 'low' | 'close' | 'volume' | 'amount'>, estimable = true): Turnover | null {
  if (Number.isFinite(c.amount) && c.amount! >= 0) return { value: c.amount!, estimated: false };
  if (!estimable) return null;
  const typical = (c.high + c.low + c.close) / 3;
  const value = c.volume * typical;
  return Number.isFinite(value) && value >= 0 && c.volume > 0 ? { value, estimated: true } : null;
}

/** Compact amount: 亿/万 in Chinese, B/M/K in English. */
export function turnoverText(value: number, zh: boolean): string {
  const units: [number, string][] = zh ? [[1e12, '万亿'], [1e8, '亿'], [1e4, '万']] : [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
  for (const [size, unit] of units) if (Math.abs(value) >= size) return `${(value / size).toFixed(2)}${unit}`;
  return value.toFixed(0);
}
