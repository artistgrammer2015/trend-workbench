import test from 'node:test';
import assert from 'node:assert/strict';
import { baseOf, mergeWatch, validRemoteWatch } from '../lib/watch-sync.ts';
import { createSyncStore } from '../lib/cloud-sync.ts';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Instrument } from '../lib/market-types';

const i = (symbol: string, market: Instrument['market'] = 'cn'): Instrument => ({ id: `${market}:${symbol}`, market, symbol, name: symbol, exchange: '', currency: '' });
const syms = (l: Instrument[]) => l.map(x => x.symbol);

test('three-way merge keeps both sides\' additions and both sides\' removals', () => {
  const base = baseOf(3, [i('A'), i('B'), i('C')]);
  const local = [i('A'), i('C'), i('L')];          // removed B, added L
  const remote = [i('C'), i('A'), i('R')];         // reordered, removed B, added R
  assert.deepEqual(syms(mergeWatch(base, local, remote)), ['C', 'A', 'R', 'L']);
  // remote removed A while local kept it untouched -> A stays removed
  assert.deepEqual(syms(mergeWatch(base, [i('A'), i('B'), i('C')], [i('B'), i('C')])), ['B', 'C']);
  // local removed C while remote kept it -> C goes
  assert.deepEqual(syms(mergeWatch(base, [i('A'), i('B')], [i('A'), i('B'), i('C')])), ['A', 'B']);
});

test('first sync on a computer (no base) is a union, server order first, no duplicates by market+symbol', () => {
  const merged = mergeWatch(null, [i('600519.SH'), i('AAPL', 'us')], [{ ...i('600519.sh'), id: 'other-id' }, i('TSLA', 'us')]);
  assert.deepEqual(syms(merged), ['600519.sh', 'TSLA', 'AAPL']);
});

test('remote watchlist shape check', () => {
  assert.equal(validRemoteWatch([i('A')]), true);
  assert.equal(validRemoteWatch([{ id: 'x', market: 'mars', symbol: 'A', name: 'A' }]), false);
  assert.equal(validRemoteWatch({}), false);
});

test('sync store: key stays local, wrong key rejected, stale write returns the server copy', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sync-')), path = join(dir, 'sync.json');
  const server = { version: 0, data: null as unknown[] | null };
  const calls: { url: string; auth: string }[] = [];
  const fetcher = (async (url: string, init?: RequestInit) => {
    const auth = String((init?.headers as Record<string, string>)?.Authorization || '');
    calls.push({ url, auth });
    if (auth !== 'Bearer good-key') return new Response('{"error":"unauthorized"}', { status: 401 });
    if (init?.method === 'PUT') {
      const b = JSON.parse(String(init.body));
      if (b.baseVersion !== server.version) return new Response(JSON.stringify({ error: 'conflict', current: { doc: 'watchlist', version: server.version, data: server.data } }), { status: 409 });
      server.version++; server.data = b.data;
      return new Response(JSON.stringify({ doc: 'watchlist', version: server.version, updatedAt: '', updatedBy: b.client, data: b.data }));
    }
    return server.version ? new Response(JSON.stringify({ doc: 'watchlist', version: server.version, data: server.data })) : new Response('{"error":"empty"}', { status: 404 });
  }) as typeof fetch;
  const store = createSyncStore(path, fetcher);
  assert.equal((await store.getConfig()).enabled, false);
  await assert.rejects(store.saveConfig({ enabled: true }), /同步密钥/);
  await assert.rejects(store.saveConfig({ enabled: true, key: 'bad' }), /密钥不正确/);
  await assert.rejects(store.saveConfig({ url: 'http://example.com/config', key: 'good-key', enabled: true }), /https/);
  const view = await store.saveConfig({ enabled: true, key: 'good-key' });
  assert.deepEqual([view.enabled, view.hasKey, view.url], [true, true, 'https://altman.cloud-ip.cc/config']);
  assert.equal(JSON.stringify(view).includes('good-key'), false, 'the key is never returned to the page');
  assert.equal((await stat(path)).mode & 0o077, 0, 'config file is private');
  assert.equal(JSON.parse(await readFile(path, 'utf8')).key, 'good-key');
  assert.deepEqual(await store.pull('watchlist'), { doc: 'watchlist', version: 0, data: null });
  const rec = await store.push('watchlist', { baseVersion: 0, data: [i('A')] });
  assert.equal(rec.version, 1);
  await assert.rejects(store.push('watchlist', { baseVersion: 0, data: [] }), (e: Error & { status?: number; current?: { version: number } }) => e.status === 409 && e.current?.version === 1);
  assert.ok(calls.every(c => c.url.startsWith('https://altman.cloud-ip.cc/config/v1/')));
});
