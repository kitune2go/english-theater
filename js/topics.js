// ネタ集め用の RSS / Atom の読み取りと選別（依存なし）。
const decode = s => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const strip = s => decode(decode(s || '')).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? m[1] : '';
};

export function parseFeed(xml) {
  const blocks = [...String(xml).matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)].map(m => m[2]);
  return blocks.map(b => {
    let link = strip(tag(b, 'link'));
    if (!link) link = (b.match(/<link[^>]*href="([^"]+)"/i) || [])[1] || '';
    const summary = strip(tag(b, 'description') || tag(b, 'summary') || tag(b, 'content'));
    return {
      title: strip(tag(b, 'title')),
      summary: summary.length > 220 ? summary.slice(0, 217).replace(/\s+\S*$/, '') + '…' : summary,
      link: decode(link).trim(),
      published: strip(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated')),
    };
  }).filter(it => it.title && /^https?:\/\//.test(it.link));
}

export function isExcluded(item, words = []) {
  const text = ` ${item.title} ${item.summary} `.toLowerCase();
  return words.some(w => {
    const k = String(w).toLowerCase();
    return /^[a-z]/.test(k) ? new RegExp(`\\b${k.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text) : text.includes(k);
  });
}

// 配信元ごとに上から perFeed 件ずつ、交互に並べて maxItems 件まで。除外語・最近使った記事・重複見出しは外す。
export function pickTopics(fetched, { exclude = [], recent = new Set(), perFeed = 3, maxItems = 8 } = {}) {
  const seen = new Set();
  const lanes = fetched.map(({ items }) => items.filter(it => {
    const key = it.title.toLowerCase();
    if (seen.has(key) || recent.has(it.link) || isExcluded(it, exclude)) return false;
    seen.add(key);
    return true;
  }).slice(0, perFeed));
  const out = [];
  for (let i = 0; out.length < maxItems && lanes.some(l => l[i]); i++) {
    for (const l of lanes) if (l[i] && out.length < maxItems) out.push(l[i]);
  }
  return out;
}

export function todayJst(now = new Date()) {
  return new Date(now.getTime() + 9 * 3600000).toISOString().slice(0, 10);
}
