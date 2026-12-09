// Stock vs bond-fund comparison for the sidebar.
//
// Equity: CSI 300 Total Return (H00300), dividends reinvested.
// Bond:   CSI Non-Pure Bond Fund Index (930897), the public CSI index closest
//         to Wind's 二级债基 (885007.WI). Wind data is licensed and has no free
//         feed, so the absolute levels differ from Wind; the comparison below is
//         therefore made on both series rebased to the same start date.
//
// Both come from the official CSI website (daily closes, published after the
// close). Rebasing only scales the ratio, so its historical percentile does not
// depend on the chosen base date.

export type IndexRow = { date: string; close: number; changePct: number | null };
export type StockBondLeg = { code: string; name: string; close: number; changePct: number | null; date: string };
/** One common trading day: raw closes plus both legs rebased to 1000 on the base date. */
export type StockBondPoint = { date: string; ec: number; bc: number; equity: number; bond: number };
export type StockBondSummary = {
  equity: StockBondLeg;
  bond: StockBondLeg;
  substituteFor: string;
  baseDate: string;
  asOf: string;
  ratio: number;
  percentile: number;
  ratioMin: number;
  ratioMinDate: string;
  ratioMax: number;
  ratioMaxDate: string;
  ratioMedian: number;
  ratioP20: number;
  ratioP80: number;
  series: StockBondPoint[];
  source: string;
};

export const STOCK_BOND = {
  equity: { code: 'H00300', name: '沪深300全收益' },
  bond: { code: '930897', name: '中证非纯债基' },
  substituteFor: '万得二级债基 885007.WI',
  // The bond-fund index starts on its base date; earlier rows are padding.
  start: '20071228',
} as const;

const iso = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;

export function parseCsindexPerf(payload: unknown): IndexRow[] {
  const data = (payload as { data?: unknown })?.data;
  if (!Array.isArray(data)) throw new Error('中证指数返回格式异常。');
  const rows: IndexRow[] = [];
  for (const r of data as Record<string, unknown>[]) {
    const date = String(r?.tradeDate ?? '');
    const close = Number(r?.close);
    if (!/^\d{8}$/.test(date) || !Number.isFinite(close) || close <= 0) continue;
    const pct = r?.changePct == null ? null : Number(r.changePct);
    rows.push({ date, close, changePct: Number.isFinite(pct) ? pct : null });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));
  return rows.filter((r, i) => !i || r.date !== rows[i - 1].date);
}

/** Linear-interpolated quantile of an ascending array. */
export function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** Ratio of the equity leg to the bond leg on one point (base-date rebased). */
export const ratioOf = (p: Pick<StockBondPoint, 'equity' | 'bond'>) => p.equity / p.bond;

/** Last point on or before an ISO date, or the first point if the date is earlier. */
export function pointAtOrBefore(series: StockBondPoint[], date: string): StockBondPoint {
  let lo = 0, hi = series.length - 1, found = 0;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (series[mid].date <= date) { found = mid; lo = mid + 1; } else hi = mid - 1; }
  return series[found];
}

export type PeriodReturn = { label: string; from: string; equity: number; bond: number; ratioFrom: number };
/** Total return of each leg (percent) over trailing calendar periods, ending at the latest point. */
export function periodReturns(series: StockBondPoint[], years: number[] = [1, 3, 5, 10]): PeriodReturn[] {
  const last = series[series.length - 1];
  const out: PeriodReturn[] = [];
  for (const y of years) {
    const d = new Date(last.date + 'T00:00:00Z'); d.setUTCFullYear(d.getUTCFullYear() - y);
    const target = d.toISOString().slice(0, 10);
    if (target < series[0].date) continue;
    const p = pointAtOrBefore(series, target);
    out.push({ label: `${y}`, from: p.date, equity: (last.ec / p.ec - 1) * 100, bond: (last.bc / p.bc - 1) * 100, ratioFrom: ratioOf(p) });
  }
  const first = series[0];
  out.push({ label: 'all', from: first.date, equity: (last.ec / first.ec - 1) * 100, bond: (last.bc / first.bc - 1) * 100, ratioFrom: ratioOf(first) });
  return out;
}

/** Compound annual growth (percent) between two ISO dates. */
export function annualized(totalPct: number, from: string, to: string): number {
  const years = (Date.parse(to) - Date.parse(from)) / (365.25 * 86400000);
  return years > 0 ? (Math.pow(1 + totalPct / 100, 1 / years) - 1) * 100 : NaN;
}

export function summarizeStockBond(equityRows: IndexRow[], bondRows: IndexRow[], start: string = STOCK_BOND.start): StockBondSummary {
  const eq = equityRows.filter(r => r.date >= start), bd = bondRows.filter(r => r.date >= start);
  const bondBy = new Map(bd.map(r => [r.date, r.close]));
  const common = eq.filter(r => bondBy.has(r.date));
  if (common.length < 20) throw new Error('股债指数的共同交易日不足。');
  const e0 = common[0].close, b0 = bondBy.get(common[0].date)!;
  const all = common.map(r => ({ date: r.date, ec: r.close, bc: bondBy.get(r.date)!, equity: (r.close / e0) * 1000, bond: (bondBy.get(r.date)! / b0) * 1000 }));
  const ratios = all.map(p => p.equity / p.bond);
  const ratio = ratios[ratios.length - 1];
  const percentile = (ratios.filter(v => v <= ratio).length / ratios.length) * 100;
  let lo = 0, hi = 0;
  ratios.forEach((v, i) => { if (v < ratios[lo]) lo = i; if (v > ratios[hi]) hi = i; });
  const sorted = [...ratios].sort((a, b) => a - b);
  const ratioMedian = quantile(sorted, 0.5);
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const series = all.map(p => ({ date: iso(p.date), ec: p.ec, bc: p.bc, equity: r2(p.equity), bond: r2(p.bond) }));
  const leg = (rows: IndexRow[], meta: { code: string; name: string }): StockBondLeg => {
    const last = rows[rows.length - 1];
    return { ...meta, close: last.close, changePct: last.changePct, date: iso(last.date) };
  };
  return {
    equity: leg(eq, STOCK_BOND.equity), bond: leg(bd, STOCK_BOND.bond), substituteFor: STOCK_BOND.substituteFor,
    baseDate: iso(common[0].date), asOf: iso(common[common.length - 1].date),
    ratio, percentile, ratioMin: ratios[lo], ratioMinDate: iso(all[lo].date), ratioMax: ratios[hi], ratioMaxDate: iso(all[hi].date), ratioMedian, ratioP20: quantile(sorted, 0.2), ratioP80: quantile(sorted, 0.8), series,
    source: '中证指数有限公司 · csindex.com.cn',
  };
}

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

async function loadIndex(code: string, fetcher: Fetcher, today: string): Promise<IndexRow[]> {
  const url = `https://www.csindex.com.cn/csindex-home/perf/index-perf?${new URLSearchParams({ indexCode: code, startDate: STOCK_BOND.start, endDate: today })}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetcher(url, { signal: controller.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ChanObservatory/1.0)', Accept: 'application/json' } });
    if (!response.ok) throw new Error(`中证指数返回 HTTP ${response.status}。`);
    return parseCsindexPerf(await response.json());
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('中证指数')) throw error;
    throw new Error('中证指数暂时无法连接或请求超时。');
  } finally { clearTimeout(timer); }
}

const CACHE_MS = 30 * 60 * 1000;
let cached: { at: number; value: StockBondSummary } | null = null;
let pending: Promise<StockBondSummary> | null = null;

/** Latest comparison; refreshed at most every 30 minutes, stale value kept on failure. */
export async function getStockBond(fetcher: Fetcher = fetch, now = Date.now()): Promise<StockBondSummary> {
  if (cached && now - cached.at < CACHE_MS) return cached.value;
  if (!pending) {
    const today = new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10).replaceAll('-', '');
    pending = Promise.all([loadIndex(STOCK_BOND.equity.code, fetcher, today), loadIndex(STOCK_BOND.bond.code, fetcher, today)])
      .then(([e, b]) => { const value = summarizeStockBond(e, b); cached = { at: Date.now(), value }; return value; })
      .catch(error => { if (cached) return cached.value; throw error; })
      .finally(() => { pending = null; });
  }
  return pending;
}
