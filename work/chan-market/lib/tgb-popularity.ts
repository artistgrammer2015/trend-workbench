/** 人气榜: the 1-hour stock popularity board of 淘股吧 (www.tgb.cn/new/nrnt/toPopularityBoard), top 10 only. Public, no login. */
export interface PopularStock {
  rank: number; symbol: string; name: string; exchange: string; popularity: number;
  /** Times on the board in a row (the site marks >1 as 持续上榜). */
  streak: number; board: string; concepts: string[]; reason: string;
}
export interface PopularityBoard { items: PopularStock[]; asOf: string; source: string; sourceUrl: string; stale?: boolean }

export const POPULARITY_SOURCE_URL = 'https://www.tgb.cn/new/nrnt/toPopularityBoard';
const API = 'https://www.tgb.cn/new/nrnt/getNoticeStock?type=H';
const TTL = 2 * 60_000;
const EXCHANGE: Record<string, [string, string]> = { sh: ['SH', '上交所'], sz: ['SZ', '深交所'], bj: ['BJ', '北交所'] };

const str = (v: unknown) => typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';

/** "sz002685" → 002685.SZ; null for anything that is not an A-share code. */
export function tgbSymbol(fullCode: string): { symbol: string; exchange: string } | null {
  const m = /^(sh|sz|bj)(\d{6})$/i.exec(fullCode.trim());
  if (!m) return null;
  const [suffix, exchange] = EXCHANGE[m[1].toLowerCase()];
  return { symbol: `${m[2]}.${suffix}`, exchange };
}

export function parsePopularity(payload: unknown, limit = 10): PopularStock[] {
  const p = payload as { status?: unknown; dto?: unknown; errorMessage?: unknown };
  if (p?.status !== true || !Array.isArray(p.dto)) throw new Error(str(p?.errorMessage) || '人气榜接口返回格式异常。');
  const out: PopularStock[] = [];
  for (const raw of p.dto) {
    const r = raw as Record<string, unknown>;
    const code = tgbSymbol(str(r.fullCode)), name = str(r.stockName);
    if (!code || !name) continue;
    const concepts = Array.isArray(r.gnList) ? r.gnList.map(g => str((g as Record<string, unknown>)?.gnName)).filter(Boolean).slice(0, 3) : [];
    out.push({ rank: Number(r.ranking) || out.length + 1, ...code, name, popularity: Number(r.popularValue) || 0,
      streak: Math.max(0, Math.floor(Number(r.continuenum) || 0)), board: str(r.linkingBoard), concepts, reason: str(r.reason) });
  }
  return out.sort((a, b) => a.rank - b.rank).slice(0, limit);
}

let cache: { at: number; value: PopularityBoard } | null = null;
let pending: Promise<PopularityBoard> | null = null;

export async function getTgbPopularity(fetcher: typeof fetch = fetch, now = Date.now()): Promise<PopularityBoard> {
  if (cache && now - cache.at < TTL) return cache.value;
  pending ??= (async () => {
    try {
      const response = await fetcher(API, { signal: AbortSignal.timeout(12000), headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36',
        Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', Referer: POPULARITY_SOURCE_URL } });
      if (!response.ok) throw new Error(`人气榜接口返回 HTTP ${response.status}。`);
      const value: PopularityBoard = { items: parsePopularity(await response.json()), asOf: new Date(now).toISOString(), source: '淘股吧人气榜 · 1小时', sourceUrl: POPULARITY_SOURCE_URL };
      cache = { at: now, value };
      return value;
    } catch (error) {
      if (cache) return { ...cache.value, stale: true };
      throw error;
    } finally { pending = null; }
  })();
  return pending;
}
export function resetPopularityCache() { cache = null; pending = null; }
