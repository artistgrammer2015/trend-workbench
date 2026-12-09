import type { Candle } from './market-types';

/** A price gap between two adjacent candles: no overlap between the previous bar's range and this bar's range. */
export interface PriceGap { index: number; low: number; high: number; direction: 'up' | 'down'; filledAt: number | null }

/** Gaps whose both bars lie in [start, end). A gap is filled once a later visible bar trades back through its far edge.
 * Gaps smaller than minRatio of price are ignored so minute charts are not covered in tick-size noise. */
export function findGaps(candles: readonly Candle[], start: number, end: number, minRatio = 0.001): PriceGap[] {
  const gaps: PriceGap[] = [];
  const last = Math.min(end, candles.length);
  for (let i = Math.max(1, start + 1); i < last; i++) {
    const prev = candles[i - 1], c = candles[i];
    let gap: PriceGap | null = null;
    if (c.low > prev.high) gap = { index: i, low: prev.high, high: c.low, direction: 'up', filledAt: null };
    else if (c.high < prev.low) gap = { index: i, low: c.high, high: prev.low, direction: 'down', filledAt: null };
    if (!gap || !(gap.low > 0) || (gap.high - gap.low) / gap.low < minRatio) continue;
    for (let j = i + 1; j < last; j++) {
      if (gap.direction === 'up' ? candles[j].low <= gap.low : candles[j].high >= gap.high) { gap.filledAt = j; break; }
    }
    gaps.push(gap);
  }
  return gaps;
}

/** Index of the highest high and lowest low in [start, end); the latest bar wins ties. */
export function visibleExtremes(candles: readonly Candle[], start: number, end: number): { high: number; low: number } | null {
  let high = -1, low = -1;
  for (let i = Math.max(0, start); i < Math.min(end, candles.length); i++) {
    const c = candles[i];
    if (!Number.isFinite(c.high) || !Number.isFinite(c.low)) continue;
    if (high < 0 || c.high >= candles[high].high) high = i;
    if (low < 0 || c.low <= candles[low].low) low = i;
  }
  return high < 0 ? null : { high, low };
}
