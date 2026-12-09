/** 7×24 要闻 from Tiger Brokers' public news timeline, the same feed itiger.com/hans/news/breaking shows (refreshes every minute). */
export interface NewsItem { id: string; time: number; content: string; title: string; body: string; media: string; highlight: boolean }
export interface NewsFeed { items: NewsItem[]; source: string; sourceUrl: string; asOf: string; stale?: boolean }

const URL_ = 'https://stock-news.skytigris.cn/v2/live/timeline?lang=zh_CN&pageSize=50&edition=fundamental&onlyImportant=false';
export const NEWS_SOURCE_URL = 'https://www.itiger.com/hans/news/breaking';
const TTL = 50000; // the source page polls every 60 s
let cache: { at: number; value: NewsFeed } | null = null;
let pending: Promise<NewsFeed> | null = null;

/** Split "【标题】正文" into its parts; items without a bracketed title keep the whole text as body. */
export function splitHeadline(content: string): { title: string; body: string } {
  const text = content.replace(/\s+/g, ' ').trim();
  const m = text.match(/^【([^】]{1,80})】\s*(.*)$/);
  return m ? { title: m[1], body: m[2] } : { title: '', body: text };
}

export function parseNews(payload: unknown): NewsItem[] {
  const items = (payload as { items?: unknown })?.items;
  if (!Array.isArray(items)) throw new Error('要闻接口返回格式异常。');
  return items.flatMap((raw): NewsItem[] => {
    const r = raw as Record<string, unknown>;
    if (typeof r.content !== 'string' || !r.content.trim() || !Number.isFinite(Number(r.pubTime))) return [];
    const content = r.content.replace(/\s+/g, ' ').trim();
    return [{ id: String(r.id ?? r.pubTime), time: Math.floor(Number(r.pubTime) / 1000), content, ...splitHeadline(content),
      media: typeof r.media === 'string' ? r.media : '', highlight: Number(r.isHighlight) === 1 }];
  }).sort((a, b) => b.time - a.time);
}

export async function getBreakingNews(fetcher: typeof fetch = fetch, now = Date.now()): Promise<NewsFeed> {
  if (cache && now - cache.at < TTL) return cache.value;
  pending ??= (async () => {
    try {
      const response = await fetcher(URL_, { signal: AbortSignal.timeout(12000), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TrendWorkbench/2.0)', Accept: 'application/json' } });
      if (!response.ok) throw new Error(`要闻接口返回 HTTP ${response.status}。`);
      const value: NewsFeed = { items: parseNews(await response.json()), source: '老虎证券 7×24', sourceUrl: NEWS_SOURCE_URL, asOf: new Date(now).toISOString() };
      cache = { at: now, value };
      return value;
    } catch (error) {
      if (cache) return { ...cache.value, stale: true };
      throw error;
    } finally { pending = null; }
  })();
  return pending;
}

/** Break text into evenly sized display lines of at most `width` characters (no one-character tail lines). */
export function chunkLines(text:string,width:number,max=4):string[] {
  const chars=[...text];
  if(chars.length<=width)return [text];
  const count=Math.min(max,Math.ceil(chars.length/width)),truncated=chars.length>width*max;
  const size=truncated?width:Math.ceil(chars.length/count),lines:string[]=[];
  for(let i=0;i<count;i++)lines.push(chars.slice(i*size,(i+1)*size).join(''));
  if(truncated)lines[count-1]=lines[count-1].slice(0,-1)+'…';
  return lines;
}
