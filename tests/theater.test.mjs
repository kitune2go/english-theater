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

test('移動・カメラ・動画の時間割', async () => {
  const { normalizeMove, moveSeconds, cameraOffset, renderTimeline, normalizeCamera, lineCameras, backgroundName } = await import('../js/theater.js');
  assert.deepEqual(normalizeMove(700), { to: 700 });
  assert.deepEqual(normalizeMove({ to: -200, time: 1.5 }), { to: -200, time: 1.5 });
  assert.equal(normalizeMove('x'), null);
  assert.equal(moveSeconds(0, 640), 2);
  assert.equal(moveSeconds(0, 10), 0.4);
  assert.equal(moveSeconds(0, 640, 1), 1);
  assert.deepEqual(cameraOffset(1, 0.5, 0.5, 600, 300), { x: 0, y: 0 });
  assert.deepEqual(cameraOffset(2, 0, 0, 600, 300), { x: 0, y: 0 }, '端は舞台の外を映さない');
  assert.deepEqual(cameraOffset(2, 1, 1, 600, 300), { x: -600, y: -300 });
  assert.equal(normalizeCamera({ zoom: 9 }).zoom, 2.5);
  assert.equal(lineCameras({ camera: [{ zoom: 1.5 }, { shake: 0.5, at: 'end' }] }).length, 2);
  assert.equal(backgroundName('preview'), 'day');
  assert.equal(backgroundName('mars'), 'night');
  const plan = renderTimeline([{ text: 'Hi.' }, { text: 'Yo.', act: { a: { emote: '!', at: 'end' } } }], [1, 2], { intro: 1, hold: 2, card: 3 });
  assert.deepEqual(plan.items.map(i => [i.start, i.dur, i.pause]), [[1, 1, 0.45], [2.45, 2, 0.9]]);
  assert.ok(Math.abs(plan.total - 10.35) < 1e-9);
});

test('検査：移動・カメラ・背景', () => {
  const s = {
    format: 'PixelPlaySkit-v1', id: 'x', cast: { a: { type: 'character', character: 'c' }, b: { type: 'character', character: 'c' } },
    scenes: [{ background: 'mars', actors: { a: {} }, lines: [
      { who: 'a', text: 'Hi', ja: 'やあ', act: { a: { move: { to: 9999 } }, b: { move: 300 } }, camera: { focus: 'zed', at: 'soon' } },
    ] }],
  };
  const r = validateSkit(s);
  assert.ok(r.errors.some(e => e.includes('move.to')));
  assert.ok(r.errors.some(e => e.includes('focus')));
  assert.ok(r.errors.some(e => e.includes('camera.at')));
  assert.ok(r.warnings.some(w => w.includes('mars')));
  assert.ok(r.warnings.some(w => w.includes('出ていない役')));
});

test('まとめ絵の選択とマスの位置', async () => {
  const { pickSheet, sheetCell } = await import('../js/theater.js');
  const m = { sheets: { 192: { cell: [192, 192], cols: 8, per: 32, count: 40, files: ['a.webp', 'b.webp'] } } };
  assert.equal(pickSheet(m, '384').files[0], 'a.webp'); // 384 が無ければ 192
  assert.equal(pickSheet({ frames: ['x'] }, '192'), null);
  const sh = m.sheets[192];
  assert.deepEqual(sheetCell(sh, 0), { file: 0, cols: 8, rows: 4, x: 0, y: 0 });
  assert.deepEqual(sheetCell(sh, 31), { file: 0, cols: 8, rows: 4, x: 100, y: 100 });
  // 2枚目は残り8コマで1行だけ
  assert.deepEqual(sheetCell(sh, 39), { file: 1, cols: 8, rows: 1, x: 100, y: 0 });
});
