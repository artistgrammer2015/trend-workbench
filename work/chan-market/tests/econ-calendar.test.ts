import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyImportance, eventsOn, getEconCalendar, monthGrid, parseCalendar, parseCalendarMonth, splitDataName } from '../lib/econ-calendar.ts';

const row = (o: Record<string, string>) => ({ START_DATE: '2026-12-10 00:00:00', END_DATE: '2026-12-10 00:00:00', ...o });

test('monthGrid covers whole Monday-first weeks', () => {
  const g = monthGrid('2026-12');
  assert.equal(g.start, '2026-11-30');
  assert.equal(g.end, '2027-01-03');
  assert.equal(g.days.length % 7, 0);
  assert.equal(monthGrid('2027-02').start, '2027-02-01'); // Feb 2027 starts on a Monday
  assert.throws(() => monthGrid('2026-13'), RangeError);
});

test('parseCalendarMonth validates and defaults to the Beijing month', () => {
  assert.equal(parseCalendarMonth('2026-12'), '2026-12');
  assert.equal(parseCalendarMonth(null, Date.UTC(2026, 11, 31, 17)), '2027-01');
  assert.throws(() => parseCalendarMonth('1999-01'));
  assert.throws(() => parseCalendarMonth('2026-1'));
});

test('splitDataName separates region, indicator and report period', () => {
  assert.deepEqual(splitDataName('美国:核心CPI:季调:环比(报告期:2026年11月)', '美国'),
    { region: '美国', indicator: '核心CPI', title: '核心CPI:季调:环比', period: '2026年11月' });
  assert.equal(splitDataName('中国：贷款市场报价利率(LPR):1年(报告期:2026年12月)', '中国').indicator, '贷款市场报价利率(LPR)');
  assert.equal(splitDataName('美国:ISM:PMI:制造业:季调', '美国').indicator, 'ISM PMI');
  assert.equal(splitDataName('美国EIA原油库存:变动值', '美国').indicator, 'EIA原油库存');
});

test('importance: Fed and key US/China data are major, inventories are not', () => {
  assert.equal(classifyImportance('fed', '', '', '美联储议息会议'), 3);
  assert.equal(classifyImportance('data', '美国', '新增非农就业人数', ''), 3);
  assert.equal(classifyImportance('data', '美国', '零售商库存', ''), 2);
  assert.equal(classifyImportance('data', '中国', '外来户籍人口数城镇调查失业率', ''), 2);
  assert.equal(classifyImportance('data', '欧盟', 'CPI', ''), 2);
  assert.equal(classifyImportance('data', '菲律宾', 'CPI', ''), 1);
  assert.equal(classifyImportance('event', '', '', '国家统计局将于12月9日公布CPI'), 3);
  assert.equal(classifyImportance('meeting', '', '', '汽车展览会'), 1);
});

test('parseCalendar maps rows, drops duplicates and handles empty results', () => {
  const events = parseCalendar({ result: { data: [
    row({ FE_CODE: '1', FE_NAME: '美国:CPI:季调:环比(报告期:2026年11月)', FE_TYPE: '经济数据', STD_TYPE_CODE: '2', CITY: '美国' }),
    row({ FE_CODE: '1', FE_NAME: 'dup', FE_TYPE: '经济数据', STD_TYPE_CODE: '2', CITY: '美国' }),
    row({ FE_CODE: '2', FE_NAME: '美联储议息会议', FE_TYPE: '美联储议息会议', START_DATE: '2026-12-09 00:00:00' }),
    row({ FE_CODE: '3', FE_NAME: '广州车展', FE_TYPE: '行业会议', STD_TYPE_CODE: '1', START_DATE: '2026-11-27 00:00:00', END_DATE: '2026-12-06 00:00:00', CONTENT: '  车展  ' }),
    row({ FE_CODE: '4', FE_NAME: '' }),
  ] } });
  assert.deepEqual(events.map(e => e.id), ['3', '2', '1']);
  const cpi = events.find(e => e.id === '1')!;
  assert.equal(cpi.short, '美·CPI');
  assert.equal(cpi.period, '2026年11月');
  assert.equal(cpi.importance, 3);
  assert.equal(events.find(e => e.id === '3')!.content, '车展');
  assert.deepEqual(eventsOn(events, '2026-12-01').map(e => e.id), ['3']);
  assert.deepEqual(parseCalendar({ result: null, success: false }), []);
  assert.throws(() => parseCalendar({}));
});

test('getEconCalendar queries the grid span, caches, and serves stale data on failure', async () => {
  const urls: string[] = [];
  let fail = false;
  const fetcher = (async (url: string) => {
    urls.push(url);
    if (fail) throw new Error('down');
    return new Response(JSON.stringify({ success: true, result: { pages: 1, data: [row({ FE_CODE: '9', FE_NAME: 'x', FE_TYPE: '其他会议' })] } }));
  }) as typeof fetch;
  const now = Date.UTC(2030, 0, 5);
  const m = await getEconCalendar('2030-01', fetcher, now);
  assert.equal(m.events.length, 1);
  assert.match(decodeURIComponent(urls[0]), /END_DATE>='2029-12-31'\)\(START_DATE<'2030-02-04'/);
  await getEconCalendar('2030-01', fetcher, now + 1000);
  assert.equal(urls.length, 1);
  fail = true;
  const stale = await getEconCalendar('2030-01', fetcher, now + 3600_000);
  assert.equal(stale.stale, true);
});

test('parseCalendar keeps the Beijing clock time; 00:00 means no time given', () => {
  const [fed, cpi, fair] = parseCalendar({ result: { data: [
    { FE_CODE: 'f', FE_NAME: '美联储议息会议', FE_TYPE: '美联储议息会议', START_DATE: '2026-12-09 03:00:00', END_DATE: '2026-12-10 03:00:00' },
    { FE_CODE: 'c', FE_NAME: '美国:CPI:季调:环比', FE_TYPE: '经济数据', STD_TYPE_CODE: '2', CITY: '美国', START_DATE: '2026-12-10 21:30:00', END_DATE: '2026-12-10 21:30:00' },
    { FE_CODE: 'm', FE_NAME: '车展', FE_TYPE: '行业会议', START_DATE: '2026-12-10 00:00:00', END_DATE: '2026-12-12 00:00:00' },
  ] } });
  assert.deepEqual([fed.startTime, fed.endTime, fed.start, fed.end], ['03:00', '03:00', '2026-12-09', '2026-12-10']);
  assert.deepEqual([cpi.startTime, cpi.endTime], ['21:30', '21:30']);
  assert.deepEqual([fair.startTime, fair.endTime], ['', '']);
});
