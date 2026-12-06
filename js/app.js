import {
  CHARACTER_FORMAT, DEFAULT_ASSET_BASE, chooseSize, cueRatio, estimateSpeechSeconds, flattenLines,
  frameAt, lineCues, pickFrames, resolveMotion, sceneBaseMotion, sortCatalog, stagePlacement, validateSkit,
} from './theater.js?v=20261206g';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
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
const preloaded = new Set();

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

function preload(urls) {
  for (const u of urls) {
    if (preloaded.has(u)) continue;
    preloaded.add(u);
    const im = new Image();
    im.decoding = 'async';
    im.src = u;
  }
}
function motionUrls(role, name) {
  const info = cast[role];
  const motions = info?.ch?.motions;
  if (!motions) return [];
  const res = resolveMotion(motions, name, [actors.get(role)?.base]);
  return res ? pickFrames(motions[res], size).map(f => new URL(f, info.url).href) : [];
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
function rebuildStage() { currentScene = -1; if (lines.length) show(); }

function buildStage(si) {
  const scene = skit.scenes[si];
  const stage = $('stage');
  stage.replaceChildren();
  actors.clear();
  const roles = Object.keys(scene.actors || {}).filter(r => r in skit.cast);
  const onStage = roles.length ? roles : Object.keys(skit.cast);
  const place = stagePlacement(scene, onStage, skit.size?.[0] || 1080);
  const h = stage.clientHeight || 260;
  let maxW = 0;
  for (const role of onStage) {
    const info = cast[role] || { c: skit.cast[role] };
    const scale = (info.c.scale || 1) * (info.ch?.scale || 1);
    const w = Math.round(h * 0.92 * scale);
    maxW = Math.max(maxW, w);
    const el = document.createElement('div');
    el.className = 'actor';
    el.style.left = place[role].left + '%';
    el.style.width = w + 'px';
    const img = document.createElement('img');
    img.alt = info.c.name || role;
    img.hidden = true;
    const footY = info.ch?.motions?.idle?.footY ?? 0.95;
    img.style.marginBottom = -Math.round((1 - footY) * w) + 'px';
    const mirror = place[role].flip !== (info.ch?.facing === 'left');
    if (mirror) img.style.transform = 'scaleX(-1)';
    img.onerror = () => { img.hidden = true; };
    const emote = document.createElement('div');
    emote.className = 'emote';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = info.c.name || role;
    if (info.c.type === 'ball') { const b = document.createElement('div'); b.className = 'ball'; el.append(b); }
    el.append(img, emote, name);
    stage.append(el);
    const actor = { role, el, img, emote, info, base: sceneBaseMotion(scene, role), cur: null, cueActive: false, keep: false, emoteTimer: 0 };
    actors.set(role, actor);
    if (!info.ch?.motions && info.ch?.still) { img.src = new URL(info.ch.still, info.url).href; img.hidden = false; }
  }
  size = chooseSize({ pref: $('quality').value, viewportWidth: innerWidth, renderPx: maxW, dpr: devicePixelRatio || 1, saveData: !!navigator.connection?.saveData });
  for (const a of actors.values()) setMotion(a, a.base, { restart: true });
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
  const frames = pickFrames(m, size).map(f => new URL(f, info.url).href);
  if (!frames.length) return;
  preload(frames);
  actor.cur = {
    name: res, frames, fps: m.fps || 12, loop: isLoop, pingpong: !!m.pingpong, start: performance.now(),
    then: then ?? (isLoop ? null : actor.base), lastSrc: null,
  };
  if (name && res !== name) console.info(`[English Theater] ${info.c.character} に ${name} が無いため ${res} で代用`);
}

function showEmote(actor, text) {
  actor.emote.textContent = text;
  actor.emote.classList.add('on');
  clearTimeout(actor.emoteTimer);
  actor.emoteTimer = setTimeout(() => actor.emote.classList.remove('on'), 1500);
}

function applyCue(c) {
  const actor = actors.get(c.role);
  if (!actor) return;
  if (c.emote) showEmote(actor, c.emote);
  if (c.motion) {
    setMotion(actor, c.motion, { loop: c.loop, then: c.then, restart: true });
    actor.cueActive = true;
    actor.keep = !!c.keep;
  }
}

// 台詞が終わったら、ループ中の演技を待機に戻す（keep 指定は次の指定まで続ける）
function endLineReset() {
  for (const a of actors.values()) {
    if (a.cueActive && !a.keep && a.cur?.loop) setMotion(a, a.base, { restart: true });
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

function animate(t) {
  for (const a of actors.values()) {
    const cur = a.cur;
    if (!cur) continue;
    const { index, done } = frameAt(cur.frames.length, cur.fps, (t - cur.start) / 1000, cur);
    const src = cur.frames[index];
    if (src && src !== cur.lastSrc) { a.img.src = src; a.img.hidden = false; cur.lastSrc = src; }
    if (done && cur.then) {
      if (cur.then === 'hold') cur.then = null;
      else setMotion(a, cur.then, { restart: true });
    }
  }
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
  idx = Math.max(0, Math.min(lines.length - 1, i));
  clearAnswer();
  show();
  resetActors();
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

    const cues = lineCues(l);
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
loadEpisodes();
