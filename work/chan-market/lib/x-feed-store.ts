import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { getXFeed, X_DEFAULT_ACCOUNTS, X_HANDLE, type XFeed, type XFeedConfig } from './x-feed.ts';

/** Local-only settings for 大V动态, beside llm.json. The RSSHub access key is stored here and never sent to the page. */
export interface XFeedPublicConfig { rsshubUrl: string; accounts: string[]; hasKey: boolean; configPath: string }
export class XFeedConfigError extends Error { status = 400; }

export function defaultXFeedConfigPath(env = process.env): string {
  if (env.TREND_WORKBENCH_X_CONFIG) return env.TREND_WORKBENCH_X_CONFIG;
  const base = process.platform === 'win32' ? (env.APPDATA || join(homedir(), 'AppData', 'Roaming'))
    : process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support') : (env.XDG_CONFIG_HOME || join(homedir(), '.config'));
  return join(base, 'TrendWorkbench', 'x-feed.json');
}

/** A 淘股吧 entry, as `tgb:123`, a blog link (tgb.cn/blog/123) or a page with `userID=123`; null when it is not one. */
export function normalizeTgbAccount(raw: string): string | null {
  const s = raw.trim();
  const reply = s.match(/^(?:tgbr|淘股吧跟帖)[:：]\s*(\d{1,12})$/i)?.[1];
  if (reply) return `tgbr:${reply}`;
  const site = /^(?:https?:\/\/)?(?:www\.)?(?:tgb|taoguba)\.(?:cn|com\.cn)\//i.test(s);
  // The 最新跟帖 page (moreReplyMod) means the user's replies; a blog link means their posts.
  if (site && /moreReplyMod/i.test(s)) { const id = s.match(/[?&]userID=(\d{1,12})(?:&|#|$)/i)?.[1]; return id ? `tgbr:${id}` : null; }
  const id = s.match(/^(?:tgb|淘股吧)[:：]\s*(\d{1,12})$/i)?.[1]
    ?? (site ? (s.match(/[?&]userID=(\d{1,12})(?:&|#|$)/i)?.[1] ?? s.match(/\/blog\/(\d{1,12})(?:[/?#]|$)/)?.[1]) : undefined);
  return id ? `tgb:${id}` : null;
}

export function normalizeXHandles(value: unknown): string[] {
  if (!Array.isArray(value)) return [...X_DEFAULT_ACCOUNTS];
  const out: string[] = [];
  for (const raw of value) {
    if (typeof raw !== 'string') continue;
    const tgb = normalizeTgbAccount(raw);
    const handle = tgb ?? raw.trim().replace(/^@/, '').replace(/^https?:\/\/(?:www\.)?(?:x|twitter)\.com\//i, '').split(/[/?#]/)[0];
    if ((tgb || X_HANDLE.test(handle)) && !out.some(h => h.toLowerCase() === handle.toLowerCase())) out.push(handle);
  }
  return out.slice(0, 30);
}
function normalize(raw: unknown): XFeedConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    rsshubUrl: typeof r.rsshubUrl === 'string' ? r.rsshubUrl.trim().slice(0, 300) : '',
    accessKey: typeof r.accessKey === 'string' ? r.accessKey.trim().slice(0, 200) : '',
    accounts: normalizeXHandles(r.accounts),
    ...(typeof r.tgbReplyUrl === 'string' && /^https?:\/\/[^\s/?#@]+$/.test(r.tgbReplyUrl.trim()) ? { tgbReplyUrl: r.tgbReplyUrl.trim() } : {}),
  };
}

export function createXFeedStore(configPath = defaultXFeedConfigPath(), fetcher: typeof fetch = fetch) {
  async function load(): Promise<XFeedConfig> {
    try { return normalize(JSON.parse(await readFile(configPath, 'utf8'))); }
    catch (error) { if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return normalize(null); throw new XFeedConfigError('大V动态配置文件无法读取。'); }
  }
  const view = (cfg: XFeedConfig): XFeedPublicConfig => ({ rsshubUrl: cfg.rsshubUrl, accounts: cfg.accounts, hasKey: Boolean(cfg.accessKey), configPath });
  return {
    async getConfig() { return view(await load()); },
    async saveConfig(body: unknown): Promise<XFeedPublicConfig> {
      if (!body || typeof body !== 'object') throw new XFeedConfigError('配置格式错误。');
      const b = body as Record<string, unknown>, current = await load();
      const next: XFeedConfig = {
        rsshubUrl: typeof b.rsshubUrl === 'string' ? b.rsshubUrl.trim().slice(0, 300) : current.rsshubUrl,
        accessKey: b.clearKey === true ? '' : typeof b.accessKey === 'string' && b.accessKey.trim() ? b.accessKey.trim().slice(0, 200) : current.accessKey,
        accounts: 'accounts' in b ? normalizeXHandles(b.accounts) : current.accounts,
        ...(current.tgbReplyUrl ? { tgbReplyUrl: current.tgbReplyUrl } : {}),
      };
      if (next.rsshubUrl) {
        let url: URL;
        try { url = new URL(next.rsshubUrl); } catch { throw new XFeedConfigError('RSSHub 地址格式不正确。'); }
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search) throw new XFeedConfigError('RSSHub 地址须为 http(s)://主机:端口，不含账号或参数；密钥请填在单独的输入框。');
        next.rsshubUrl = url.origin + url.pathname.replace(/\/+$/, '');
      }
      if (!next.accounts.length) throw new XFeedConfigError('至少保留一个账号。');
      await mkdir(dirname(configPath), { recursive: true });
      const temp = `${configPath}.${process.pid}.tmp`;
      await writeFile(temp, JSON.stringify(next, null, 2), { mode: 0o600 });
      await rename(temp, configPath);
      return view(next);
    },
    async feed(): Promise<XFeed> { return getXFeed(await load(), fetcher); },
  };
}
