/**
 * 费城半导体指数（SOX）成分股监测。Binance 把部分成分股做成「币股」(tokenized stock)，符号为
 * `{美股代码}B` 对 USDT，24/7 现货交易，价格跟踪美股标的。只有下列约 13 只在 Binance 可查到实时行情。
 *
 * 监测目标：这些龙头通常同涨同跌；本模块以 NVDA 为基准，算出每只相对 NVDA 的背离，突出「异动」
 * （例如整体在涨、某只却在跌）。所有计算都是纯函数，便于测试；实时价来自 Binance miniTicker。
 */
export interface SoxStock { ticker: string; zh: string; en: string; pair: string; soxxWeight: number }

/** Available SOX constituents on Binance (tokenized `{ticker}BUSDT`), roughly by market cap. NVDA first = benchmark.
 * `soxxWeight` is the stock's approximate weight (%) in the iShares SOXX / NYSE Semiconductor index — a modified
 * cap-weighted, periodically-rebalanced reference value, NOT exact. It lets us estimate each name's contribution to
 * the index move (weight × pct). These 13 are a subset of SOXX's ~30 holdings, so their weights don't sum to 100%. */
export const SOX_STOCKS: SoxStock[] = [
  { ticker: 'NVDA', zh: '英伟达', en: 'NVIDIA', pair: 'NVDABUSDT', soxxWeight: 9.0 },
  { ticker: 'AVGO', zh: '博通', en: 'Broadcom', pair: 'AVGOBUSDT', soxxWeight: 8.5 },
  { ticker: 'TSM', zh: '台积电', en: 'TSMC', pair: 'TSMBUSDT', soxxWeight: 8.0 },
  { ticker: 'ASML', zh: '阿斯麦', en: 'ASML', pair: 'ASMLBUSDT', soxxWeight: 4.0 },
  { ticker: 'AMD', zh: 'AMD', en: 'AMD', pair: 'AMDBUSDT', soxxWeight: 7.0 },
  { ticker: 'QCOM', zh: '高通', en: 'Qualcomm', pair: 'QCOMBUSDT', soxxWeight: 4.5 },
  { ticker: 'ARM', zh: 'Arm', en: 'Arm', pair: 'ARMBUSDT', soxxWeight: 4.0 },
  { ticker: 'MU', zh: '美光', en: 'Micron', pair: 'MUBUSDT', soxxWeight: 4.5 },
  { ticker: 'MRVL', zh: '迈威尔', en: 'Marvell', pair: 'MRVLBUSDT', soxxWeight: 4.0 },
  { ticker: 'AMAT', zh: '应用材料', en: 'Applied Materials', pair: 'AMATBUSDT', soxxWeight: 4.5 },
  { ticker: 'INTC', zh: '英特尔', en: 'Intel', pair: 'INTCBUSDT', soxxWeight: 4.0 },
  { ticker: 'COHR', zh: '相干', en: 'Coherent', pair: 'COHRBUSDT', soxxWeight: 1.5 },
  { ticker: 'SMCI', zh: '超微', en: 'Supermicro', pair: 'SMCIBUSDT', soxxWeight: 1.0 },
];

export const BENCHMARK = 'NVDA';

/** Sum of the 13 monitored names' approximate SOXX weights. They are a subset of SOXX's ~30 holdings, so this is < 100. */
export const SOX_WEIGHT_SUM = SOX_STOCKS.reduce((s, x) => s + x.soxxWeight, 0);
/** Each name's share (%) WITHIN the 13 monitored constituents, normalized so the basket sums to 100.
 * Derived from approximate SOXX modified-market-cap (capped) weights — a relative importance, not the true SOXX weight. */
export const soxBasketShare = (soxxWeight: number): number => SOX_WEIGHT_SUM > 0 ? soxxWeight / SOX_WEIGHT_SUM * 100 : 0;

/** Index / leveraged ETFs shown as a reference strip, NOT scored for divergence: SOXS is inverse and SOXL is 3x
 * long by design, so they would always read as opposite/diverging against NVDA. They gauge the whole sector. */
export interface SoxRef extends SoxStock { kind: 'index' | 'bull3x' | 'bear3x' }
export const SOX_REFS: SoxRef[] = [
  { ticker: 'QQQ', zh: '纳指100ETF', en: 'QQQ · Nasdaq-100 ETF', pair: 'QQQBUSDT', kind: 'index', soxxWeight: 0 },
  { ticker: 'TQQQ', zh: '纳指3倍做多', en: 'TQQQ · 3× Bull', pair: 'TQQQBUSDT', kind: 'bull3x', soxxWeight: 0 },
  { ticker: 'SQQQ', zh: '纳指3倍做空', en: 'SQQQ · 3× Bear', pair: 'SQQQBUSDT', kind: 'bear3x', soxxWeight: 0 },
  { ticker: 'SOXX', zh: '费半指数ETF', en: 'SOXX · Index ETF', pair: 'SOXXBUSDT', kind: 'index', soxxWeight: 0 },
  { ticker: 'SOXL', zh: '费半3倍做多', en: 'SOXL · 3× Bull', pair: 'SOXLBUSDT', kind: 'bull3x', soxxWeight: 0 },
  { ticker: 'SOXS', zh: '费半3倍做空', en: 'SOXS · 3× Bear', pair: 'SOXSBUSDT', kind: 'bear3x', soxxWeight: 0 },
];

/** The Binance miniTicker pairs to subscribe to: constituents plus the reference ETFs. */
export const SOX_PAIRS = [...SOX_STOCKS, ...SOX_REFS].map(s => s.pair);
const BY_PAIR = new Map<string, SoxStock>([...SOX_STOCKS, ...SOX_REFS].map(s => [s.pair, s]));
export const soxStockByPair = (pair: string): SoxStock | undefined => BY_PAIR.get(pair);

/** A live quote: last price and the 24h-ago open, from Binance miniTicker (`c` and `o`). */
export interface SoxQuote { price: number; open: number; high?: number; low?: number; quoteVolume?: number; at: number }

export type SoxStatus = 'benchmark' | 'aligned' | 'diverging' | 'opposite' | 'nodata';
export interface SoxRow extends SoxStock {
  price: number | null; pct: number | null; relToNvda: number | null; status: SoxStatus; at: number | null;
}
export interface SoxRefRow extends SoxRef { price: number | null; pct: number | null; at: number | null }
export interface SoxSummary {
  rows: SoxRow[]; refs: SoxRefRow[]; nvdaPct: number | null; upCount: number; downCount: number;
  avgPct: number | null; divergers: SoxRow[]; asOf: number | null;
}

/** A move smaller than this (percent) counts as flat, so tiny noise never reads as an opposite direction. */
export const MIN_MOVE = 0.15;
/** Same-direction gap from NVDA (percentage points) at or above this is flagged as 背离/diverging. */
export const DIVERGE_GAP = 2.0;

const pctOf = (q: SoxQuote): number | null => q.open > 0 && q.price > 0 ? (q.price - q.open) / q.open * 100 : null;
const sign = (x: number): number => x > MIN_MOVE ? 1 : x < -MIN_MOVE ? -1 : 0;

/**
 * Build the monitor table from the latest quotes, benchmarked against NVDA.
 * - opposite: this stock and NVDA are moving in opposite directions (both beyond MIN_MOVE).
 * - diverging: same direction but the gap to NVDA is at least DIVERGE_GAP points.
 */
export function summarizeSox(quotes: Map<string, SoxQuote>, nowMs: number): SoxSummary {
  const nvda = SOX_STOCKS.find(s => s.ticker === BENCHMARK)!;
  const nvdaQuote = quotes.get(nvda.pair);
  const nvdaPct = nvdaQuote ? pctOf(nvdaQuote) : null;
  let up = 0, down = 0, sum = 0, n = 0, latest: number | null = null;
  const rows: SoxRow[] = SOX_STOCKS.map(s => {
    const q = quotes.get(s.pair);
    const pct = q ? pctOf(q) : null;
    const at = q?.at ?? null;
    if (at !== null) latest = Math.max(latest ?? 0, at);
    if (pct === null) return { ...s, price: q?.price ?? null, pct: null, relToNvda: null, status: 'nodata', at };
    if (pct > MIN_MOVE) up++; else if (pct < -MIN_MOVE) down++;
    sum += pct; n++;
    const rel = nvdaPct === null ? null : pct - nvdaPct;
    let status: SoxStatus;
    if (s.ticker === BENCHMARK) status = 'benchmark';
    else if (nvdaPct === null || rel === null) status = 'aligned';
    else if (sign(pct) !== 0 && sign(nvdaPct) !== 0 && sign(pct) !== sign(nvdaPct)) status = 'opposite';
    else if (Math.abs(rel) >= DIVERGE_GAP) status = 'diverging';
    else status = 'aligned';
    return { ...s, price: q!.price, pct, relToNvda: rel, status, at };
  });
  const refs: SoxRefRow[] = SOX_REFS.map(r => {
    const q = quotes.get(r.pair);
    const pct = q ? pctOf(q) : null;
    const at = q?.at ?? null;
    if (at !== null) latest = Math.max(latest ?? 0, at);
    return { ...r, price: q?.price ?? null, pct, at };
  });
  const divergers = rows.filter(r => r.status === 'opposite' || r.status === 'diverging')
    .sort((a, b) => Math.abs(b.relToNvda ?? 0) - Math.abs(a.relToNvda ?? 0));
  return { rows, refs, nvdaPct, upCount: up, downCount: down, avgPct: n ? sum / n : null, divergers, asOf: latest };
}
