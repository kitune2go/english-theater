// English Theater の中核ロジック（DOM なし）。ブラウザと Node（検証スクリプト・テスト）の両方から読む。
export const SKIT_FORMAT = 'PixelPlaySkit-v1';
export const CHARACTER_FORMAT = 'PixelPlayCharacter-v1';
// 素材は同じサイトの assets/ に置く（scripts/import-assets.mjs で PixelPlay Studio から取り込む）
export const DEFAULT_ASSET_BASE = './';
export const SIZES = ['192', '384', '480'];
const AT_WORDS = { start: 0, mid: 0.5, end: 1 };

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// 演技の指定（cue）を1つの形にそろえる。文字列だけなら「その名前のモーションを台詞開始時に」。
export function normalizeCue(raw) {
  if (typeof raw === 'string') return { motion: raw, at: 'start' };
  if (!isObj(raw)) return null;
  const cue = { at: raw.at ?? 'start' };
  if (typeof raw.motion === 'string' && raw.motion) cue.motion = raw.motion;
  if (typeof raw.emote === 'string' && raw.emote) cue.emote = raw.emote;
  if (typeof raw.loop === 'boolean') cue.loop = raw.loop;
  if (typeof raw.then === 'string' && raw.then) cue.then = raw.then;
  if (raw.keep === true) cue.keep = true;
  const mv = normalizeMove(raw.move);
  if (mv) cue.move = mv;
  if (raw.face === 'left' || raw.face === 'right') cue.face = raw.face;
  return cue;
}

// ---------- 舞台演出：移動・背景・カメラ ----------
export const STAGE_WIDTH = 1080;
// 組み込みの背景。PixelPlay の "preview" は day、"night" はそのまま
export const BACKGROUNDS = ['day', 'sunset', 'night', 'room', 'street', 'plain'];
export const backgroundName = b => (b === 'preview' ? 'day' : BACKGROUNDS.includes(b) ? b : 'night');

// 移動の指定：数（行き先の x）か { to, time }
export function normalizeMove(raw) {
  if (typeof raw === 'number') return { to: raw };
  if (isObj(raw) && typeof raw.to === 'number') {
    const m = { to: raw.to };
    if (typeof raw.time === 'number' && raw.time > 0) m.time = raw.time;
    return m;
  }
  return null;
}
// 移動にかける秒数。省略時は 1 秒で 320px 歩く速さ
export const moveSeconds = (from, to, time) => (typeof time === 'number' && time > 0 ? time : Math.max(0.4, Math.min(4, Math.abs(to - from) / 320)));
export const ease = k => (k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k));

// カメラの指定：{ at, zoom, focus, time, shake }
export function normalizeCamera(raw) {
  if (!isObj(raw)) return null;
  const c = { at: raw.at ?? 'start' };
  if (typeof raw.zoom === 'number') c.zoom = Math.max(1, Math.min(2.5, raw.zoom));
  if (typeof raw.focus === 'string') c.focus = raw.focus;
  if (typeof raw.time === 'number' && raw.time >= 0) c.time = raw.time;
  if (typeof raw.shake === 'number' && raw.shake > 0) c.shake = Math.min(3, raw.shake);
  return c;
}
export function lineCameras(line) {
  const v = line?.camera;
  return (Array.isArray(v) ? v : v ? [v] : []).map(normalizeCamera).filter(Boolean);
}
// 注視点（舞台の左上を 0,0 とする 0〜1 の割合）とズームから、舞台をはみ出さない平行移動量（px）
export function cameraOffset(zoom, fx, fy, w, h) {
  const z = Math.max(1, zoom || 1);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  return { x: clamp(w / 2 - fx * w * z, w - w * z, 0), y: clamp(h / 2 - fy * h * z, h - h * z, 0) };
}

// 動画用の時間割：各台詞の開始・長さ・後の間
export function renderTimeline(lines, durations, { intro = 1.2, hold = 2.2, card = 2.6 } = {}) {
  let t = intro;
  const items = lines.map((l, i) => {
    const dur = durations[i] || estimateSpeechSeconds(l.read || l.text);
    const hasEnd = lineCues(l).some(c => cueRatio(c.at) === 1) || lineCameras(l).some(c => cueRatio(c.at) === 1);
    const pause = typeof l.after === 'number' ? l.after : hasEnd ? 0.9 : 0.45;
    const item = { start: t, dur, pause };
    t += dur + pause;
    return item;
  });
  return { intro, items, storyEnd: t + hold, total: t + hold + card };
}

// "start" / "mid" / "end" / 0〜1 の数 → 0〜1 の割合。不正なら null。
export function cueRatio(at) {
  if (typeof at === 'number' && at >= 0 && at <= 1) return at;
  if (typeof at === 'string' && at in AT_WORDS) return AT_WORDS[at];
  return null;
}

// 台詞についた演技を [{role, motion, at, ...}] で返す。
// line.act = { 役: cue | cue[] }。旧来の line.motion / line.emote は話し手の cue として扱う。
export function lineCues(line) {
  const out = [];
  if (typeof line?.motion === 'string' || typeof line?.emote === 'string') {
    const c = normalizeCue({ motion: line.motion, emote: line.emote });
    if (c && (c.motion || c.emote)) out.push({ role: line.who, ...c });
  }
  if (isObj(line?.act)) {
    for (const [role, v] of Object.entries(line.act)) {
      for (const raw of Array.isArray(v) ? v : [v]) {
        const c = normalizeCue(raw);
        if (c) out.push({ role, ...c });
      }
    }
  }
  return out;
}

// シーンの役の待機モーション名。PixelPlay の [{at, motion}] 形式なら最初のもの。
export function sceneBaseMotion(scene, role) {
  const a = scene?.actors?.[role];
  if (!a) return 'idle';
  if (typeof a.motion === 'string' && a.motion) return a.motion;
  if (Array.isArray(a.motion) && a.motion.length) {
    const first = [...a.motion].sort((x, y) => (x.at || 0) - (y.at || 0))[0];
    if (typeof first?.motion === 'string') return first.motion;
  }
  return 'idle';
}

// 台本を台詞の並びにする。台詞ごとに属するシーン番号を持たせる。
export function flattenLines(skit) {
  const out = [];
  (skit?.scenes || []).forEach((scene, sceneIndex) => {
    (scene.lines || []).forEach((line, lineIndex) => out.push({ ...line, sceneIndex, lineIndex }));
  });
  return out;
}

// 台本の検査。daily=true は日次教材としての必須項目（date・ja）も見る。
// assets を渡すと（docs/assets-index.json の形）キャラID・モーション名も照合する。
export function validateSkit(s, { daily = false, assets = null } = {}) {
  const errors = [], warnings = [];
  if (!isObj(s)) return { errors: ['台本が JSON オブジェクトではありません'], warnings };
  if (s.format !== SKIT_FORMAT) errors.push(`format は "${SKIT_FORMAT}" にしてください`);
  if (typeof s.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(s.id)) errors.push('id は英小文字・数字・ハイフンで書いてください');
  if (daily) {
    if (typeof s.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s.date)) errors.push('date（YYYY-MM-DD）がありません');
    if (typeof s.title !== 'string' || !s.title.trim()) errors.push('title がありません');
  }
  if (s.source !== undefined && (!isObj(s.source) || typeof s.source.title !== 'string' || !/^https?:\/\//.test(s.source.link || ''))) errors.push('source は { title, link（http〜）, site } にしてください');
  if (!isObj(s.cast) || !Object.keys(s.cast).length) errors.push('cast（配役）がありません');
  if (!Array.isArray(s.scenes) || !s.scenes.length) errors.push('scenes がありません');
  if (errors.length) return { errors, warnings };

  const charIndex = assets ? new Map((assets.characters || []).map(c => [c.id, c])) : null;
  for (const [role, c] of Object.entries(s.cast)) {
    if (!/^[a-z0-9-]+$/.test(role)) errors.push(`役の名前「${role}」は英小文字・数字・ハイフンにしてください`);
    if (!isObj(c)) { errors.push(`cast.${role} が不正です`); continue; }
    if (c.type === 'character') {
      if (typeof c.character !== 'string') errors.push(`cast.${role}.character（素材ID）がありません`);
      else if (charIndex && !charIndex.has(c.character)) errors.push(`cast.${role}: 素材目録に ${c.character} がありません`);
    } else if (c.type !== 'ball') warnings.push(`cast.${role}.type「${c.type}」は名前表示だけになります`);
    if (c.voice?.lang && !/^en(-|$)/i.test(c.voice.lang)) warnings.push(`cast.${role}.voice.lang が英語ではありません`);
  }
  const motionsOf = role => {
    const id = s.cast[role]?.character;
    const c = charIndex?.get(id);
    return c ? new Set(c.motions.map(m => m.name)) : null;
  };
  const checkMotion = (where, role, name) => {
    const set = motionsOf(role);
    if (set && name && name !== 'hold' && !set.has(name)) warnings.push(`${where}: ${s.cast[role].character} に「${name}」はありません（待機に置き換えて再生）`);
  };

  let count = 0;
  s.scenes.forEach((scene, si) => {
    if (!isObj(scene)) { errors.push(`scenes[${si}] が不正です`); return; }
    if (scene.background !== undefined && scene.background !== 'preview' && !BACKGROUNDS.includes(scene.background)) warnings.push(`scenes[${si}].background「${scene.background}」は無いので night にします（使えるもの: ${BACKGROUNDS.join(' / ')}）`);
    if (scene.camera !== undefined && !normalizeCamera(scene.camera)) errors.push(`scenes[${si}].camera は { zoom, focus } にしてください`);
    for (const [role, a] of Object.entries(scene.actors || {})) {
      if (!(role in s.cast)) errors.push(`scenes[${si}].actors.${role} は配役にいません`);
      else if (isObj(a)) checkMotion(`scenes[${si}].actors.${role}`, role, sceneBaseMotion(scene, role));
    }
    (scene.lines || []).forEach((l, li) => {
      const at = `scenes[${si}].lines[${li}]`;
      count++;
      if (!isObj(l)) { errors.push(`${at} が不正です`); return; }
      if (!(l.who in s.cast)) errors.push(`${at}.who「${l.who}」は配役にいません`);
      if (typeof l.text !== 'string' || !l.text.trim()) errors.push(`${at}.text（英文）がありません`);
      if (typeof l.ja !== 'string' || !l.ja.trim()) (daily ? errors : warnings).push(`${at}.ja（日本語字幕）がありません`);
      if (l.act !== undefined && !isObj(l.act)) errors.push(`${at}.act は { 役: 演技 } の形にしてください`);
      for (const c of lineCues(l)) {
        if (!(c.role in s.cast)) { errors.push(`${at}.act.${c.role} は配役にいません`); continue; }
        if (cueRatio(c.at) === null) errors.push(`${at}.act.${c.role}.at は start / mid / end / 0〜1 にしてください`);
        if (!c.motion && !c.emote && !c.move && !c.face) errors.push(`${at}.act.${c.role} に motion・emote・move・face のどれもありません`);
        if (c.move && (c.move.to < -400 || c.move.to > STAGE_WIDTH + 400)) errors.push(`${at}.act.${c.role}.move.to は -400〜1480 にしてください（画面の外は登場・退場用）`);
        if (c.move && !(scene.actors && c.role in scene.actors)) warnings.push(`${at}.act.${c.role}: そのシーンに出ていない役は動けません`);
        checkMotion(`${at}.act.${c.role}`, c.role, c.motion);
        checkMotion(`${at}.act.${c.role}.then`, c.role, c.then);
      }
      if (l.camera !== undefined) {
        const cams = Array.isArray(l.camera) ? l.camera : [l.camera];
        cams.forEach((raw, ci) => {
          const c = normalizeCamera(raw);
          const w = `${at}.camera${Array.isArray(l.camera) ? `[${ci}]` : ''}`;
          if (!c) { errors.push(`${w} は { at, zoom, focus, time, shake } にしてください`); return; }
          if (cueRatio(c.at) === null) errors.push(`${w}.at は start / mid / end / 0〜1 にしてください`);
          if (c.focus && c.focus !== 'center' && !(c.focus in s.cast)) errors.push(`${w}.focus「${c.focus}」は役の名前か "center" にしてください`);
          if (raw.zoom !== undefined && (typeof raw.zoom !== 'number' || raw.zoom < 1 || raw.zoom > 2.5)) warnings.push(`${w}.zoom は 1〜2.5（範囲に丸めます）`);
        });
      }
      if (l.notes !== undefined) {
        if (!Array.isArray(l.notes)) errors.push(`${at}.notes は配列にしてください`);
        else l.notes.forEach((n, ni) => {
          if (!isObj(n) || typeof n.phrase !== 'string' || typeof n.ja !== 'string') errors.push(`${at}.notes[${ni}] は {phrase, ja, note} にしてください`);
        });
      }
    });
  });
  if (!count) errors.push('台詞が1つもありません');
  return { errors, warnings };
}

// 使えるモーション名を決める。無ければ fallbacks → idle → 最初のモーションの順。
export function resolveMotion(motions, wanted, fallbacks = []) {
  if (!isObj(motions)) return null;
  for (const name of [wanted, ...fallbacks, 'idle']) if (name && isObj(motions[name])) return name;
  return Object.keys(motions)[0] || null;
}

// 画質（'192' / '384' / '480'）に合うコマの並び。軽い版が無ければ近いものへ。
export function pickFrames(motion, size) {
  if (!isObj(motion)) return [];
  const v = motion.variants || {};
  const order = size === '192' ? ['192', '384', '480'] : size === '384' ? ['384', '480', '192'] : ['480', '384', '192'];
  for (const s of order) {
    const list = s === '480' ? motion.frames : v[s];
    if (Array.isArray(list) && list.length) return list;
  }
  return [];
}

// 画質に合うまとめ絵（scripts/build-sheets.py が作る）。無ければ null（1コマずつ読む）。
export function pickSheet(motion, size) {
  const sh = isObj(motion) ? motion.sheets : null;
  if (!isObj(sh)) return null;
  const order = size === '192' ? ['192', '384'] : ['384', '192'];
  for (const s of order) {
    const v = sh[s];
    if (isObj(v) && Array.isArray(v.files) && v.files.length && v.count > 0 && v.cols > 0 && v.per > 0) return v;
  }
  return null;
}

// まとめ絵の何枚目・どのマスにそのコマがあるか。pos は CSS の background-position（%）。
export function sheetCell(sheet, index) {
  const file = Math.floor(index / sheet.per);
  const k = index % sheet.per;
  const inSheet = Math.min(sheet.per, sheet.count - file * sheet.per);
  const rows = Math.ceil(inSheet / sheet.cols);
  const col = k % sheet.cols, row = Math.floor(k / sheet.cols);
  return {
    file, cols: sheet.cols, rows,
    x: sheet.cols > 1 ? (col / (sheet.cols - 1)) * 100 : 0,
    y: rows > 1 ? (row / (rows - 1)) * 100 : 0,
  };
}

// 画質の自動選択。スマホ・省データは 192、それ以外は描く大きさ×画素密度で決める。
export function chooseSize({ pref = 'auto', viewportWidth = 1024, renderPx = 300, dpr = 1, saveData = false } = {}) {
  if (SIZES.includes(pref)) return pref;
  if (saveData || viewportWidth < 700) return '192';
  const need = renderPx * dpr;
  return need <= 220 ? '192' : need <= 420 ? '384' : '480';
}

// 経過秒からコマ番号。単発は最後のコマで止まり done=true。
export function frameAt(count, fps, elapsed, { loop = true, pingpong = false } = {}) {
  if (count <= 1) return { index: 0, done: !loop };
  const step = Math.max(0, Math.floor(elapsed * (fps || 12)));
  if (!loop) return { index: Math.min(step, count - 1), done: step >= count };
  if (pingpong) {
    const period = count * 2 - 2, p = step % period;
    return { index: p < count ? p : period - p, done: false };
  }
  return { index: step % count, done: false };
}

// 台詞の読み上げ秒数の目安（途中の演技の時刻合わせ用）。
export function estimateSpeechSeconds(text, rate = 1) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean).length;
  return Math.max(0.8, (words * 0.36 + 0.3) / (rate || 1));
}

// 寸劇一覧を新しい順に。同じ日付は目録で後に追加したものが先。date が無いものは最後。
export function sortCatalog(catalog) {
  const list = Array.isArray(catalog?.skits) ? catalog.skits.filter(e => isObj(e) && e.id && e.path) : [];
  return list.map((e, i) => [e, i])
    .sort(([a, i], [b, j]) => String(b.date || '').localeCompare(String(a.date || '')) || j - i)
    .map(([e]) => e);
}

// 立ち位置（0〜100%）と向き。x が無ければ等間隔。flip が無ければ舞台の中央を向く。
export function stagePlacement(scene, roles, width = 1080) {
  const out = {};
  roles.forEach((role, i) => {
    const a = scene?.actors?.[role] || {};
    let x = Array.isArray(a.x) ? a.x[0] : a.x;
    const pct = typeof x === 'number' ? Math.max(5, Math.min(95, (x / width) * 100)) : ((i + 1) / (roles.length + 1)) * 100;
    out[role] = { left: pct, x: typeof x === 'number' ? x : (pct / 100) * width, flip: typeof a.flip === 'boolean' ? a.flip : pct > 50 };
  });
  return out;
}
