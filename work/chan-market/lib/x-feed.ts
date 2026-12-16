/**
 * 大V动态: latest posts of followed accounts, read from the owner's self-hosted RSSHub. X accounts use
 * `/twitter/user/:handle/count=N`, 淘股吧 users (`tgb:<userID>`) use `/taoguba/blog/:id`. The access key never leaves the local server.
 */
export interface XQuote { author: string; text: string }
export interface XPost {
  id: string; handle: string; name: string; avatar: string; time: number; text: string; link: string;
  images: string[]; video: boolean; quote?: XQuote; retweet: boolean; reply: boolean;
  source: XSource; title?: string;
}
/** x: X posts; tgb: 淘股吧 blog posts; tgbr: 淘股吧 replies (via the owner's cookie-holding feed on the RSSHub host, port 1201). */
export type XSource = 'x' | 'tgb' | 'tgbr';
export interface XAccountStatus { handle: string; name: string; avatar: string; latest: number | null; ok: boolean; stale?: boolean; error?: string; count: number }
export interface XFeed { posts: XPost[]; accounts: XAccountStatus[]; asOf: string; configured: boolean; refreshSeconds: number }
export interface XFeedConfig { rsshubUrl: string; accessKey: string; accounts: string[]; tgbReplyUrl?: string }

export const X_DEFAULT_ACCOUNTS = ['xiaomustock', 'iiiinvest', 'thankUcrypto', 'elonmusk', 'realDonaldTrump', 'kwkwonxbt', 'laozhang1982', 'tgb:5840393'];
export const X_REFRESH_SECONDS = 240;
export const X_HANDLE = /^[A-Za-z0-9_]{1,15}$/;
/** A 淘股吧 account entry: `tgb:<numeric userID>`. */
export const TGB_ACCOUNT = /^tgb:(\d{1,12})$/;
/** 淘股吧 replies of a user: `tgbr:<numeric userID>`; needs the login-cookie feed on the server. */
export const TGB_REPLY_ACCOUNT = /^tgbr:(\d{1,12})$/;
export const accountSource = (account: string): XSource => TGB_ACCOUNT.test(account) ? 'tgb' : TGB_REPLY_ACCOUNT.test(account) ? 'tgbr' : 'x';
const TGB_REPLY_REFRESH_MS = 5 * 60000;
/** The reply feed lives beside RSSHub on port 1201 unless the config names another address. */
export function tgbReplyBase(cfg: XFeedConfig): string {
  if (cfg.tgbReplyUrl) return cfg.tgbReplyUrl.replace(/\/+$/, '');
  try { const u = new URL(cfg.rsshubUrl); u.port = '1201'; return u.origin; } catch { return ''; }
}
/** 淘股吧 blogs change a few times a day; poll them through RSSHub every ten minutes, not every minute. */
const TGB_REFRESH_MS = 10 * 60000;
const TGB_TEXT_MAX = 4000;
const PER_ACCOUNT = 20;
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}
/** An RSS field: CDATA verbatim, otherwise entity-decoded text. */
function field(xml: string, tag: string): string {
  const m = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`));
  if (!m) return '';
  const cdata = m[1].match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return cdata ? cdata[1] : decodeEntities(m[1]);
}
/** HTML fragment to plain text, keeping line breaks. */
export function htmlToText(html: string): string {
  return decodeEntities(html
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|blockquote|li)>/gi, '\n').replace(/<hr[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ''))
    .replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
const safeImage = (src: string) => /^https:\/\/pbs\.twimg\.com\/[\w\-./?=&%]+$/.test(src) ? src : '';
const safeTgbImage = (src: string) => /^https:\/\/image\.tgb\.cn\/[\w\-./?=&%]+$/.test(src) ? src : '';

/** Parse an RSSHub Twitter user feed. Quoted posts sit in `<div class="rsshub-quote">`. */
export function parseXFeed(xml: string, handle: string): { name: string; avatar: string; posts: XPost[] } {
  const channel = xml.split('<item>')[0];
  const name = field(channel, 'title').replace(/^Twitter @/, '').trim() || handle;
  const avatar = safeImage(field(channel.match(/<image>[\s\S]*?<\/image>/)?.[0] ?? '', 'url'));
  const posts: XPost[] = [];
  for (const block of xml.match(/<item>[\s\S]*?<\/item>/g) ?? []) {
    const title = htmlToText(field(block, 'title'));
    const html = field(block, 'description');
    const link = field(block, 'link').trim();
    const id = link.match(/\/status\/(\d{1,25})$/)?.[1];
    const time = Date.parse(field(block, 'pubDate')) / 1000;
    if (!id || !Number.isFinite(time) || !/^https:\/\/x\.com\/[A-Za-z0-9_]{1,15}\/status\/\d+$/.test(link)) continue;
    const quoteHtml = html.match(/<div class="rsshub-quote">([\s\S]*)<\/div>/)?.[1];
    const ownHtml = quoteHtml === undefined ? html : html.slice(0, html.indexOf('<div class="rsshub-quote">'));
    const images = [...ownHtml.matchAll(/<img[^>]*\ssrc="([^"]+)"/g), ...ownHtml.matchAll(/<video[^>]*\sposter="([^"]+)"/g)]
      .map(m => safeImage(decodeEntities(m[1]))).filter(Boolean);
    let quote: XQuote | undefined;
    if (quoteHtml !== undefined) {
      const q = htmlToText(quoteHtml.replace(/<small>[\s\S]*?<\/small>/g, '').replace(/<(video|img)[^>]*>(<\/video>)?/g, ''));
      const m = q.match(/^([^:\n]{1,60}):\s*([\s\S]*)$/);
      quote = m ? { author: m[1].trim(), text: m[2].trim() } : { author: '', text: q };
    }
    const text = htmlToText(ownHtml) || title;
    posts.push({
      id, handle, name, avatar, time: Math.floor(time), text, link, images: [...new Set(images)].slice(0, 4),
      video: /<video/i.test(ownHtml), quote, retweet: /^RT\s/.test(title), reply: /^Re\s/.test(title), source: 'x',
    });
  }
  return { name, avatar, posts: posts.sort((a, b) => b.time - a.time) };
}

/** Parse an RSSHub 淘股吧 blog feed (`/taoguba/blog/:id`): long-form posts with a title, linked as tgb.cn/a/<code>. */
export function parseTgbFeed(xml: string, account: string): { name: string; avatar: string; posts: XPost[] } {
  const channel = xml.split('<item>')[0];
  const name = field(channel, 'title').replace(/^淘股吧\s*-\s*/, '').trim() || account;
  const avatar = safeTgbImage(field(channel.match(/<image>[\s\S]*?<\/image>/)?.[0] ?? '', 'url'));
  const posts: XPost[] = [];
  for (const block of xml.match(/<item>[\s\S]*?<\/item>/g) ?? []) {
    const title = htmlToText(field(block, 'title'));
    const link = field(block, 'link').trim();
    const code = link.match(/^https:\/\/www\.tgb\.cn\/a\/([A-Za-z0-9]{4,24})$/)?.[1];
    const time = Date.parse(field(block, 'pubDate')) / 1000;
    if (!code || !Number.isFinite(time)) continue;
    const html = field(block, 'description').replace(/<span[^>]*display:\s*none[^>]*>[\s\S]*?<\/span>/gi, '');
    const images = [...html.matchAll(/<img[^>]*\s(?:data-original|src)="([^"]+)"/g)].map(m => safeTgbImage(decodeEntities(m[1]))).filter(Boolean);
    let text = htmlToText(html);
    if ([...text].length > TGB_TEXT_MAX) text = [...text].slice(0, TGB_TEXT_MAX).join('') + '…';
    posts.push({ id: `tgb:${code}`, handle: account, name, avatar, time: Math.floor(time), text: text || title, link,
      images: [...new Set(images)].slice(0, 4), video: false, retweet: false, reply: false, source: 'tgb', title: title || undefined });
  }
  return { name, avatar, posts: posts.sort((a, b) => b.time - a.time) };
}

/** Parse the 淘股吧跟帖 feed: one item per reply, with the topic it was posted under. */
export function parseTgbReplies(xml: string, account: string): { name: string; avatar: string; posts: XPost[] } {
  const channel = xml.split('<item>')[0];
  const name = field(channel, 'title').replace(/^淘股吧跟帖\s*-\s*/, '').trim() || account;
  const avatar = safeTgbImage(field(channel.match(/<image>[\s\S]*?<\/image>/)?.[0] ?? '', 'url'));
  const posts: XPost[] = [];
  for (const block of xml.match(/<item>[\s\S]*?<\/item>/g) ?? []) {
    const link = field(block, 'link').trim();
    const id = link.match(/^https:\/\/www\.tgb\.cn\/a\/[A-Za-z0-9]{4,24}\/(\d{1,15})#\d{1,15}$/)?.[1];
    const time = Date.parse(field(block, 'pubDate')) / 1000;
    const text = htmlToText(field(block, 'description'));
    if (!id || !Number.isFinite(time) || !text) continue;
    const topic = htmlToText(field(block, 'category')), floor = field(block, 'floor').trim();
    posts.push({ id: `tgbr:${id}`, handle: account, name, avatar, time: Math.floor(time), text, link, images: [], video: false,
      retweet: false, reply: false, source: 'tgbr', ...(topic ? { quote: { author: /^\d{1,7}$/.test(floor) ? `跟帖于（${floor}楼）` : '跟帖于', text: `《${topic}》` } } : {}) });
  }
  return { name, avatar, posts: posts.sort((a, b) => b.time - a.time) };
}

/** The exact RSSHub URL for one account (the key travels only between this server and RSSHub). */
export function rsshubUrl(cfg: XFeedConfig, handle: string): string {
  const base = cfg.rsshubUrl.replace(/\/+$/, ''), key = cfg.accessKey ? `?key=${encodeURIComponent(cfg.accessKey)}` : '';
  const tgb = TGB_ACCOUNT.exec(handle)?.[1], reply = TGB_REPLY_ACCOUNT.exec(handle)?.[1];
  if (reply) return `${tgbReplyBase(cfg)}/taoguba/replies/${reply}${key}`;
  return tgb ? `${base}/taoguba/blog/${tgb}${key}` : `${base}/twitter/user/${encodeURIComponent(handle)}/count=${PER_ACCOUNT}${key}`;
}

interface CacheEntry { at: number; name: string; avatar: string; posts: XPost[]; error?: string; failedAt?: number }
const cache = new Map<string, CacheEntry>();
const pending = new Map<string, Promise<CacheEntry>>();
const BACKOFF_MS = 5 * 60000;

async function loadAccount(cfg: XFeedConfig, handle: string, fetcher: typeof fetch, now: number): Promise<CacheEntry> {
  const key = `${cfg.rsshubUrl}|${handle.toLowerCase()}`, prior = cache.get(key);
  const source = accountSource(handle), tgb = source !== 'x';
  if (prior && now - prior.at < (source === 'tgb' ? TGB_REFRESH_MS : source === 'tgbr' ? TGB_REPLY_REFRESH_MS : (X_REFRESH_SECONDS - 5) * 1000)) return prior;
  // A failing account (rate limit, suspended, renamed) is retried every five minutes, not every refresh.
  if (prior?.failedAt && now - prior.failedAt < BACKOFF_MS) return prior;
  let job = pending.get(key);
  if (!job) {
    job = (async () => {
      try {
        const response = await fetcher(rsshubUrl(cfg, handle), { signal: AbortSignal.timeout(20000), headers: { Accept: 'application/rss+xml,application/xml,text/xml' } });
        if (!response.ok) throw new Error(source === 'tgbr' && response.status === 401 ? '淘股吧 Cookie 已失效，请重新写入服务器' : source === 'tgbr' && response.status === 403 ? '跟帖服务访问密钥无效（403）' : response.status === 403 ? 'RSSHub 访问密钥无效（403）' : response.status === 404 ? '账号不存在或已改名' : response.status === 429 ? (tgb ? '淘股吧限流，稍后重试' : 'X 限流，稍后重试') : `RSSHub 返回 HTTP ${response.status}`);
        const xml = await response.text();
        const parsed = source === 'tgbr' ? parseTgbReplies(xml, handle) : tgb ? parseTgbFeed(xml, handle) : parseXFeed(xml, handle);
        const entry: CacheEntry = { at: now, ...parsed };
        cache.set(key, entry);
        return entry;
      } catch (error) {
        // Never echo a URL here: it carries the access key.
        const message = error instanceof Error && /RSSHub|账号|限流|Cookie|密钥/.test(error.message) ? error.message : source === 'tgbr' ? '跟帖服务无法连接（服务器 1201 端口）' : 'RSSHub 无法连接或请求超时';
        const entry: CacheEntry = prior ? { ...prior, error: message, failedAt: now } : { at: 0, name: handle, avatar: '', posts: [], error: message, failedAt: now };
        cache.set(key, entry);
        return entry;
      } finally { pending.delete(key); }
    })();
    pending.set(key, job);
  }
  return job;
}

/** Merge the followed accounts into one timeline, newest first. Two accounts load at a time to stay gentle on the sources. */
export async function getXFeed(cfg: XFeedConfig, fetcher: typeof fetch = fetch, now = Date.now()): Promise<XFeed> {
  const configured = Boolean(cfg.rsshubUrl && cfg.accounts.length);
  const base = { asOf: new Date(now).toISOString(), configured, refreshSeconds: X_REFRESH_SECONDS };
  if (!configured) return { ...base, posts: [], accounts: cfg.accounts.map(handle => ({ handle, name: handle, avatar: '', latest: null, ok: false, error: '未配置 RSSHub', count: 0 })) };
  const entries: CacheEntry[] = new Array(cfg.accounts.length);
  let next = 0;
  await Promise.all([0, 1].map(async () => {
    while (next < cfg.accounts.length) { const i = next++; entries[i] = await loadAccount(cfg, cfg.accounts[i], fetcher, now); }
  }));
  const accounts = cfg.accounts.map((handle, i): XAccountStatus => {
    const e = entries[i];
    return { handle, name: e.name, avatar: e.avatar, latest: e.posts[0]?.time ?? null, ok: !e.error, ...(e.error ? { error: e.error, stale: e.posts.length > 0 } : {}), count: e.posts.length };
  });
  const seen = new Set<string>();
  const posts = entries.flatMap(e => e.posts).sort((a, b) => b.time - a.time).filter(p => !seen.has(p.id) && !!seen.add(p.id)).slice(0, 200);
  return { ...base, posts, accounts };
}
export function resetXFeedCache() { cache.clear(); pending.clear(); }
