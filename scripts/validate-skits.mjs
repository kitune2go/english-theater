#!/usr/bin/env node
// 日次台本の検査。skits/catalog.json に載っている全台本を確認し、エラーがあれば終了コード 1。
//   node scripts/validate-skits.mjs
// docs/assets-index.json があれば、キャラID（エラー）とモーション名（注意）も照合する。
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateSkit } from '../js/theater.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = async rel => JSON.parse(await readFile(path.join(root, rel), 'utf8'));
const errors = [], warnings = [];

let assets = null;
try { assets = await read('docs/assets-index.json'); } catch { warnings.push('docs/assets-index.json が無いため素材の照合を省略'); }

let catalog;
try { catalog = await read('skits/catalog.json'); } catch (e) { console.error('skits/catalog.json を読めません: ' + e.message); process.exit(1); }
if (!Array.isArray(catalog.skits)) { console.error('skits/catalog.json に skits 配列がありません'); process.exit(1); }

const ids = new Set(), dates = new Set();
for (const [i, e] of catalog.skits.entries()) {
  const where = `catalog.skits[${i}]`;
  if (!e?.id || !e?.path || !e?.date || !e?.title) { errors.push(`${where}: id・date・title・path が必要です`); continue; }
  if (ids.has(e.id)) errors.push(`${where}: id「${e.id}」が重複しています`);
  if (dates.has(e.date)) errors.push(`${where}: date「${e.date}」が重複しています（1日1本）`);
  ids.add(e.id); dates.add(e.date);
  if (e.path !== `skits/${e.id}.json`) errors.push(`${where}: path は skits/${e.id}.json にしてください`);
  if (!e.id.startsWith(e.date + '-')) errors.push(`${where}: id は「${e.date}-英小文字の題名」にしてください`);
  try { await access(path.join(root, e.path)); } catch { errors.push(`${where}: ${e.path} がありません`); continue; }
  let s;
  try { s = await read(e.path); } catch (err) { errors.push(`${e.path}: JSON として読めません（${err.message}）`); continue; }
  const r = validateSkit(s, { daily: true, assets });
  errors.push(...r.errors.map(x => `${e.path}: ${x}`));
  warnings.push(...r.warnings.map(x => `${e.path}: ${x}`));
  if (s.id !== e.id) errors.push(`${e.path}: 台本の id と目録の id が違います`);
  if (s.date !== e.date) errors.push(`${e.path}: 台本の date と目録の date が違います`);
  if (s.title !== e.title) warnings.push(`${e.path}: 台本の title と目録の title が違います`);
}

for (const w of warnings) console.warn('注意: ' + w);
for (const x of errors) console.error('エラー: ' + x);
console.log(`${catalog.skits.length} 本を検査: エラー ${errors.length}・注意 ${warnings.length}`);
process.exit(errors.length ? 1 : 0);
