import test from 'node:test';
import assert from 'node:assert/strict';
import { chunkLines, getBreakingNews, parseNews, splitHeadline } from '../lib/breaking-news.ts';

test('headlines split into bracketed title and body', () => {
  assert.deepEqual(splitHeadline('【亚行：增长5%】亚洲开发银行9日发布报告'), { title: '亚行：增长5%', body: '亚洲开发银行9日发布报告' });
  assert.deepEqual(splitHeadline('德国高校一项调查显示'), { title: '', body: '德国高校一项调查显示' });
});

test('feed items are parsed newest first and invalid rows dropped', () => {
  const items = parseNews({ items: [
    { id: 1, content: '旧', pubTime: 1000, media: 'A', isHighlight: 0 },
    { id: 2, content: '【新】内容', pubTime: 5000, media: 'B', isHighlight: 1 },
    { id: 3, content: '', pubTime: 6000 },
  ] });
  assert.deepEqual(items.map(i => [i.id, i.time, i.title, i.highlight]), [['2', 5, '新', true], ['1', 1, '', false]]);
  assert.throws(() => parseNews({}));
});

test('long headlines roll in lines, capped with an ellipsis', () => {
  assert.deepEqual(chunkLines('一二三四五六七', 3), ['一二三', '四五六', '七']);
  assert.deepEqual(chunkLines('一二三四五六七八九十', 9), ['一二三四五', '六七八九十']);
  const lines = chunkLines('x'.repeat(50), 10, 3);
  assert.equal(lines.length, 3);
  assert.ok(lines[2].endsWith('…'));
});

test('feed is cached and served stale when the upstream fails', async () => {
  let calls = 0;
  const ok = (async () => { calls++; return new Response(JSON.stringify({ items: [{ id: 1, content: 'a', pubTime: 1000 }] })); }) as unknown as typeof fetch;
  const fail = (async () => { throw new Error('down'); }) as unknown as typeof fetch;
  const t0 = 10_000_000_000;
  assert.equal((await getBreakingNews(ok, t0)).items.length, 1);
  await getBreakingNews(ok, t0 + 1000);
  assert.equal(calls, 1);
  assert.equal((await getBreakingNews(fail, t0 + 10 * 60000)).stale, true);
});
