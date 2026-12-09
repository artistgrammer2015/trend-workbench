import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getXFeed, parseXFeed, resetXFeedCache, rsshubUrl, htmlToText } from '../lib/x-feed.ts';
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
  await getXFeed(cfg, fetcher, now + 70000);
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
  const result = await getXFeed(cfg, fetcher, now + 120000);
  assert.equal(result.posts.length, 1);
  assert.deepEqual([result.accounts[0].ok, result.accounts[0].stale, result.accounts[0].error], [false, true, 'RSSHub 无法连接或请求超时']);
  assert.ok(!JSON.stringify(result).includes('SECRETKEY'));
});

test('the local store hides the key, keeps it when left blank and validates input', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'xfeed-')), 'x-feed.json');
  const store = createXFeedStore(path);
  assert.deepEqual((await store.getConfig()).accounts, ['xiaomustock', 'iiiinvest', 'thankUcrypto', 'elonmusk', 'realDonaldTrump', 'kwkwonxbt']);
  const saved = await store.saveConfig({ rsshubUrl: 'http://103.0.0.1:1200/', accessKey: 'abc', accounts: ['@elonmusk', 'https://x.com/iiiinvest/status/1', 'bad handle!', 'ELONMUSK'] });
  assert.deepEqual(saved, { rsshubUrl: 'http://103.0.0.1:1200', accounts: ['elonmusk', 'iiiinvest'], hasKey: true, configPath: path });
  await store.saveConfig({ accounts: ['kwkwonxbt'] });
  assert.equal(JSON.parse(await readFile(path, 'utf8')).accessKey, 'abc');
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  await assert.rejects(store.saveConfig({ rsshubUrl: 'http://h:1200/?key=x' }), /不含账号或参数/);
  await assert.rejects(store.saveConfig({ accounts: [] }), /至少保留一个账号/);
  assert.deepEqual(normalizeXHandles(['@a_b', 'a_b', 'toolonghandle1234']), ['a_b']);
});
