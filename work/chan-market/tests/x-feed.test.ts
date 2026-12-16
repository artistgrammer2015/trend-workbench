import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getXFeed, parseXFeed, resetXFeedCache, rsshubUrl, htmlToText, X_REFRESH_SECONDS } from '../lib/x-feed.ts';
import { createXFeedStore, normalizeXHandles } from '../lib/x-feed-store.ts';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const item = (id: string, date: string, title: string, html: string, handle = 'iiiinvest') =>
  `<item><title>${esc(title)}</title><description>${esc(html)}</description><link>https://x.com/${handle}/status/${id}</link><guid isPermaLink="false">https://twitter.com/${handle}/status/${id}</guid><pubDate>${date}</pubDate></item>`;
const feed = (name: string, items: string[], handle = 'iiiinvest') =>
  `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Twitter @${name}</title><link>https://x.com/${handle}</link>` +
  `<atom:link href="http://127.0.0.1:1200/twitter/user/${handle}?key=SECRETKEY" rel="self"></atom:link><description>bio</description>` +
  `<image><url>https://pbs.twimg.com/profile_images/1/a.jpg</url><title>Twitter @${name}</title></image>${items.join('')}</channel></rss>`;

test('parses text, line breaks, images, video posters and quoted posts from an RSSHub Twitter feed', () => {
  const xml = feed('电鱼哥', [
    item('2', 'Wed, 09 Dec 2026 03:33:26 GMT', '难吧？', '难吧？<br>赚钱&amp;不易<br><img src="https://pbs.twimg.com/media/x.jpg" referrerpolicy="no-referrer"><img src="https://evil.example/t.png">'),
    item('3', 'Wed, 09 Dec 2026 04:00:00 GMT', 'True', 'True<hr style="border:0"><div class="rsshub-quote">Brivael: 第一行<br>第二行<br><video src="https://video.twimg.com/v.mp4" poster="https://pbs.twimg.com/thumb/q.jpg"></video><br><small>Link: <a href="https://x.com/b/status/9">x</a></small></div>'),
    item('4', 'Wed, 09 Dec 2026 05:00:00 GMT', 'RT elon: hi', 'hi<video poster="https://pbs.twimg.com/amplify_video_thumb/1/img/p.jpg"></video>'),
    item('5', 'not a date', 'bad', 'bad'),
  ]);
  const { name, avatar, posts } = parseXFeed(xml, 'iiiinvest');
  assert.equal(name, '电鱼哥');
  assert.equal(avatar, 'https://pbs.twimg.com/profile_images/1/a.jpg');
  assert.deepEqual(posts.map(p => p.id), ['4', '3', '2']);
  const plain = posts[2];
  assert.equal(plain.text, '难吧？\n赚钱&不易');
  assert.deepEqual(plain.images, ['https://pbs.twimg.com/media/x.jpg']);
  assert.equal(plain.link, 'https://x.com/iiiinvest/status/2');
  const quoted = posts[1];
  assert.equal(quoted.text, 'True');
  assert.deepEqual(quoted.quote, { author: 'Brivael', text: '第一行\n第二行' });
  assert.deepEqual(quoted.images, []);
  assert.equal(posts[0].retweet, true);
  assert.equal(posts[0].video, true);
  assert.deepEqual(posts[0].images, ['https://pbs.twimg.com/amplify_video_thumb/1/img/p.jpg']);
  assert.equal(htmlToText('a&lt;b&gt;&#x1F42E;'), 'a<b>🐮');
});

test('builds the RSSHub URL with the key, and the merged feed never carries it', async () => {
  resetXFeedCache();
  const cfg = { rsshubUrl: 'http://host:1200/', accessKey: 'SECRETKEY', accounts: ['iiiinvest', 'elonmusk', 'gone'] };
  assert.equal(rsshubUrl(cfg, 'elonmusk'), 'http://host:1200/twitter/user/elonmusk/count=20?key=SECRETKEY');
  const calls: string[] = [];
  const fetcher = (async (input: string | URL) => {
    const url = String(input); calls.push(url);
    if (url.includes('/gone/')) return new Response('nope', { status: 404 });
    const handle = url.includes('elonmusk') ? 'elonmusk' : 'iiiinvest';
    return new Response(feed(handle, [item(handle === 'elonmusk' ? '20' : '10', handle === 'elonmusk' ? 'Wed, 09 Dec 2026 06:00:00 GMT' : 'Wed, 09 Dec 2026 05:00:00 GMT', 'x', 'x', handle)], handle));
  }) as unknown as typeof fetch;
  const now = Date.parse('2026-12-09T07:00:00Z');
  const result = await getXFeed(cfg, fetcher, now);
  assert.deepEqual(result.posts.map(p => p.id), ['20', '10']);
  assert.deepEqual(result.accounts.map(a => [a.handle, a.ok, a.error ?? '']), [['iiiinvest', true, ''], ['elonmusk', true, ''], ['gone', false, '账号不存在或已改名']]);
  assert.ok(!JSON.stringify(result).includes('SECRETKEY'));
  // Cached for the refresh window; a failing account backs off for five minutes.
  await getXFeed(cfg, fetcher, now + 30000);
  await getXFeed(cfg, fetcher, now + (X_REFRESH_SECONDS + 10) * 1000);
  assert.equal(calls.filter(c => c.includes('/gone/')).length, 1);
  assert.equal(calls.filter(c => c.includes('/elonmusk/')).length, 2);
});

test('a network failure reports a generic message and keeps earlier posts as stale', async () => {
  resetXFeedCache();
  const cfg = { rsshubUrl: 'http://host:1200', accessKey: 'SECRETKEY', accounts: ['iiiinvest'] };
  let fail = false;
  const fetcher = (async () => { if (fail) throw new TypeError('fetch failed http://host:1200/?key=SECRETKEY'); return new Response(feed('a', [item('1', 'Wed, 09 Dec 2026 05:00:00 GMT', 'x', 'x')])); }) as unknown as typeof fetch;
  const now = Date.parse('2026-12-09T07:00:00Z');
  await getXFeed(cfg, fetcher, now);
  fail = true;
  const result = await getXFeed(cfg, fetcher, now + (X_REFRESH_SECONDS + 10) * 1000);
  assert.equal(result.posts.length, 1);
  assert.deepEqual([result.accounts[0].ok, result.accounts[0].stale, result.accounts[0].error], [false, true, 'RSSHub 无法连接或请求超时']);
  assert.ok(!JSON.stringify(result).includes('SECRETKEY'));
});

test('the local store hides the key, keeps it when left blank and validates input', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'xfeed-')), 'x-feed.json');
  const store = createXFeedStore(path);
  assert.deepEqual((await store.getConfig()).accounts, ['xiaomustock', 'iiiinvest', 'thankUcrypto', 'elonmusk', 'realDonaldTrump', 'kwkwonxbt', 'laozhang1982', 'tgb:5840393']);
  const saved = await store.saveConfig({ rsshubUrl: 'http://103.0.0.1:1200/', accessKey: 'abc', accounts: ['@elonmusk', 'https://x.com/iiiinvest/status/1', 'bad handle!', 'ELONMUSK'] });
  assert.deepEqual(saved, { rsshubUrl: 'http://103.0.0.1:1200', accounts: ['elonmusk', 'iiiinvest'], hasKey: true, configPath: path });
  await store.saveConfig({ accounts: ['kwkwonxbt'] });
  assert.equal(JSON.parse(await readFile(path, 'utf8')).accessKey, 'abc');
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  await assert.rejects(store.saveConfig({ rsshubUrl: 'http://h:1200/?key=x' }), /不含账号或参数/);
  await assert.rejects(store.saveConfig({ accounts: [] }), /至少保留一个账号/);
  assert.deepEqual(normalizeXHandles(['@a_b', 'a_b', 'toolonghandle1234']), ['a_b']);
});

test('淘股吧 accounts: entry formats, RSSHub route and blog parsing', async () => {
  const { parseTgbFeed, rsshubUrl: url } = await import('../lib/x-feed.ts');
  const { normalizeTgbAccount } = await import('../lib/x-feed-store.ts');
  assert.equal(normalizeTgbAccount('tgb:5840393'), 'tgb:5840393');
  assert.equal(normalizeTgbAccount('淘股吧：5840393'), 'tgb:5840393');
  assert.equal(normalizeTgbAccount('https://www.tgb.cn/user/blog/moreReplyMod?userID=5840393'), 'tgbr:5840393');
  assert.equal(normalizeTgbAccount('tgbr:5840393'), 'tgbr:5840393');
  assert.equal(normalizeTgbAccount('https://www.tgb.cn/blog/5840393'), 'tgb:5840393');
  assert.equal(normalizeTgbAccount('https://evil.example/blog/5840393'), null);
  assert.equal(normalizeTgbAccount('elonmusk'), null);
  assert.deepEqual(normalizeXHandles(['@elonmusk', 'https://www.tgb.cn/blog/5840393', 'tgb:5840393']), ['elonmusk', 'tgb:5840393']);
  assert.equal(url({ rsshubUrl: 'http://h:1200/', accessKey: 'k', accounts: [] }, 'tgb:5840393'), 'http://h:1200/taoguba/blog/5840393?key=k');
  const xml = `<rss><channel><title>淘股吧 - 子语观市</title><image><url>https://image.tgb.cn/img/a.jpg</url></image>
    <item><title>12.9复盘：再度缩量</title><description>&lt;div&gt;大势走弱&lt;span style="display:none; padding: 10px 0;"&gt;[淘股吧]&lt;/span&gt;&lt;br&gt;&lt;b&gt;跟势入题&lt;/b&gt;&lt;img src="https://image.tgb.cn/x.png"&gt;&lt;img src="https://evil.example/y.png"&gt;&lt;/div&gt;</description>
    <link>https://www.tgb.cn/a/2xo5vGi6W0P</link><pubDate>Wed, 09 Dec 2026 08:35:00 GMT</pubDate></item>
    <item><title>bad</title><link>https://evil.example/a/1</link><pubDate>Wed, 09 Dec 2026 08:35:00 GMT</pubDate></item></channel></rss>`;
  const feed = parseTgbFeed(xml, 'tgb:5840393');
  assert.equal(feed.name, '子语观市');
  assert.equal(feed.avatar, 'https://image.tgb.cn/img/a.jpg');
  assert.equal(feed.posts.length, 1);
  const p = feed.posts[0];
  assert.equal(p.id, 'tgb:2xo5vGi6W0P');
  assert.equal(p.title, '12.9复盘：再度缩量');
  assert.equal(p.source, 'tgb');
  assert.equal(p.text, '大势走弱\n跟势入题');
  assert.deepEqual(p.images, ['https://image.tgb.cn/x.png']);
});

test('淘股吧跟帖: reply feed URL on port 1201 and parsing', async () => {
  const { parseTgbReplies, rsshubUrl: url, tgbReplyBase } = await import('../lib/x-feed.ts');
  const cfg = { rsshubUrl: 'http://h:1200', accessKey: 'k', accounts: [] };
  assert.equal(tgbReplyBase(cfg), 'http://h:1201');
  assert.equal(url(cfg, 'tgbr:5840393'), 'http://h:1201/taoguba/replies/5840393?key=k');
  assert.equal(url({ ...cfg, tgbReplyUrl: 'https://feed.example/' }, 'tgbr:1'), 'https://feed.example/taoguba/replies/1?key=k');
  const xml = `<rss><channel><title>淘股吧跟帖 - 子语观市</title><image><url>https://image.tgb.cn/a.png</url></image>
    <item><title>冲高减了</title><description>冲高减了，没有接</description><link>https://www.tgb.cn/a/2xo5vGi6W0P/105934104#105934104</link>
    <pubDate>Thu, 10 Dec 2026 02:32:00 GMT</pubDate><category>12.9复盘：再度缩量</category><floor>8</floor></item>
    <item><title>x</title><description>x</description><link>https://evil.example/a/1/2#2</link><pubDate>Thu, 10 Dec 2026 02:32:00 GMT</pubDate></item></channel></rss>`;
  const f = parseTgbReplies(xml, 'tgbr:5840393');
  assert.equal(f.name, '子语观市');
  assert.equal(f.posts.length, 1);
  assert.equal(f.posts[0].id, 'tgbr:105934104');
  assert.equal(f.posts[0].source, 'tgbr');
  assert.equal(f.posts[0].reply, false); // not hidden by 隐藏回复
  assert.deepEqual(f.posts[0].quote, { author: '跟帖于（8楼）', text: '《12.9复盘：再度缩量》' });
});
