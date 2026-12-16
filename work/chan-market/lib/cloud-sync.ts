import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir, hostname } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * Cloud sync for the watchlist and the 大V account list, through the owner's config-sync service
 * (default https://altman.cloud-ip.cc/config). The sync key stays in a local file beside llm.json
 * and is never sent to the page; the page talks to this local service only.
 *
 * Each document has a server version. A write names the version it was based on; a stale write gets 409
 * with the server copy, and the page decides (merge for the watchlist, keep the server copy otherwise).
 */
export const SYNC_DOCS = ['watchlist', 'x-accounts'] as const;
export type SyncDoc = typeof SYNC_DOCS[number];
export const DEFAULT_SYNC_URL = 'https://altman.cloud-ip.cc/config';

export interface SyncConfig { url: string; key: string; enabled: boolean }
export interface SyncPublicConfig { url: string; enabled: boolean; hasKey: boolean; configPath: string; client: string }
export interface SyncRecord { doc: SyncDoc; version: number; updatedAt: string; updatedBy: string; data: unknown[] }
export class SyncError extends Error {
  status: number; current?: SyncRecord | null;
  constructor(message: string, status = 502, current?: SyncRecord | null) { super(message); this.status = status; this.current = current; }
}

export function defaultSyncConfigPath(env = process.env): string {
  if (env.TREND_WORKBENCH_SYNC_CONFIG) return env.TREND_WORKBENCH_SYNC_CONFIG;
  const base = process.platform === 'win32' ? (env.APPDATA || join(homedir(), 'AppData', 'Roaming'))
    : process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support') : (env.XDG_CONFIG_HOME || join(homedir(), '.config'));
  return join(base, 'TrendWorkbench', 'sync.json');
}

export function isSyncDoc(value: string): value is SyncDoc { return (SYNC_DOCS as readonly string[]).includes(value); }

function normalizeUrl(raw: string): string {
  let url: URL;
  try { url = new URL(raw.trim()); } catch { throw new SyncError('同步地址格式不正确。', 400); }
  if (url.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(url.hostname)) throw new SyncError('同步地址必须是 https://。', 400);
  if (url.username || url.password || url.search || url.hash) throw new SyncError('同步地址不能包含账号或参数；密钥请填在单独的输入框。', 400);
  return url.origin + url.pathname.replace(/\/+$/, '');
}

function normalize(raw: unknown): SyncConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  let url = DEFAULT_SYNC_URL;
  if (typeof r.url === 'string' && r.url.trim()) { try { url = normalizeUrl(r.url); } catch { /* keep the default */ } }
  return { url, key: typeof r.key === 'string' ? r.key.trim().slice(0, 200) : '', enabled: r.enabled === true };
}

const clientName = () => `${process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : process.platform}:${hostname().slice(0, 24)}`;

export function createSyncStore(configPath = defaultSyncConfigPath(), fetcher: typeof fetch = fetch) {
  async function load(): Promise<SyncConfig> {
    try { return normalize(JSON.parse(await readFile(configPath, 'utf8'))); }
    catch (error) { if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return normalize(null); throw new SyncError('同步配置文件无法读取。', 500); }
  }
  const view = (cfg: SyncConfig): SyncPublicConfig => ({ url: cfg.url, enabled: cfg.enabled && Boolean(cfg.key), hasKey: Boolean(cfg.key), configPath, client: clientName() });
  async function remote(cfg: SyncConfig, doc: SyncDoc, init?: RequestInit): Promise<Response> {
    if (!cfg.key) throw new SyncError('未设置同步密钥。', 400);
    try {
      return await fetcher(`${cfg.url}/v1/${doc}`, { ...init, signal: AbortSignal.timeout(10000),
        headers: { Authorization: `Bearer ${cfg.key}`, 'Content-Type': 'application/json', ...(init?.headers || {}) } });
    } catch { throw new SyncError('同步服务器无法连接。', 502); }
  }
  async function parse(r: Response): Promise<Record<string, unknown>> {
    try { return await r.json() as Record<string, unknown>; } catch { throw new SyncError(`同步服务器返回异常（HTTP ${r.status}）。`, 502); }
  }
  return {
    async getConfig() { return view(await load()); },
    async saveConfig(body: unknown): Promise<SyncPublicConfig> {
      if (!body || typeof body !== 'object') throw new SyncError('配置格式错误。', 400);
      const b = body as Record<string, unknown>, current = await load();
      const next: SyncConfig = {
        url: typeof b.url === 'string' && b.url.trim() ? normalizeUrl(b.url) : current.url,
        key: b.clearKey === true ? '' : typeof b.key === 'string' && b.key.trim() ? b.key.trim().slice(0, 200) : current.key,
        enabled: typeof b.enabled === 'boolean' ? b.enabled : current.enabled,
      };
      if (next.enabled && !next.key) throw new SyncError('开启同步前请先填写同步密钥。', 400);
      if (next.enabled && next.key !== current.key) {
        const r = await remote(next, 'watchlist');
        if (r.status === 401) throw new SyncError('同步密钥不正确。', 400);
        if (r.status !== 200 && r.status !== 404) throw new SyncError(`同步服务器返回 HTTP ${r.status}。`, 502);
      }
      await mkdir(dirname(configPath), { recursive: true });
      const temp = `${configPath}.${process.pid}.tmp`;
      await writeFile(temp, JSON.stringify(next, null, 2), { mode: 0o600 });
      await rename(temp, configPath);
      return view(next);
    },
    /** The server copy, or version 0 with null data when the document was never written. */
    async pull(doc: SyncDoc): Promise<SyncRecord | { doc: SyncDoc; version: 0; data: null }> {
      const cfg = await load();
      if (!cfg.enabled) throw new SyncError('同步未开启。', 409);
      const r = await remote(cfg, doc);
      if (r.status === 404) return { doc, version: 0, data: null };
      const v = await parse(r);
      if (r.status === 401) throw new SyncError('同步密钥不正确。', 401);
      if (!r.ok) throw new SyncError(String(v.error || `HTTP ${r.status}`), 502);
      return v as unknown as SyncRecord;
    },
    async push(doc: SyncDoc, body: unknown): Promise<SyncRecord> {
      const cfg = await load();
      if (!cfg.enabled) throw new SyncError('同步未开启。', 409);
      const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
      if (!Number.isInteger(b.baseVersion) || !Array.isArray(b.data)) throw new SyncError('同步数据格式错误。', 400);
      const r = await remote(cfg, doc, { method: 'PUT', body: JSON.stringify({ baseVersion: b.baseVersion, data: b.data, client: clientName() }) });
      const v = await parse(r);
      if (r.status === 409) throw new SyncError('云端已有更新的版本。', 409, (v.current as SyncRecord) ?? null);
      if (r.status === 401) throw new SyncError('同步密钥不正确。', 401);
      if (r.status === 422) throw new SyncError('云端拒绝了这份数据（格式不符）。', 422);
      if (!r.ok) throw new SyncError(String(v.error || `HTTP ${r.status}`), 502);
      return v as unknown as SyncRecord;
    },
  };
}
