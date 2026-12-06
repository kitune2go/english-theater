import test from 'node:test';
import assert from 'node:assert/strict';
import { isExcluded, parseFeed, pickTopics, todayJst } from '../js/topics.js';
import { validateSkit } from '../js/theater.js';

const rss = `<?xml version="1.0"?><rss><channel><title>X</title>
<item><title><![CDATA[Robot learns to fold laundry]]></title><description><![CDATA[<p>A new robot &amp; its <b>tricks</b>.</p>]]></description><link>https://ex.com/a</link><pubDate>Sun, 06 Dec 2026 01:00:00 GMT</pubDate></item>
<item><title>Two killed in crash</title><description>Sad news</description><link>https://ex.com/b</link></item>
<item><title>Why sourdough is back</title><description>Bread.</description><link>https://ex.com/c</link></item>
</channel></rss>`;
const atom = `<feed><entry><title>Coffee &#8217;s new trend</title><link rel="alternate" href="https://ex.org/x"/><summary>Short.</summary><updated>2026-12-05T00:00:00Z</updated></entry></feed>`;

test('RSS と Atom を読む', () => {
  const a = parseFeed(rss);
  assert.equal(a.length, 3);
  assert.equal(a[0].title, 'Robot learns to fold laundry');
  assert.equal(a[0].summary, 'A new robot & its tricks .');
  assert.equal(parseFeed(atom)[0].link, 'https://ex.org/x');
  assert.equal(parseFeed(atom)[0].title, 'Coffee ’s new trend');
});

test('重い話題・最近使った記事・重複を外し、配信元を交互に', () => {
  const words = ['killed', 'crash', 'war'];
  assert.ok(isExcluded({ title: 'Two killed in crash', summary: '' }, words));
  assert.ok(!isExcluded({ title: 'Software warning', summary: '' }, words));
  const a = parseFeed(rss), b = parseFeed(atom);
  const out = pickTopics([{ items: a }, { items: [...b, { ...a[0] }] }], { exclude: words, recent: new Set(['https://ex.com/c']), perFeed: 3, maxItems: 5 });
  assert.deepEqual(out.map(x => x.link), ['https://ex.com/a', 'https://ex.org/x']);
});

test('日本時間の日付', () => {
  assert.equal(todayJst(new Date('2026-12-06T16:00:00Z')), '2026-12-07');
  assert.equal(todayJst(new Date('2026-12-06T14:59:00Z')), '2026-12-06');
});

test('台本の source の検査', () => {
  const base = { format: 'PixelPlaySkit-v1', id: 'x', cast: { a: { type: 'character', character: 'c' } }, scenes: [{ lines: [{ who: 'a', text: 'Hi', ja: 'やあ' }] }] };
  assert.deepEqual(validateSkit({ ...base, source: { title: 'T', link: 'https://ex.com', site: 'BBC' } }).errors, []);
  assert.ok(validateSkit({ ...base, source: { title: 'T' } }).errors.length);
});
