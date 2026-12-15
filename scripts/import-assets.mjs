#!/usr/bin/env node
// PixelPlay Studio のキャラ素材を、このリポジトリの assets/ に取り込む。
// 192px 版（スマホ）と 384px 版（PC）、character.json、still.png だけをコピーし、480px 版と元画像は持ってこない。
//   node scripts/import-assets.mjs ../pixel-play-studio              # 全キャラ
//   node scripts/import-assets.mjs ../pixel-play-studio char.pink-girl char.black-cat
// 取り込んだキャラは丸ごと入れ替える（消えたモーションの絵も残らない）。最後に docs/assets-index.json を作り直す。
// 要らないモーションは assets/import.json の exclude に書く。
import { readFile, writeFile, mkdir, copyFile, rm, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const [src, ...only] = process.argv.slice(2);
if (!src) { console.error('使い方: node scripts/import-assets.mjs <PixelPlay Studio のフォルダ> [キャラID ...]'); process.exit(1); }
const readJson = async p => JSON.parse(await readFile(p, 'utf8'));
const exists = async p => access(p).then(() => true, () => false);
const KEEP = ['192', '384'];
// assets/import.json：キャラごとに取り込まないモーション
const settings = await readJson(path.join(root, 'assets/import.json')).catch(() => ({ characters: {} }));

const srcCatalog = await readJson(path.join(src, 'assets/catalog.json'));
const outCatalogPath = path.join(root, 'assets/catalog.json');
const outCatalog = (await exists(outCatalogPath)) ? await readJson(outCatalogPath) : { schemaVersion: 1, assets: [] };
const targets = (srcCatalog.assets || []).filter(a => a.type === 'character' && (!only.length || only.includes(a.id)));
if (only.length && targets.length !== only.length) {
  const missing = only.filter(id => !targets.some(t => t.id === id));
  console.error('PixelPlay の素材目録にありません: ' + missing.join(', '));
  process.exit(1);
}

let files = 0;
for (const entry of targets) {
  const srcFile = path.join(src, entry.path);
  const srcDir = path.dirname(srcFile);
  const ch = await readJson(srcFile);
  const name = path.basename(srcDir);
  const outDir = path.join(root, 'assets/characters', name);
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  const copy = async rel => {
    const to = path.join(outDir, rel);
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(path.join(srcDir, rel), to);
    files++;
  };

  const out = { ...ch, motions: {} };
  delete out.note;
  out.source = `PixelPlay Studio ${entry.path}（192/384px 版のみ取り込み）`;
  const exclude = new Set(settings.characters?.[entry.id]?.exclude || []);
  for (const [mName, m] of Object.entries(ch.motions || {})) {
    if (exclude.has(mName)) { console.log(`  ${entry.id}: ${mName} は取り込まない（assets/import.json）`); continue; }
    const { frames, variants = {}, master720, ...rest } = m;
    const kept = {};
    for (const size of KEEP) {
      const list = variants[size];
      if (Array.isArray(list) && list.length) kept[size] = list;
    }
    if (!Object.keys(kept).length && Array.isArray(frames) && frames.length) kept['384'] = frames; // 軽量版が無い古い素材
    if (!Object.keys(kept).length) continue;
    for (const list of Object.values(kept)) for (const rel of list) await copy(rel);
    out.motions[mName] = { ...rest, frames: kept['384'] || kept['192'], variants: kept };
  }
  if (ch.still && await exists(path.join(srcDir, ch.still))) await copy(ch.still);
  else delete out.still;
  delete out.model;
  await writeFile(path.join(outDir, 'character.json'), JSON.stringify(out, null, 1) + '\n');

  const relPath = `assets/characters/${name}/character.json`;
  outCatalog.assets = (outCatalog.assets || []).filter(a => a.id !== entry.id);
  outCatalog.assets.push({ id: entry.id, type: 'character', path: relPath });
  console.log(`${entry.id}: モーション ${Object.keys(out.motions).length}`);
}
outCatalog.assets.sort((a, b) => a.id.localeCompare(b.id));
outCatalog.note = 'scripts/import-assets.mjs で PixelPlay Studio から取り込み。手で編集しない';
await writeFile(outCatalogPath, JSON.stringify(outCatalog, null, 1) + '\n');
console.log(`コピーしたファイル: ${files}`);

// 切り抜きの縁を整える（白いフチ・半透明の体を直す。設定は assets/import.json の defringe）
const dirs = targets.map(t => path.basename(path.dirname(t.path)));
try {
  execFileSync('python3', [path.join(root, 'scripts/defringe.py'), ...dirs], { stdio: 'inherit' });
} catch (e) {
  console.warn('縁の整えを省略（python3 と numpy・Pillow が必要）: ' + e.message);
}
// コマ絵を数十枚ずつまとめ絵にする（通信回数を減らして読み込みを速くする。アプリは sheets があればそれを使う）
try {
  execFileSync('python3', [path.join(root, 'scripts/build-sheets.py'), ...dirs], { stdio: 'inherit' });
} catch (e) {
  console.warn('まとめ絵を作れませんでした（python3 と Pillow が必要）。1コマずつ読む形で動きます: ' + e.message);
}
execFileSync(process.execPath, [path.join(root, 'scripts/sync-assets-index.mjs')], { stdio: 'inherit' });
