import type { Instrument } from './market-types';
import { instrumentKey } from './watchlist-file.ts';

/**
 * Page-side rules for cloud sync of the watchlist (pure, testable).
 *
 * The watchlist keeps a local "base": the server version and the list as it was at that version.
 * On a conflict (another computer wrote first) the lists are merged three-way against the base:
 * an item one side added stays, an item one side removed goes, the order follows the server copy
 * with local additions appended. A plain union would bring back every removed symbol.
 */
export interface SyncBase { version: number; keys: string[] }

const key = (i: Instrument) => instrumentKey(i);

export function mergeWatch(base: SyncBase | null, local: Instrument[], remote: Instrument[]): Instrument[] {
  const baseKeys = new Set(base?.keys ?? []);
  const localKeys = new Set(local.map(key)), remoteKeys = new Set(remote.map(key));
  const removedLocally = new Set([...baseKeys].filter(k => !localKeys.has(k)));
  const out: Instrument[] = [], seen = new Set<string>();
  for (const item of remote) {
    const k = key(item);
    if (seen.has(k) || removedLocally.has(k)) continue;
    seen.add(k); out.push(item);
  }
  for (const item of local) {
    const k = key(item);
    // Kept only if added locally since the base; if it was in the base and the server dropped it, it stays dropped.
    if (seen.has(k) || (baseKeys.has(k) && !remoteKeys.has(k))) continue;
    seen.add(k); out.push(item);
  }
  return out;
}

export const sameWatch = (a: Instrument[], b: Instrument[]) => a.length === b.length && a.every((x, i) => key(x) === key(b[i]));
export const baseOf = (version: number, list: Instrument[]): SyncBase => ({ version, keys: list.map(key) });

/** A server watchlist entry is accepted only with the fields the page relies on. */
export function validRemoteWatch(data: unknown): data is Instrument[] {
  return Array.isArray(data) && data.every(i => i && typeof i === 'object'
    && typeof (i as Instrument).id === 'string' && typeof (i as Instrument).symbol === 'string' && typeof (i as Instrument).name === 'string'
    && ['crypto', 'us', 'cn', 'hk', 'kr', 'jp', 'commodity'].includes((i as Instrument).market));
}
