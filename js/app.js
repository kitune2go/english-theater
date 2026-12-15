import {
  CHARACTER_FORMAT, DEFAULT_ASSET_BASE, STAGE_WIDTH, backgroundName, cameraOffset, chooseSize, cueRatio, ease,
  estimateSpeechSeconds, flattenLines, frameAt, lineCameras, lineCues, moveSeconds, normalizeCamera, pickFrames,
  pickSheet, renderTimeline, resolveMotion, sceneBaseMotion, sheetCell, sortCatalog, stagePlacement, validateSkit,
} from './theater.js?v=20261216a';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const renderMode = params.get('render') === '1'; // 動画の書き出し用（scripts/render-video.py が使う）
const synth = window.speechSynthesis;
const store = {
  get(k, d) { try { return localStorage.getItem('et.' + k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('et.' + k, v); } catch { /* 保存できない環境では覚えない */ } },
};

let skit = null, lines = [], idx = 0, token = 0, timers = [], voices = [];
let lastCancel = -1e9;
let episodes = [], currentScene = -1, size = '192', assetRun = 0, lastWidth = 0;
const defaultAssetBase = new URL(DEFAULT_ASSET_BASE, location.href).href;
let assetBase = params.get('assets') || store.get('assetSource', '') || defaultAssetBase;
let cast = {};                 // 役 → {c, ch, url, error}
const actors = new Map();      // 役 → 舞台上の役者
const catalogCache = new Map(); // 配信元 → Promise<catalog>
const charCache = new Map();    // character.json の URL → Promise<character>
const preloaded = new Map();   // 絵の URL → Promise（読み終わり）
const loadedUrls = new Set();   // 読み終わった絵

const sayStatus = s => { $('status').textContent = s; log('状態: ' + s); };
// ?debug=1 で画面に記録を出す（スマホでの不具合の切り分け用）
const debugLog = [];
const debugOn = params.get('debug') === '1';
function log(msg) {
  const t = (performance.now() / 1000).toFixed(1);
  debugLog.push(`${t}s ${msg}`);
  if (debugLog.length > 80) debugLog.shift();
  if (debugOn) { const el = document.getElementById('debug'); if (el) el.textContent = debugLog.join('\n'); }
}
addEventListener('error', e => log('エラー: ' + e.message));
addEventListener('unhandledrejection', e => log('エラー: ' + (e.reason?.message || e.reason)));
let currentUtterance = null; // Chrome は参照の切れた読み上げの onend を落とすことがあるので持っておく
const later = (fn, ms) => { timers.push(setTimeout(fn, ms)); };
// Android の一部では lang が en_US（下線）になるので両方受け付ける
const isEnglish = v => /^en(?:[-_]|$)/i.test(v.lang || '') || /english/i.test(v.name || '');

async function fetchJson(url, { fresh = false } = {}) {
  let r;
  try {
    const signal = AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined;
    r = await fetch(url, { signal, ...(fresh ? { cache: 'no-store' } : {}) });
  } catch (e) {
    throw new Error(e?.name === 'TimeoutError' ? '時間切れ' : '接続できません（配信元のアクセス保護・CORS・URL を確認）');
  }
  if (r.status === 401 || r.status === 403) throw new Error('HTTP ' + r.status + '（配信元にアクセス保護がかかっています）');
  if (!r.ok) throw new Error('HTTP ' + r.status);
  try { return await r.json(); } catch { throw new Error('JSON ではありません'); }
}

// ---------- 素材（PixelPlay Studio） ----------
function getCatalog(base) {
  if (!catalogCache.has(base)) {
    const p = fetchJson(new URL('assets/catalog.json', base).href);
    p.catch(() => catalogCache.delete(base));
    catalogCache.set(base, p);
  }
  return catalogCache.get(base);
}
function getCharacter(url) {
  if (!charCache.has(url)) {
    const p = fetchJson(url);
    p.catch(() => charCache.delete(url));
    charCache.set(url, p);
  }
  return charCache.get(url);
}

async function loadCast() {
  const run = ++assetRun;
  cast = {};
  for (const [role, c] of Object.entries(skit.cast)) cast[role] = { c, ch: null, url: null, error: null };
  rebuildStage();
  let base;
  try {
    base = new URL(assetBase);
    if (!['http:', 'https:'].includes(base.protocol)) throw 0;
    if (!base.pathname.endsWith('/')) base.pathname += '/';
  } catch { $('assetStatus').textContent = '素材URLが不正です'; return; }
  $('assetStatus').textContent = '素材を取得中…';
  let catalog;
  try { catalog = await getCatalog(base.href); }
  catch (e) { if (run === assetRun) $('assetStatus').textContent = '素材目録を取得できません: ' + e.message + '。台詞は再生できます。'; return; }
  const roles = Object.entries(skit.cast).filter(([, c]) => c?.type === 'character');
  await Promise.all(roles.map(async ([role, c]) => {
    const entry = (catalog.assets || []).find(a => a.id === c.character);
    if (!entry) { cast[role].error = '目録にありません'; return; }
    const url = new URL(entry.path, base).href;
    try {
      const ch = await getCharacter(url);
      // 旧形式：motions が無くても still があれば静止画で出す
      if (ch.format !== CHARACTER_FORMAT && !ch.motions && !ch.still) { cast[role].error = '形式が違います'; return; }
      cast[role].ch = ch; cast[role].url = url;
    } catch (e) { cast[role].error = e.message; }
  }));
  if (run !== assetRun) return;
  const ok = roles.filter(([r]) => cast[r].ch).length;
  const bad = roles.filter(([r]) => cast[r].error).map(([r]) => `${skit.cast[r].name || r}: ${cast[r].error}`);
  $('assetStatus').textContent = `素材定義取得: ${ok} / ${roles.length}` + (bad.length ? '（' + bad.join('、') + '）' : '');
  renderMotionList();
  rebuildStage();
}

function renderMotionList() {
  const root = $('motionList');
  root.replaceChildren();
  for (const [role, info] of Object.entries(cast)) {
    const p = document.createElement('p');
    const head = document.createElement('b');
    head.textContent = `${info.c.name || role}（${info.c.character || info.c.type}）: `;
    p.append(head);
    const motions = info.ch?.motions || {};
    if (!Object.keys(motions).length) p.append(info.error || 'モーションなし');
    for (const [name, m] of Object.entries(motions)) {
      const code = document.createElement('code');
      code.textContent = `${name}${m.loop === false ? '（単発）' : ''}${m.label ? ' ' + m.label : ''}`;
      p.append(code);
    }
    root.append(p);
  }
}

function loadImage(u) {
  if (!preloaded.has(u)) {
    const im = new Image();
    im.decoding = 'async';
    preloaded.set(u, new Promise(r => {
      im.onload = () => { loadedUrls.add(u); (im.decode ? im.decode() : Promise.resolve()).catch(() => {}).then(r); };
      im.onerror = () => { preloaded.delete(u); r(); };
    }));
    im.src = u;
  }
  return preloaded.get(u);
}
function preload(urls) { for (const u of urls) loadImage(u); }
// モーションで使う絵の URL：まとめ絵があればそれ（数枚）、無ければ1コマずつ
function motionAssetUrls(info, m) {
  const sh = pickSheet(m, size);
  return (sh ? sh.files : pickFrames(m, size)).map(f => new URL(f, info.url).href);
}
// 先読みは各モーションの最初の2枚まで（続きは再生中に drawSheet が読む）
function motionUrls(role, name, all = false) {
  const info = cast[role];
  const motions = info?.ch?.motions;
  if (!motions) return [];
  const res = resolveMotion(motions, name, [actors.get(role)?.base]);
  if (!res) return [];
  const urls = motionAssetUrls(info, motions[res]);
  return all ? urls : urls.slice(0, 2);
}
// 今の台詞と次の台詞で使う絵だけ先読みする（全モーションの一括読み込みはしない）
function preloadAround(i) {
  for (const j of [i, i + 1]) {
    const l = lines[j];
    if (!l) continue;
    const scene = skit.scenes[l.sceneIndex];
    for (const role of Object.keys(scene.actors || skit.cast)) preload(motionUrls(role, sceneBaseMotion(scene, role)));
    for (const c of lineCues(l)) if (c.motion) preload(motionUrls(c.role, c.motion));
  }
}

// ---------- 舞台 ----------
// 時計：通常は実時間、動画の書き出し（?render=1）では外から指定した時刻
let virtualNow = null;
const now = () => virtualNow ?? performance.now();
const camera = { zoom: 1, fx: 0.5, fy: 0.5, focus: 'center', from: null, start: 0, dur: 0, shakeStart: 0, shakeUntil: 0 };

function rebuildStage() { currentScene = -1; if (lines.length) show(); }

function stageSize() { const st = $('stage'); return { w: st.clientWidth || 600, h: st.clientHeight || 260 }; }

function buildStage(si) {
  const scene = skit.scenes[si];
  const layer = $('actors');
  layer.replaceChildren();
  actors.clear();
  $('bg').className = 'bg bg-' + backgroundName(scene.background);
  const roles = Object.keys(scene.actors || {}).filter(r => r in skit.cast);
  const onStage = roles.length ? roles : Object.keys(skit.cast);
  const width = skit.size?.[0] || STAGE_WIDTH;
  const place = stagePlacement(scene, onStage, width);
  const { h } = stageSize();
  let maxW = 0;
  for (const role of onStage) {
    const info = cast[role] || { c: skit.cast[role] };
    const scale = (info.c.scale || 1) * (info.ch?.scale || 1);
    const w = Math.round(h * 0.92 * scale);
    maxW = Math.max(maxW, w);
    const el = document.createElement('div');
    el.className = 'actor';
    el.style.width = w + 'px';
    const img = document.createElement('img');
    img.alt = info.c.name || role;
    img.hidden = true;
    const footY = info.ch?.motions?.idle?.footY ?? 0.95;
    img.style.marginBottom = -Math.round((1 - footY) * w) + 'px';
    img.onerror = () => { img.hidden = true; };
    const spr = document.createElement('div');
    spr.className = 'sprite';
    spr.hidden = true;
    spr.style.marginBottom = img.style.marginBottom;
    const emote = document.createElement('div');
    emote.className = 'emote';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = info.c.name || role;
    if (info.c.type === 'ball') { const b = document.createElement('div'); b.className = 'ball'; el.append(b); }
    el.append(img, spr, emote, name);
    layer.append(el);
    const a = scene.actors?.[role] || {};
    const actor = {
      role, el, img, spr, emote, info, base: sceneBaseMotion(scene, role), cur: null, cueActive: false, keep: false,
      x: place[role].x * (STAGE_WIDTH / width), flip: place[role].flip, faceFixed: typeof a.flip === 'boolean',
      move: null, emoteUntil: 0, shownFlip: null,
    };
    actors.set(role, actor);
    if (!info.ch?.motions && info.ch?.still) { img.src = new URL(info.ch.still, info.url).href; img.hidden = false; }
  }
  size = chooseSize({ pref: renderMode ? '480' : $('quality').value, viewportWidth: innerWidth, renderPx: maxW, dpr: devicePixelRatio || 1, saveData: !!navigator.connection?.saveData });
  for (const a of actors.values()) setMotion(a, a.base, { restart: true });
  // PixelPlay 形式の x: [始め, 終わり] と moveTime：シーンの始めに歩いて来る・去る
  for (const [role, a] of Object.entries(scene.actors || {})) {
    const actor = actors.get(role);
    if (actor && Array.isArray(a.x) && typeof a.x[1] === 'number') startMove(actor, { to: a.x[1] * (STAGE_WIDTH / width), time: a.moveTime }, true);
  }
  // カメラはシーンごとに初期化
  const sc = normalizeCamera(scene.camera) || {};
  Object.assign(camera, { zoom: sc.zoom || 1, focus: sc.focus || 'center', from: null, shakeUntil: 0 });
  Object.assign(camera, focusPoint(camera.focus));
  currentScene = si;
}

function setMotion(actor, name, { loop, then, restart = false } = {}) {
  const info = actor.info;
  const motions = info.ch?.motions;
  if (!motions) return;
  const res = resolveMotion(motions, name, [actor.base]);
  if (!res) return;
  const m = motions[res];
  const isLoop = typeof loop === 'boolean' ? loop : m.loop !== false;
  if (!restart && actor.cur?.name === res && actor.cur.loop && isLoop) return;
  const sh = pickSheet(m, size);
  const urls = motionAssetUrls(info, m);
  if (!urls.length) return;
  preload(sh ? urls.slice(0, 1) : urls);
  actor.cur = {
    name: res, frames: sh ? null : urls, sheet: sh ? { ...sh, urls } : null, count: sh ? sh.count : urls.length, fps: m.fps || 12, loop: isLoop, pingpong: !!m.pingpong, start: now(),
    then: then ?? (isLoop ? null : actor.base), lastSrc: null,
  };
  if (name && res !== name) console.info(`[English Theater] ${info.c.character} に ${name} が無いため ${res} で代用`);
}

function showEmote(actor, text) {
  actor.emote.textContent = text;
  actor.emote.classList.add('on');
  actor.emoteUntil = now() + 1500;
}

// 歩いて移動。autoWalk なら移動中は歩き、着いたら待機に戻す
function startMove(actor, mv, autoWalk) {
  const dur = moveSeconds(actor.x, mv.to, mv.time) * 1000;
  actor.move = { from: actor.x, to: mv.to, start: now(), dur, autoWalk };
  if (Math.abs(mv.to - actor.x) > 1) actor.flip = mv.to < actor.x;
  if (autoWalk) setMotion(actor, 'walk', { loop: true });
}

// 一番近い相手のほうを向く
function faceNearest(actor) {
  let best = null;
  for (const o of actors.values()) if (o !== actor && (!best || Math.abs(o.x - actor.x) < Math.abs(best.x - actor.x))) best = o;
  if (best && Math.abs(best.x - actor.x) > 20) actor.flip = best.x < actor.x;
}

function focusPoint(focus) {
  const a = actors.get(focus);
  if (a) return { fx: Math.max(0, Math.min(1, a.x / STAGE_WIDTH)), fy: 0.42 }; // 寄りは上半身（顔）を入れる
  return { fx: 0.5, fy: 0.55 };
}

function applyCamera(c) {
  const t = now();
  const cur = cameraState(t);
  camera.from = cur;
  camera.start = t;
  camera.dur = (c.time ?? 0.6) * 1000;
  if (c.zoom) camera.zoom = c.zoom;
  if (c.focus) camera.focus = c.focus;
  if (c.shake) { camera.shakeStart = t; camera.shakeUntil = t + c.shake * 1000; }
}

// 今の時刻のカメラ（ズームと注視点）。注視している役が動けば追いかける
function cameraState(t) {
  const target = { zoom: camera.zoom, ...focusPoint(camera.focus) };
  if (!camera.from || camera.dur <= 0) return target;
  const k = ease((t - camera.start) / camera.dur);
  if (k >= 1) { camera.from = null; return target; }
  const f = camera.from;
  return { zoom: f.zoom + (target.zoom - f.zoom) * k, fx: f.fx + (target.fx - f.fx) * k, fy: f.fy + (target.fy - f.fy) * k };
}

function applyCue(c) {
  if (c.cam) { applyCamera(c.cam); return; }
  const actor = actors.get(c.role);
  if (!actor) return;
  if (c.emote) showEmote(actor, c.emote);
  if (c.move) startMove(actor, c.move, !c.motion);
  if (c.face) { actor.flip = c.face === 'left'; actor.faceFixed = true; }
  if (c.motion) {
    setMotion(actor, c.motion, { loop: c.loop, then: c.then, restart: true });
    actor.cueActive = true;
    actor.keep = !!c.keep;
  }
}

// 台詞が終わったら、ループ中の演技を待機に戻す（keep 指定と移動中は除く）
function endLineReset() {
  for (const a of actors.values()) {
    if (a.cueActive && !a.keep && !a.move && a.cur?.loop) setMotion(a, a.base, { restart: true });
    a.cueActive = false;
  }
}
function resetActors() {
  for (const a of actors.values()) {
    a.cueActive = false; a.keep = false;
    a.emote.classList.remove('on');
    setMotion(a, a.base);
  }
}

// 台詞を飛ばして選んだとき：同じシーンの前の台詞の移動・向き・カメラを済ませた状態にする
function settleTo(i) {
  const si = lines[i]?.sceneIndex;
  if (!lines[i] || lines.findIndex(l => l.sceneIndex === si) === i) return; // シーンの最初の台詞なら登場の移動はそのまま
  for (const a of actors.values()) if (a.move) { a.x = a.move.to; a.move = null; }
  for (let j = 0; j < i; j++) {
    const l = lines[j];
    if (l.sceneIndex !== si) continue;
    for (const c of lineCues(l)) {
      const a = actors.get(c.role);
      if (!a) continue;
      if (c.move) { a.flip = c.move.to < a.x; a.x = c.move.to; }
      if (c.face) a.flip = c.face === 'left';
    }
    for (const c of lineCameras(l)) { if (c.zoom) camera.zoom = c.zoom; if (c.focus) camera.focus = c.focus; }
  }
  camera.from = null;
  for (const a of actors.values()) if (!a.faceFixed) faceNearest(a);
}

// 1コマ分の更新（絵・位置・向き・カメラ・記号）
function step(t) {
  for (const a of actors.values()) {
    if (a.move) {
      const k = (t - a.move.start) / a.move.dur;
      a.x = a.move.from + (a.move.to - a.move.from) * ease(k);
      if (k >= 1) {
        const auto = a.move.autoWalk;
        a.x = a.move.to; a.move = null;
        if (auto) setMotion(a, a.base, { restart: true });
        if (!a.faceFixed) faceNearest(a);
      }
    }
    a.el.style.left = (a.x / STAGE_WIDTH) * 100 + '%';
    const mirror = a.flip !== (a.info.ch?.facing === 'left');
    if (mirror !== a.shownFlip) { a.img.style.transform = a.spr.style.transform = mirror ? 'scaleX(-1)' : ''; a.shownFlip = mirror; }
    if (a.emoteUntil && t > a.emoteUntil) { a.emote.classList.remove('on'); a.emoteUntil = 0; }
    const cur = a.cur;
    if (!cur) continue;
    const { index, done } = frameAt(cur.count, cur.fps, (t - cur.start) / 1000, cur);
    if (cur.sheet) drawSheet(a, cur.sheet, index);
    else {
      const src = cur.frames[index];
      if (src && src !== cur.lastSrc) { a.img.src = src; a.img.hidden = false; a.spr.hidden = true; cur.lastSrc = src; }
    }
    if (done && cur.then) {
      if (cur.then === 'hold') cur.then = null;
      else setMotion(a, cur.then, { restart: true });
    }
  }
  const { w, h } = stageSize();
  const cs = cameraState(t);
  const off = cameraOffset(cs.zoom, cs.fx, cs.fy, w, h);
  let sx = 0, sy = 0;
  if (t < camera.shakeUntil) {
    const k = 1 - (t - camera.shakeStart) / (camera.shakeUntil - camera.shakeStart);
    sx = Math.sin(t / 23) * 9 * k; sy = Math.cos(t / 31) * 6 * k;
  }
  $('world').style.transform = `translate(${off.x + sx}px, ${off.y + sy}px) scale(${cs.zoom})`;
}

// まとめ絵の1マスを映す。まだ届いていない絵には切り替えず、前のコマを出したままにする（ちらつき防止）
function drawSheet(a, sheet, index) {
  const c = sheetCell(sheet, index);
  const url = sheet.urls[c.file];
  if (!url) return;
  if (!loadedUrls.has(url)) { loadImage(url); return; }
  if (sheet.urls[c.file + 1]) loadImage(sheet.urls[c.file + 1]); // 次の1枚を先に読んでおく
  const st = a.spr.style;
  if (a.sprUrl !== url) { st.backgroundImage = `url("${url}")`; st.aspectRatio = `${sheet.cell[0]} / ${sheet.cell[1]}`; a.sprUrl = url; }
  const bs = `${c.cols * 100}% ${c.rows * 100}%`, bp = `${c.x}% ${c.y}%`;
  if (a.sprSize !== bs) { st.backgroundSize = bs; a.sprSize = bs; }
  if (a.sprPos !== bp) { st.backgroundPosition = bp; a.sprPos = bp; }
  if (a.spr.hidden) { a.spr.hidden = false; a.img.hidden = true; }
}

function animate() {
  if (!renderMode) step(now());
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);

// ---------- 再生 ----------
function show() {
  const l = lines[idx];
  if (!l) return;
  if (l.sceneIndex !== currentScene) buildStage(l.sceneIndex);
  $('position').textContent = (idx + 1) + ' / ' + lines.length;
  const mode = $('mode').value;
  $('subtitle').replaceChildren();
  for (const t of [mode === 'en' || mode === 'both' ? l.text : '', mode === 'ja' || mode === 'both' ? l.ja || '（訳なし）' : '']) {
    if (!t) continue;
    const d = document.createElement('div');
    d.textContent = t;
    $('subtitle').append(d);
  }
  for (const a of actors.values()) a.el.classList.toggle('active', a.role === l.who);
  preloadAround(idx);
}

function stop() {
  token++;
  timers.forEach(clearTimeout);
  timers = [];
  synth?.cancel();
  lastCancel = performance.now();
  sayStatus('停止中');
}

function select(i) {
  stop();
  const prev = lines[idx]?.sceneIndex;
  idx = Math.max(0, Math.min(lines.length - 1, i));
  clearAnswer();
  if (lines[idx]?.sceneIndex === prev) currentScene = -1; // 同じシーンでも組み直してから前の台詞の移動を済ませる
  show();
  resetActors();
  settleTo(idx);
}

function pickVoice(role) {
  const chosen = voices.find(v => v.voiceURI === $('voice-' + role)?.value);
  if (chosen) return chosen;
  if (!voices.length) voices = synth?.getVoices() || [];
  // 端末内の声（localService）・en-US を優先。ネット経由の声は失敗しやすい
  const score = v => (v.localService ? 2 : 0) + (/^en[-_]us$/i.test(v.lang || '') ? 1 : 0);
  const en = voices.filter(isEnglish).sort((a, b) => score(b) - score(a));
  const local = en.filter(v => v.localService);
  const pool = local.length ? local : en;
  return pool.length ? pool[Object.keys(skit.cast).indexOf(role) % pool.length] : null;
}

function play(all) {
  stop();
  if (!synth || !window.SpeechSynthesisUtterance) { sayStatus('このブラウザは音声合成に対応していません'); return; }
  const run = token;
  let speechBroken = false; // 一度読み上げが失敗したら、この再生の間は無音で進める
  const one = () => {
    if (run !== token) return;
    show();
    const l = lines[idx], c = skit.cast[l.who] || {};
    const u = new SpeechSynthesisUtterance(l.read || l.text);
    u.lang = c.voice?.lang || 'en-US';
    u.rate = Number($('rate').value) * (c.voice?.rate || 1);
    u.pitch = c.voice?.pitch || 1;
    const v = pickVoice(l.who);
    if (v) u.voice = v;
    // 英語の声が一覧に無くても、lang=en-US を指定して端末の読み上げに任せる（多くの端末はこれで英語で読む）

    const cues = [...lineCues(l), ...lineCameras(l).map(c => ({ cam: c, at: c.at }))];
    const startCues = cues.filter(x => cueRatio(x.at) === 0);
    const midCues = cues.filter(x => { const r = cueRatio(x.at); return r !== null && r > 0 && r < 1; });
    const endCues = cues.filter(x => cueRatio(x.at) === 1);
    const fired = new Set();
    const fire = x => { if (run !== token || fired.has(x)) return; fired.add(x); applyCue(x); };
    let started = false, ended = false;
    const onStart = () => {
      if (started || run !== token) return;
      started = true;
      startCues.forEach(fire);
      const est = estimateSpeechSeconds(u.text, u.rate) * 1000;
      for (const x of midCues) later(() => fire(x), cueRatio(x.at) * est);
    };
    u.onboundary = e => {
      const p = (e.charIndex || 0) / Math.max(1, u.text.length);
      for (const x of midCues) if (p >= cueRatio(x.at)) fire(x);
    };
    const finish = () => {
      if (ended || run !== token) return;
      ended = true;
      onStart();
      midCues.forEach(fire);
      endCues.forEach(fire);
      const pause = typeof l.after === 'number' ? l.after * 1000 : endCues.length ? 1000 : 300;
      later(() => {
        if (run !== token) return;
        endLineReset();
        if ($('loop').checked && !all) one();
        else if (all && idx < lines.length - 1) { idx++; clearAnswer(); one(); }
        else sayStatus('再生完了');
      }, pause);
    };
    // 読み上げが失敗・無反応でも、字幕と動きだけで台本を進める
    const est = estimateSpeechSeconds(u.text, u.rate) * 1000;
    let silent = false;
    const goSilent = (why, wait = est) => {
      if (silent || ended || run !== token) return;
      silent = true;
      speechBroken = true;
      log('無音で進行: ' + why);
      sayStatus(`読み上げできません（${why}）。字幕と動きだけで進めます`);
      onStart();
      later(finish, wait);
    };
    let retried = false;
    u.onstart = () => { log('読み上げ開始'); onStart(); };
    u.onend = () => { log('読み上げ終了'); finish(); };
    u.onerror = e => {
      log('読み上げエラー: ' + e.error);
      if (run !== token || e.error === 'interrupted' || e.error === 'canceled') return;
      // 選んだ声で失敗したら、声を指定せず（端末の既定の英語で）1回だけやり直す
      if (u.voice && !retried && !started) {
        retried = true;
        log('声を指定せずにやり直し');
        const u2 = new SpeechSynthesisUtterance(u.text);
        u2.lang = u.lang; u2.rate = u.rate; u2.pitch = u.pitch;
        u2.onstart = u.onstart; u2.onend = u.onend; u2.onboundary = u.onboundary;
        u2.onerror = ev => { log('読み上げエラー(再): ' + ev.error); if (run === token && ev.error !== 'interrupted' && ev.error !== 'canceled') goSilent(ev.error); };
        currentUtterance = u2;
        synth.speak(u2);
        return;
      }
      goSilent(e.error);
    };
    if (speechBroken) { goSilent('この端末で読み上げが失敗したため'); return; }
    sayStatus(v ? `再生中（声: ${v.name}）` : '再生中（英語の声が一覧に無いため、端末の既定の読み上げで再生）');
    // Android の Chrome は cancel() の直後の speak() を落とすことがあるので、少し間を空ける
    const speak = () => {
      if (run !== token) return;
      currentUtterance = u;
      log(`speak: "${u.text}" lang=${u.lang} voice=${u.voice ? u.voice.name + '/' + u.voice.lang : 'なし'} rate=${u.rate}`);
      synth.resume?.();
      synth.speak(u);
      // 見張りは実際に speak してから数える。onstart が来ない端末では、話していれば開始扱い
      later(() => { if (!started && synth.speaking) onStart(); }, 700);
      later(() => { if (!started) { if (synth.speaking) onStart(); else goSilent('開始しない'); } }, 3000);
      later(() => { if (!ended) { log('終了の合図が来ないため打ち切り'); synth.cancel(); lastCancel = performance.now(); goSilent('終了しない', 0); } }, Math.max(12000, est * 3));
    };
    // 前の台詞の声がまだ残っていたら（終了の合図が早く来る端末がある）、終わるまで待つ。
    // 待たずに speak すると声が順番待ちになり、台詞ごとにズレが積み重なる
    const t0 = performance.now();
    const whenIdle = () => {
      if (run !== token) return;
      const busy = synth.speaking || synth.pending;
      if (busy && performance.now() - t0 < 4000) { later(whenIdle, 100); return; }
      if (busy) { log('前の声が終わらないため止めて次へ'); synth.cancel(); lastCancel = performance.now(); }
      else if (performance.now() - t0 > 150) log(`前の声の終わりを ${Math.round(performance.now() - t0)}ms 待った`);
      const wait = 250 - (performance.now() - lastCancel);
      if (wait > 0) later(speak, wait); else speak();
    };
    whenIdle();
  };
  one();
}

// ---------- 聞き取り ----------
const norm = s => s.toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9' ]/g, ' ').replace(/\s+/g, ' ').trim();
function clearAnswer() { $('answer').value = ''; $('result').textContent = ''; $('notes').replaceChildren(); }
function showNotes() {
  const root = $('notes');
  root.replaceChildren();
  for (const n of lines[idx].notes || []) {
    const li = document.createElement('li');
    const b = document.createElement('b');
    b.textContent = n.phrase;
    li.append(b, ' — ' + n.ja + (n.note ? '。' + n.note : ''));
    root.append(li);
  }
}

// ---------- 台本 ----------
function loadVoices() {
  voices = synth?.getVoices() || [];
  log(`声の一覧: ${voices.length} 件（英語 ${voices.filter(isEnglish).length}）` + voices.filter(isEnglish).slice(0, 6).map(v => ` ${v.name}/${v.lang}${v.localService ? '' : '(ネット)'}`).join(''));
  const root = $('voices');
  const old = Object.fromEntries([...root.querySelectorAll('select')].map(x => [x.id, x.value]));
  root.replaceChildren();
  if (!skit) return;
  for (const [id, c] of Object.entries(skit.cast)) {
    const label = document.createElement('label');
    label.textContent = (c.name || id) + ' ';
    const s = document.createElement('select');
    s.id = 'voice-' + id;
    s.add(new Option('自動選択', ''));
    for (const v of voices.filter(isEnglish)) s.add(new Option(v.name + ' (' + v.lang + ')', v.voiceURI));
    s.value = old[s.id] || '';
    label.append(s);
    root.append(label);
  }
}

function apply(s) {
  const { errors, warnings } = validateSkit(s);
  if (errors.length) throw new Error(errors.join('\n'));
  $('warnings').textContent = warnings.length ? '注意:\n' + warnings.join('\n') : '';
  stop();
  skit = s;
  cast = {};
  lines = flattenLines(s);
  idx = 0;
  currentScene = -1;
  $('title').textContent = s.title || 'Untitled';
  const src = $('source');
  src.replaceChildren();
  src.hidden = !s.source?.link;
  if (s.source?.link) {
    const a = document.createElement('a');
    a.href = s.source.link; a.target = '_blank'; a.rel = 'noopener';
    a.textContent = s.source.title + (s.source.site ? `（${s.source.site}）` : '');
    src.append('今日のネタ元: ', a);
  }
  $('editor').value = JSON.stringify(s, null, 2);
  clearAnswer();
  loadVoices();
  show();
  loadCast();
}

async function openEpisode(entry) {
  try {
    apply(await fetchJson(entry.path, { fresh: true }));
    $('episode').value = entry.id;
    const q = new URLSearchParams(location.search);
    q.set('skit', entry.id);
    history.replaceState(null, '', '?' + q);
  } catch (e) { sayStatus('台本を読めません: ' + e.message); }
}

async function loadEpisodes() {
  try {
    episodes = sortCatalog(await fetchJson('skits/catalog.json', { fresh: true }));
  } catch (e) {
    $('title').textContent = '寸劇一覧を読めません';
    sayStatus(e.message + '（HTTP サーバーで開いてください）');
    return;
  }
  const sel = $('episode');
  sel.replaceChildren();
  for (const e of episodes) sel.add(new Option(`${e.date || ''} ${e.title || e.id}`.trim(), e.id));
  const want = params.get('skit');
  const entry = episodes.find(e => e.id === want) || episodes[0];
  if (entry) await openEpisode(entry);
  else $('title').textContent = '寸劇がまだありません';
}

// ---------- 操作 ----------
for (const [id, def] of [['mode', 'none'], ['rate', '1'], ['quality', 'auto']]) {
  $(id).value = store.get(id, def);
  if (!$(id).value) $(id).value = def;
}
$('base').value = assetBase;
$('play').onclick = () => { select(0); play(true); };
$('stop').onclick = () => { stop(); endLineReset(); };
$('repeat').onclick = () => play(false);
$('prev').onclick = () => select(idx - 1);
$('next').onclick = () => select(idx + 1);
$('mode').onchange = () => { store.set('mode', $('mode').value); show(); };
$('rate').onchange = () => store.set('rate', $('rate').value);
$('quality').onchange = () => { store.set('quality', $('quality').value); rebuildStage(); };
$('episode').onchange = () => { const e = episodes.find(x => x.id === $('episode').value); if (e) openEpisode(e); };
$('reload').onclick = () => { assetBase = $('base').value.trim() || defaultAssetBase; store.set('assetSource', assetBase === defaultAssetBase ? '' : assetBase); catalogCache.clear(); charCache.clear(); loadCast(); };
$('check').onclick = () => { $('result').textContent = norm($('answer').value) === norm(lines[idx].text) ? '正解！' : 'もう一度聞いてみましょう。'; };
$('reveal').onclick = () => { $('result').textContent = lines[idx].text + '\n' + (lines[idx].ja || ''); showNotes(); };
$('apply').onclick = () => { try { apply(JSON.parse($('editor').value)); } catch (e) { sayStatus('台本エラー: ' + e.message); } };
$('file').onchange = async e => { try { if (e.target.files[0]) apply(JSON.parse(await e.target.files[0].text())); } catch (err) { sayStatus('台本エラー: ' + err.message); } };
$('save').onclick = () => {
  try {
    const s = JSON.parse($('editor').value);
    const { errors } = validateSkit(s);
    if (errors.length) throw new Error(errors.join('\n'));
    const u = URL.createObjectURL(new Blob([JSON.stringify(s, null, 2) + '\n'], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = u; a.download = (s.id || 'skit') + '.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(u), 1000);
  } catch (e) { sayStatus('台本エラー: ' + e.message); }
};
addEventListener('resize', () => { if (Math.abs(innerWidth - lastWidth) > 40) { lastWidth = innerWidth; rebuildStage(); } });
lastWidth = innerWidth;
if (synth) synth.addEventListener?.('voiceschanged', loadVoices);
// ---------- 動画の書き出し（?render=1） ----------
// scripts/render-video.py が window.theater.prepare(各台詞の秒数) → frame(t) を順に呼び、画面を1コマずつ撮る
let renderPlan = null;
function setupRenderMode() {
  document.body.classList.add('render');
  $('mode').value = 'both';
  const video = document.createElement('div');
  video.id = 'video';
  const head = document.createElement('header');
  head.innerHTML = '<div class="brand">English Theater</div><div class="vtitle"></div>';
  const foot = document.createElement('footer');
  foot.textContent = params.get('credit') || 'Characters: PixelPlay Studio';
  const card = document.createElement('div');
  card.id = 'card';
  card.innerHTML = '<div class="c1">English Theater</div><div class="c2">毎朝、ニュースから新しい英語寸劇</div><div class="c3">字幕・速度調整・聞き取り練習つき</div><div class="c4">kitune2go.github.io/english-theater</div>';
  video.append(head, $('stage'), $('subtitle'), foot, card);
  document.body.prepend(video);
  document.querySelector('main').hidden = true;
}
if (renderMode) setupRenderMode();

window.theater = {
  // 台本と素材の読み込み、使う絵の先読みが終わるまで待つ
  async ready(timeoutMs = 30000) {
    const t0 = performance.now();
    while (!(skit && lines.length && Object.values(cast).every(c => c.ch || c.error || c.c.type !== 'character') && Object.keys(cast).length)) {
      if (performance.now() - t0 > timeoutMs) throw new Error('台本・素材の読み込みが終わりません');
      await new Promise(r => setTimeout(r, 100));
    }
    const urls = new Set();
    lines.forEach(l => {
      const scene = skit.scenes[l.sceneIndex];
      for (const role of Object.keys(scene.actors || skit.cast)) motionUrlsAll(role, sceneBaseMotion(scene, role)).forEach(u => urls.add(u));
      for (const c of lineCues(l)) { if (c.motion) motionUrlsAll(c.role, c.motion).forEach(u => urls.add(u)); if (c.move) motionUrlsAll(c.role, 'walk').forEach(u => urls.add(u)); }
    });
    await Promise.all([...urls].map(loadImage));
    document.querySelector('#video .vtitle').textContent = skit.title || '';
    return { lines: lines.length, images: urls.size };
  },
  prepare(durations) {
    const plan = renderTimeline(lines, durations);
    const ev = [];
    plan.items.forEach((it, i) => {
      ev.push({ t: it.start, p: 0, k: 'line', i });
      const l = lines[i];
      for (const c of [...lineCues(l), ...lineCameras(l).map(c => ({ cam: c, at: c.at }))]) ev.push({ t: it.start + cueRatio(c.at) * it.dur, p: 1, k: 'cue', c });
      ev.push({ t: it.start + it.dur + it.pause - 0.001, p: 2, k: 'reset' });
    });
    ev.push({ t: plan.storyEnd, p: 3, k: 'card' });
    ev.sort((a, b) => a.t - b.t || a.p - b.p);
    renderPlan = { plan, ev, next: 0 };
    virtualNow = 0;
    idx = 0; currentScene = -1;
    show();
    $('subtitle').replaceChildren();
    for (const a of actors.values()) a.el.classList.remove('active');
    return { total: plan.total, storyEnd: plan.storyEnd, items: plan.items };
  },
  async frame(t) {
    const r = renderPlan;
    virtualNow = t * 1000;
    while (r.next < r.ev.length && r.ev[r.next].t <= t) {
      const e = r.ev[r.next++];
      virtualNow = e.t * 1000;
      if (e.k === 'line') { idx = e.i; show(); }
      else if (e.k === 'cue') applyCue(e.c);
      else if (e.k === 'reset') { endLineReset(); $('subtitle').replaceChildren(); for (const a of actors.values()) a.el.classList.remove('active'); }
      else if (e.k === 'card') $('card').classList.add('on');
    }
    virtualNow = t * 1000;
    step(virtualNow);
    await Promise.all([...document.querySelectorAll('#video img:not([hidden])')].map(im => (im.complete ? null : im.decode().catch(() => {}))));
  },
};
function motionUrlsAll(role, name) { return motionUrls(role, name, true); }

// 素材目録は台本と関係なく要るので、寸劇一覧と同時に取りに行く（待ち時間を1往復減らす）
try { const b = new URL(assetBase); if (!b.pathname.endsWith('/')) b.pathname += '/'; if (/^https?:$/.test(b.protocol)) getCatalog(b.href).catch(() => {}); } catch { /* 不正な URL は loadCast で知らせる */ }
loadEpisodes();
