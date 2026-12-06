#!/usr/bin/env node
// PixelPlay Studio の素材目録から、キャラと使えるモーションの一覧 docs/assets-index.json を作る。
// 台本を書く人（ChatGPT など）が配信元に接続しなくても、使える素材を確認できるようにするため。
//   node scripts/sync-assets-index.mjs                       # 既定の配信URLから
//   node scripts/sync-assets-index.mjs https://example.vercel.app/
//   node scripts/sync-assets-index.mjs ../pixel-play-studio  # 手元の PixelPlay Studio から
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_ASSET_BASE } from '../js/theater.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const source = process.argv[2] || DEFAULT_ASSET_BASE;
const isUrl = /^https?:\/\//.test(source);

async function readJson(rel) {
  if (isUrl) {
    const r = await fetch(new URL(rel, source.endsWith('/') ? source : source + '/'));
    if (!r.ok) throw new Error(`${rel}: HTTP ${r.status}`);
    return r.json();
  }
  return JSON.parse(await readFile(path.join(source, rel), 'utf8'));
}

const catalog = await readJson('assets/catalog.json');
const characters = [];
for (const entry of catalog.assets || []) {
  if (entry.type !== 'character') continue;
  try {
    const ch = await readJson(entry.path);
    characters.push({
      id: entry.id,
      name: ch.name || entry.id,
      facing: ch.facing || 'right',
      scale: ch.scale ?? 1,
      motions: Object.entries(ch.motions || {}).map(([name, m]) => ({
        name,
        label: m.label || '',
        loop: m.loop !== false,
        fps: m.fps || 12,
        frames: (m.variants?.['192'] || m.frames || []).length,
        seconds: Math.round(((m.variants?.['192'] || m.frames || []).length / (m.fps || 12)) * 10) / 10,
        group: m.group || '',
      })),
    });
  } catch (e) {
    console.warn(`skip ${entry.id}: ${e.message}`);
  }
}
const out = {
  note: 'scripts/sync-assets-index.mjs で自動生成。手で編集しない。台本の配役 character には id、演技 motion には motions[].name を使う',
  source: isUrl ? source : 'PixelPlay Studio（ローカル）',
  characters,
};
await mkdir(path.join(root, 'docs'), { recursive: true });
await writeFile(path.join(root, 'docs/assets-index.json'), JSON.stringify(out, null, 2) + '\n');
console.log(`docs/assets-index.json: ${characters.length} characters`);
