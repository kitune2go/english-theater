import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import {
  chooseSize, cueRatio, flattenLines, frameAt, lineCues, normalizeCue, pickFrames, resolveMotion,
  sceneBaseMotion, sortCatalog, stagePlacement, validateSkit,
} from '../js/theater.js';

const assets = JSON.parse(await readFile(new URL('../docs/assets-index.json', import.meta.url), 'utf8'));
const motions = { idle: { frames: ['a'], variants: { 192: ['s'] } }, walk: { frames: ['w1', 'w2'], loop: true } };

test('存在しないモーションは待機へ置き換える', () => {
  assert.equal(resolveMotion(motions, 'walk'), 'walk');
  assert.equal(resolveMotion(motions, 'dance'), 'idle');
  assert.equal(resolveMotion(motions, 'dance', ['walk']), 'walk');
  assert.equal(resolveMotion({ drive: {} }, 'dance'), 'drive');
  assert.equal(resolveMotion(null, 'idle'), null);
});

test('画質に合うコマを選び、無ければ近い版へ', () => {
  assert.deepEqual(pickFrames(motions.idle, '192'), ['s']);
  assert.deepEqual(pickFrames(motions.idle, '480'), ['a']);
  assert.deepEqual(pickFrames(motions.walk, '192'), ['w1', 'w2']);
  assert.equal(chooseSize({ viewportWidth: 390, renderPx: 300, dpr: 3 }), '192');
  assert.equal(chooseSize({ viewportWidth: 1200, renderPx: 300, dpr: 1 }), '384');
  assert.equal(chooseSize({ viewportWidth: 1200, renderPx: 300, dpr: 2 }), '480');
  assert.equal(chooseSize({ pref: '480', viewportWidth: 390 }), '480');
});

test('ループ・単発・往復のコマ送り', () => {
  assert.deepEqual(frameAt(4, 10, 0.55), { index: 1, done: false });
  assert.deepEqual(frameAt(4, 10, 0.55, { loop: false }), { index: 3, done: true });
  assert.deepEqual(frameAt(4, 10, 0.25, { loop: false }), { index: 2, done: false });
  assert.equal(frameAt(4, 10, 0.4, { pingpong: true }).index, 2);
});

test('台詞ごとの演技：話し手・聞き手・開始/途中/終了', () => {
  const cues = lineCues({ who: 'a', act: { a: 'walk', b: [{ motion: 'jump', at: 'end' }, { emote: '!', at: 0.3 }] } });
  assert.deepEqual(cues.map(c => [c.role, c.motion, c.emote, cueRatio(c.at)]), [
    ['a', 'walk', undefined, 0], ['b', 'jump', undefined, 1], ['b', undefined, '!', 0.3],
  ]);
  assert.equal(lineCues({ who: 'a', motion: 'walk' })[0].role, 'a');
  assert.equal(normalizeCue(42), null);
  assert.equal(cueRatio('later'), null);
});

test('シーン単位の待機モーション（PixelPlay の時間指定形式も読む）', () => {
  assert.equal(sceneBaseMotion({ actors: { a: { motion: 'idle-45' } } }, 'a'), 'idle-45');
  assert.equal(sceneBaseMotion({ actors: { a: { motion: [{ at: 2, motion: 'walk' }, { at: 0, motion: 'sleepy' }] } } }, 'a'), 'sleepy');
  assert.equal(sceneBaseMotion({ actors: {} }, 'a'), 'idle');
});

test('立ち位置と向き', () => {
  const p = stagePlacement({ actors: { a: { x: 300 }, b: { x: 800 }, c: { x: [900, 100], flip: false } } }, ['a', 'b', 'c']);
  assert.equal(p.a.flip, false);
  assert.equal(p.b.flip, true);
  assert.equal(p.c.flip, false);
  assert.equal(Math.round(stagePlacement({}, ['x', 'y']).x.left), 33);
});

test('一覧は新しい日付が先', () => {
  const list = sortCatalog({ skits: [{ id: 'a', path: 'a', date: '2026-12-05' }, { id: 'b', path: 'b', date: '2026-12-06' }, { id: 'x' }] });
  assert.deepEqual(list.map(e => e.id), ['b', 'a']);
  const same = sortCatalog({ skits: [{ id: '2026-12-06-z', path: 'z', date: '2026-12-06' }, { id: '2026-12-06-a', path: 'a', date: '2026-12-06' }] });
  assert.deepEqual(same.map(e => e.id), ['2026-12-06-a', '2026-12-06-z'], '同じ日は後から追加した回が先');
});

test('同梱の日次台本は検査を通る', async () => {
  const s = JSON.parse(await readFile(new URL('../skits/2026-12-06-missing-wallet.json', import.meta.url), 'utf8'));
  const r = validateSkit(s, { daily: true, assets });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
  assert.equal(flattenLines(s).length, 6);
});

test('検査：配役にいない役・無いキャラ・無いモーション', () => {
  const s = {
    format: 'PixelPlaySkit-v1', id: 'x', date: '2026-12-07', title: 'T',
    cast: { a: { type: 'character', character: 'char.pink-girl' }, b: { type: 'character', character: 'char.nobody' } },
    scenes: [{ actors: { a: { motion: 'idle' } }, lines: [{ who: 'a', text: 'Hi.', act: { z: 'walk', a: { motion: 'moonwalk', at: 'soon' } } }] }],
  };
  const r = validateSkit(s, { daily: true, assets });
  assert.ok(r.errors.some(e => e.includes('char.nobody')));
  assert.ok(r.errors.some(e => e.includes('act.z')));
  assert.ok(r.errors.some(e => e.includes('.at')));
  assert.ok(r.errors.some(e => e.includes('.ja')));
  assert.ok(r.warnings.some(w => w.includes('moonwalk')));
});

test('旧形式：ja も act も無い PixelPlay の寸劇台本も読める（注意だけ）', async () => {
  const dir = new URL('../../pixel-play-studio/skits/', import.meta.url);
  let names;
  try { names = await readdir(dir); } catch { return; } // PixelPlay の手元コピーが無ければ省略
  for (const n of names) {
    let s;
    try { s = JSON.parse(await readFile(new URL(n + '/skit.json', dir), 'utf8')); } catch { continue; }
    const r = validateSkit(s);
    assert.deepEqual(r.errors, [], n);
  }
});
