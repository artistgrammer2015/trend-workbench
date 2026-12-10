/** 财经日历: Eastmoney's public calendar (data.eastmoney.com/cjrl), the same datacenter report the page itself queries. */
export type CalKind = 'data' | 'fed' | 'meeting' | 'forum' | 'event';
export type CalImportance = 1 | 2 | 3;
export interface CalEvent {
  id: string; name: string; title: string; kind: CalKind; typeLabel: string;
  start: string; end: string; region: string; period: string;
  /** Beijing time "HH:MM" from the source; '' when the source gives none (it stores 00:00:00 for all-day items). */
  startTime: string; endTime: string;
  /** Short cell label, e.g. "美·核心CPI"; data releases that share one indicator share one label. */
  short: string; content: string; sponsor: string; importance: CalImportance;
}
export interface CalMonth { month: string; start: string; end: string; events: CalEvent[]; source: string; sourceUrl: string; asOf: string; stale?: boolean }

export const CAL_SOURCE_URL = 'https://data.eastmoney.com/cjrl/default.html';
const API = 'https://datacenter.eastmoney.com/web/api/data/v1/get';
const COLUMNS = 'START_DATE,END_DATE,FE_CODE,FE_NAME,FE_TYPE,CONTENT,STD_TYPE_CODE,SPONSOR_NAME,CITY';
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

const REGION_SHORT: Record<string, string> = {
  美国: '美', 中国: '中', 欧盟: '欧', 欧元区: '欧', 日本: '日', 英国: '英', 中国香港: '港', 德国: '德', 加拿大: '加',
  澳大利亚: '澳', 法国: '法', 韩国: '韩', 瑞士: '瑞', 意大利: '意', 中国台湾: '台', 中国澳门: '澳门', 新西兰: '新西兰',
};
const MAJOR = new Set(['美国', '中国']);
const SECONDARY = new Set(['欧盟', '欧元区', '日本', '英国', '中国香港', '德国']);
// Releases that move markets: inflation, jobs, growth, PMI, retail, credit and policy rates.
const KEY_DATA = /(核心)?CPI|(核心)?PPI|非农|失业率|GDP|PCE|PMI|零售|社会消费品|LPR|利率|社会融资|新增人民币贷款|进出口金额|工业增加值/;
const MINOR_DATA = /库存|户籍|累计值/;
const KEY_EVENT = /美联储|议息|降准|降息|加息|关税|国家统计局|央行|人民银行|证监会|国务院|政治局|财政部/;
const isKeyData = (indicator: string) => KEY_DATA.test(indicator) && !MINOR_DATA.test(indicator);

const text = (v: unknown) => typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
const day = (v: unknown) => { const s = text(v).slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''; };
const clock = (v: unknown) => { const m = /^\d{4}-\d{2}-\d{2}[ T](\d{2}):(\d{2})/.exec(text(v)); return m && `${m[1]}:${m[2]}` !== '00:00' ? `${m[1]}:${m[2]}` : ''; };

export function classifyImportance(kind: CalKind, region: string, indicator: string, name: string): CalImportance {
  if (kind === 'fed') return 3;
  if (kind === 'data') {
    if (MAJOR.has(region)) return isKeyData(indicator) ? 3 : 2;
    return SECONDARY.has(region) && isKeyData(indicator) ? 2 : 1;
  }
  if (kind === 'event') return KEY_EVENT.test(name) ? 3 : 2;
  return kind === 'forum' ? 2 : 1;
}

/** "美国:核心CPI:季调:环比(报告期:2026年11月)" → region 美国, indicator 核心CPI, title 核心CPI:季调:环比, period 2026年11月. */
export function splitDataName(raw: string, city: string): { region: string; indicator: string; title: string; period: string } {
  const periodMatch = raw.match(/[(（]报告期[:：]\s*([^)）]+)[)）]\s*$/);
  const body = raw.replace(/[(（]报告期[:：][^)）]*[)）]\s*$/, '').replace(/：/g, ':').trim();
  const parts = body.split(':').map(s => s.trim()).filter(Boolean);
  let region = city;
  if (parts.length > 1 && (parts[0] === city || parts[0] in REGION_SHORT)) region = parts.shift()!;
  else if (parts.length && city && parts[0].startsWith(city) && parts[0].length > city.length) parts[0] = parts[0].slice(city.length);
  const head = parts[0] === '全球' && parts[1] ? parts[1] : parts[0] || body;
  const indicator = /^(ISM|DOE|EIA)$/.test(head) && parts[1] ? `${head} ${parts[1]}` : head;
  return { region: region || city, indicator, title: parts.join(':') || body, period: periodMatch?.[1]?.trim() ?? '' };
}

function kindOf(feType: string, std: string): CalKind {
  if (feType.includes('议息')) return 'fed';
  if (feType === '经济数据' || std === '2') return 'data';
  if (feType === '高峰论坛') return 'forum';
  if (feType.includes('会议') || std === '1') return 'meeting';
  return 'event';
}
const TYPE_LABEL: Record<CalKind, string> = { data: '经济数据', fed: '央行议息', meeting: '会议', forum: '论坛', event: '事件' };

export function parseCalendar(payload: unknown): CalEvent[] {
  const result = (payload as { result?: { data?: unknown } | null; success?: boolean })?.result;
  if (result === null) return []; // the API answers result:null when the range is empty
  const rows = result?.data;
  if (!Array.isArray(rows)) throw new Error('财经日历接口返回格式异常。');
  const seen = new Set<string>();
  return rows.flatMap((raw): CalEvent[] => {
    const r = raw as Record<string, unknown>;
    const name = text(r.FE_NAME), start = day(r.START_DATE);
    if (!name || !start) return [];
    const id = text(r.FE_CODE) || `${start}:${name}`;
    if (seen.has(id)) return [];
    seen.add(id);
    const end = day(r.END_DATE) || start, feType = text(r.FE_TYPE), city = text(r.CITY);
    const kind = kindOf(feType, text(r.STD_TYPE_CODE));
    let region = city, title = name, period = '', short = name, indicator = name;
    if (kind === 'data') {
      ({ region, indicator, title, period } = splitDataName(name, city));
      short = `${REGION_SHORT[region] ?? region}·${indicator}`;
    } else if (kind === 'fed') short = name;
    return [{ id, name, title, kind, typeLabel: kind === 'fed' || kind === 'data' ? TYPE_LABEL[kind] : feType || TYPE_LABEL[kind],
      start, end: end < start ? start : end, region, period, startTime: clock(r.START_DATE), endTime: end < start ? '' : clock(r.END_DATE), short, content: text(r.CONTENT), sponsor: text(r.SPONSOR_NAME),
      importance: classifyImportance(kind, region, indicator, name) }];
  }).sort((a, b) => a.start.localeCompare(b.start) || b.importance - a.importance || (a.startTime || '99').localeCompare(b.startTime || '99') || a.name.localeCompare(b.name));
}

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** Monday-first weeks that cover the month: the grid's first and last day (inclusive). */
export function monthGrid(month: string): { start: string; end: string; days: string[] } {
  const m = MONTH.exec(month);
  if (!m) throw new RangeError('月份格式应为 YYYY-MM。');
  const first = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
  const last = new Date(Date.UTC(Number(m[1]), Number(m[2]), 0));
  const from = new Date(first); from.setUTCDate(1 - (first.getUTCDay() + 6) % 7);
  const to = new Date(last); to.setUTCDate(last.getUTCDate() + (7 - last.getUTCDay()) % 7);
  const days: string[] = [];
  for (const d = new Date(from); d <= to; d.setUTCDate(d.getUTCDate() + 1)) days.push(iso(d));
  return { start: days[0], end: days[days.length - 1], days };
}

export function parseCalendarMonth(value: string | null, now = Date.now()): string {
  if (!value) { const d = new Date(now + 8 * 3600_000); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`; }
  const m = MONTH.exec(value);
  if (!m || Number(m[1]) < 2000 || Number(m[1]) > 2100) throw new RangeError('月份格式应为 YYYY-MM。');
  return value;
}

/** Events that cover a day (multi-day meetings count on every day they run). */
export const eventsOn = (events: CalEvent[], date: string) => events.filter(e => e.start <= date && e.end >= date);

const cache = new Map<string, { at: number; value: CalMonth }>();
const pending = new Map<string, Promise<CalMonth>>();
const TTL = 15 * 60_000;

export async function getEconCalendar(month: string, fetcher: typeof fetch = fetch, now = Date.now()): Promise<CalMonth> {
  const hit = cache.get(month);
  if (hit && now - hit.at < TTL) return hit.value;
  const running = pending.get(month);
  if (running) return running;
  const job = (async () => {
    try {
      const { start, end } = monthGrid(month);
      const next = new Date(`${end}T00:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
      const events: CalEvent[] = [];
      for (let page = 1, pages = 1; page <= pages && page <= 10; page++) {
        const q = new URLSearchParams({ reportName: 'RPT_CPH_FECALENDAR', pageSize: '500', pageNumber: String(page), sortColumns: 'START_DATE', sortTypes: '1',
          source: 'WEB', client: 'WEB', columns: COLUMNS, filter: `(END_DATE>='${start}')(START_DATE<'${iso(next)}')` });
        const response = await fetcher(`${API}?${q}`, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TrendWorkbench/2.0)', Accept: 'application/json', Referer: CAL_SOURCE_URL } });
        if (!response.ok) throw new Error(`财经日历接口返回 HTTP ${response.status}。`);
        const payload = await response.json() as { result?: { pages?: number } | null };
        pages = Math.max(1, Number(payload?.result?.pages) || 1);
        events.push(...parseCalendar(payload));
      }
      const ids = new Set<string>();
      const value: CalMonth = { month, start, end, events: events.filter(e => !ids.has(e.id) && ids.add(e.id)),
        source: '东方财富财经日历', sourceUrl: CAL_SOURCE_URL, asOf: new Date(now).toISOString() };
      cache.set(month, { at: now, value });
      return value;
    } catch (error) {
      if (hit) return { ...hit.value, stale: true };
      throw error;
    } finally { pending.delete(month); }
  })();
  pending.set(month, job);
  return job;
}
