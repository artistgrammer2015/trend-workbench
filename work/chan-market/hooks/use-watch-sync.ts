'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Instrument } from '@/lib/market-types';
import { baseOf, mergeWatch, sameWatch, validRemoteWatch, type SyncBase } from '@/lib/watch-sync';
import { instrumentKey } from '@/lib/watchlist-file';

/**
 * Keeps the watchlist in step with the cloud copy (through the local service's /api/sync/*).
 *  - on start, when the window regains focus and every 60 s: pull; take the server list if it is newer
 *  - after a local change: push (debounced 1.5 s); on a conflict merge three-way and push again
 * Works offline: failures only set the status, the local list keeps working.
 */
export type SyncState = { enabled: boolean; status: 'off' | 'idle' | 'syncing' | 'ok' | 'error'; message: string; at: number | null };

const BASE_KEY = 'chan-watchlist-sync-base-v1';
const readBase = (): SyncBase | null => { try { const b = JSON.parse(localStorage.getItem(BASE_KEY) || 'null'); return b && Number.isInteger(b.version) && Array.isArray(b.keys) ? b : null; } catch { return null; } };
const writeBase = (b: SyncBase | null) => { try { if (b) localStorage.setItem(BASE_KEY, JSON.stringify(b)); else localStorage.removeItem(BASE_KEY); } catch { /* private mode */ } };

export function useWatchSync(watchlist: Instrument[], apply: (list: Instrument[]) => void, ready: boolean) {
  const [state, setState] = useState<SyncState>({ enabled: false, status: 'off', message: '', at: null });
  const listRef = useRef(watchlist); listRef.current = watchlist;
  const applied = useRef<Instrument[] | null>(null);  // last list that came from (or went to) the server
  const busy = useRef(false), enabled = useRef(false), timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const push = useCallback(async (list: Instrument[], depth = 0): Promise<void> => {
    const base = readBase();
    const r = await fetch('/api/sync/doc/watchlist', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseVersion: base?.version ?? 0, data: list }) });
    const v = await r.json().catch(() => ({}));
    if (r.status === 409 && depth < 2) {
      const cur = v.current;
      const remote: Instrument[] = cur && validRemoteWatch(cur.data) ? cur.data : [];
      const merged = mergeWatch(base, list, remote);
      writeBase(baseOf(cur?.version ?? 0, remote));
      if (!sameWatch(merged, listRef.current)) { applied.current = merged; apply(merged); }
      if (sameWatch(merged, remote)) { applied.current = merged; return; }
      return push(merged, depth + 1);
    }
    if (!r.ok) throw new Error(v.error || `HTTP ${r.status}`);
    writeBase(baseOf(v.version, list));
    applied.current = list;
  }, [apply]);

  const sync = useCallback(async () => {
    if (!enabled.current || busy.current) return;
    busy.current = true; setState(s => ({ ...s, status: 'syncing' }));
    try {
      const r = await fetch('/api/sync/doc/watchlist', { cache: 'no-store' });
      const v = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(v.error || `HTTP ${r.status}`);
      const base = readBase(), local = listRef.current;
      if (v.version === 0 || v.data === null) {
        await push(local);                                   // first computer: seed the cloud copy
      } else if (!validRemoteWatch(v.data)) {
        throw new Error('云端自选格式不正确');
      } else if (!base) {
        // First sync on this computer: union of both, server order first, then push if anything was added.
        const merged = mergeWatch(null, local, v.data);
        writeBase(baseOf(v.version, v.data));
        applied.current = merged;
        if (!sameWatch(merged, local)) apply(merged);
        if (!sameWatch(merged, v.data)) await push(merged);
      } else if (v.version !== base.version) {
        // Another computer wrote. Merge three-way; upload only if this computer had its own unsent edits.
        const localKeys = local.map(instrumentKey);
        const localChanged = localKeys.length !== base.keys.length || localKeys.some((k, n) => k !== base.keys[n]);
        const merged = mergeWatch(base, local, v.data);
        writeBase(baseOf(v.version, v.data));
        applied.current = merged;
        if (!sameWatch(merged, local)) apply(merged);
        if (!sameWatch(merged, v.data) && localChanged) await push(merged);
      } else if (!sameWatch(local, v.data)) {
        await push(local);                                   // a local change not yet uploaded
      }
      setState({ enabled: true, status: 'ok', message: '', at: Date.now() });
    } catch (e) {
      setState(s => ({ ...s, status: 'error', message: e instanceof Error ? e.message : '同步失败' }));
    } finally { busy.current = false; }
  }, [apply, push]);

  const refresh = useCallback(async () => {
    try {
      const r = await fetch('/api/sync/config', { cache: 'no-store' }); const c = await r.json();
      enabled.current = Boolean(r.ok && c.enabled);
      setState(s => ({ ...s, enabled: enabled.current, status: enabled.current ? (s.status === 'off' ? 'idle' : s.status) : 'off' }));
      if (enabled.current) await sync();
    } catch { /* local service unavailable */ }
  }, [sync]);

  useEffect(() => { if (ready) void refresh(); }, [ready, refresh]);
  useEffect(() => {
    if (!ready) return;
    const onFocus = () => { if (document.visibilityState === 'visible') void sync(); };
    const id = setInterval(() => void sync(), 60_000);
    window.addEventListener('focus', onFocus); document.addEventListener('visibilitychange', onFocus);
    return () => { clearInterval(id); window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus); };
  }, [ready, sync]);
  // A local edit (star, reorder, import) is uploaded shortly after it settles.
  useEffect(() => {
    if (!ready || !enabled.current || (applied.current && sameWatch(watchlist, applied.current))) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void sync(), 1500);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [watchlist, ready, sync]);

  return { state, refresh, syncNow: sync };
}
