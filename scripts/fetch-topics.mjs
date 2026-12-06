#!/usr/bin/env node
// 寸劇のネタ集め。skits/topics/feeds.json の RSS から見出し・短い要約・リンクを集め、
// skits/topics/<日付>.json（ネタ帳）を書く。日付は日本時間。GitHub Actions で毎朝実行する。
//   node scripts/fetch-topics.mjs            # 今日の分
//   node scripts/fetch-topics.mjs 2026-12-07
// 事故・事件・訃報・戦争・政治などの重い話題は除外語で外し、最近のネタ帳・台本と同じ記事も外す。
import { readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFeed, pickTopics, todayJst } from '../js/topics.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dir = path.join(root, 'skits/topics');
const config = JSON.parse(await readFile(path.join(dir, 'feeds.json'), 'utf8'));
const date = process.argv[2] || todayJst();

// 最近使ったリンク（過去のネタ帳と台本の source）
const recent = new Set();
const since = new Date(Date.parse(date) - (config.recentDays || 14) * 86400000).toISOString().slice(0, 10);
for (const f of await readdir(dir)) {
  const m = f.match(/^(\d{4}-\d{2}-\d{2})\.json$/);
  if (!m || m[1] >= date || m[1] < since) continue;
  try { for (const it of JSON.parse(await readFile(path.join(dir, f), 'utf8')).items || []) recent.add(it.link); } catch { /* 壊れたネタ帳は無視 */ }
}
try {
  for (const e of JSON.parse(await readFile(path.join(root, 'skits/catalog.json'), 'utf8')).skits || []) {
    try { const s = JSON.parse(await readFile(path.join(root, e.path), 'utf8')); if (s.source?.link) recent.add(s.source.link); } catch { /* 無視 */ }
  }
} catch { /* 一覧が無ければ無視 */ }

const fetched = [];
const failures = [];
for (const feed of config.feeds) {
  try {
    const r = await fetch(feed.url, { headers: { 'user-agent': 'english-theater-topics/1.0 (+https://github.com/kitune2go/english-theater)' }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const items = parseFeed(await r.text()).map(it => ({ ...it, source: feed.name }));
    fetched.push({ feed: feed.name, items });
  } catch (e) {
    failures.push(`${feed.name}: ${e.message}`);
  }
}
const items = pickTopics(fetched, { exclude: config.exclude, recent, perFeed: config.perFeed, maxItems: config.maxItems });
const out = {
  date,
  note: '寸劇のネタ帳。使うのは話題だけで、記事の文章は台本に使わない。1つ選んで台本の source に title・link・site を書く',
  items,
  failures,
};
await writeFile(path.join(dir, `${date}.json`), JSON.stringify(out, null, 2) + '\n');
console.log(`skits/topics/${date}.json: ${items.length} 件` + (failures.length ? `（取得失敗 ${failures.length}: ${failures.join(' / ')}）` : ''));
if (!items.length) process.exit(1);
