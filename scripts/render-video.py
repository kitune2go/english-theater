#!/usr/bin/env python3
"""寸劇を MP4（720x1280・30fps・英語音声＋日本語字幕）に書き出す。

アプリの画面そのもの（index.html?render=1）をヘッドレス Chrome で1コマずつ撮るので、
アプリに足した演出（移動・背景・カメラ・演技）がそのまま動画にも出る。声は Kokoro（無料・Apache 2.0）。

  python3 scripts/render-video.py                      # 最新回
  python3 scripts/render-video.py 2026-12-06-todays-struggles -o out.mp4

必要なもの：pip install kokoro-onnx soundfile numpy playwright ／ playwright install chromium ／ ffmpeg
Kokoro のモデルは初回に GitHub から ~/.cache/kokoro に取得する（約120MB）。
"""
import argparse, asyncio, functools, http.server, json, os, shutil, subprocess, sys, tempfile, threading, urllib.request, wave
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
W, H, FPS, SR = 720, 1280, 30, 24000
MODEL_URL = 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/'
MODEL, VOICES = 'kokoro-v1.0.int8.onnx', 'voices-v1.0.bin'
# 声の既定：配役の順に。cast.<役>.voice.kokoro で指定できる
DEFAULT_VOICES = ['af_heart', 'am_puck', 'af_bella', 'am_michael', 'bf_emma', 'bm_george']


def latest_id():
    cat = json.loads((ROOT / 'skits/catalog.json').read_text())
    items = list(enumerate(cat['skits']))
    items.sort(key=lambda p: (p[1].get('date', ''), p[0]), reverse=True)
    return items[0][1]['id']


def kokoro():
    d = Path(os.environ.get('KOKORO_DIR', Path.home() / '.cache/kokoro'))
    d.mkdir(parents=True, exist_ok=True)
    for f in (MODEL, VOICES):
        if not (d / f).exists():
            print('Kokoro のモデルを取得:', f, flush=True)
            urllib.request.urlretrieve(MODEL_URL + f, d / f)
    from kokoro_onnx import Kokoro
    return Kokoro(str(d / MODEL), str(d / VOICES))


def synthesize(skit, lines, work):
    k = kokoro()
    roles = list(skit['cast'])
    durs = []
    for i, l in enumerate(lines):
        c = skit['cast'][l['who']]
        voice = (c.get('voice') or {}).get('kokoro') or DEFAULT_VOICES[roles.index(l['who']) % len(DEFAULT_VOICES)]
        speed = float((c.get('voice') or {}).get('rate', 1))
        lang = 'en-gb' if str((c.get('voice') or {}).get('lang', '')).lower().startswith('en-gb') else 'en-us'
        audio, sr = k.create(l.get('read') or l['text'], voice=voice, speed=speed, lang=lang)
        audio = np.asarray(audio, dtype=np.float32)
        if sr != SR:
            raise SystemExit(f'想定外のサンプリング周波数 {sr}')
        np.save(work / f'line{i:03d}.npy', audio)
        durs.append(len(audio) / SR)
        print(f'  声 {i + 1}/{len(lines)} {voice} {durs[-1]:.2f}s', flush=True)
    return durs


def serve(root):
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass
    handler = functools.partial(Quiet, directory=str(root))
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


async def film(url, work, durations):
    from playwright.async_api import async_playwright
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get('CHROME_PATH') or None, args=['--no-sandbox', '--font-render-hinting=none'])
        page = await b.new_page(viewport={'width': W, 'height': H}, device_scale_factor=1)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        await page.goto(url)
        info = await page.evaluate('window.theater.ready()')
        print('  準備:', info, flush=True)
        plan = await page.evaluate('d => window.theater.prepare(d)', durations)
        total = plan['total']
        n_frames = round(total * FPS)
        parts, seg = [], 6 * FPS  # 6秒ごとに1ファイル
        for s0 in range(0, n_frames, seg):
            name = work / f'part{len(parts):03d}'
            tmp = name.with_suffix('.tmp.mp4')
            ff = subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', str(FPS), '-c:v', 'mjpeg', '-i', '-',
                                   '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', str(FPS), str(tmp)], stdin=subprocess.PIPE)
            for n in range(s0, min(n_frames, s0 + seg)):
                await page.evaluate('t => window.theater.frame(t)', n / FPS)
                ff.stdin.write(await page.screenshot(type='jpeg', quality=92))
            ff.stdin.close()
            if ff.wait() != 0:
                raise SystemExit('ffmpeg が失敗しました')
            os.replace(tmp, name.with_suffix('.mp4'))
            parts.append(name.with_suffix('.mp4'))
            print(f'  映像 {min(n_frames, s0 + seg)}/{n_frames} コマ', flush=True)
        await b.close()
        if errors:
            print('  ページのエラー:', errors[:5])
        return plan, parts


def mix(plan, n_lines, work, total):
    audio = np.zeros(int(total * SR) + SR, dtype=np.float32)
    for i, it in enumerate(plan['items'][:n_lines]):
        a = np.load(work / f'line{i:03d}.npy')
        s = int(it['start'] * SR)
        audio[s:s + len(a)] += a
    audio = audio[:int(total * SR)]
    peak = float(np.abs(audio).max()) or 1.0
    audio = np.clip(audio / peak * 0.89, -1, 1)
    with wave.open(str(work / 'audio.wav'), 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((audio * 32767).astype(np.int16).tobytes())


def main():
    ap = argparse.ArgumentParser(description='寸劇を MP4 に書き出す')
    ap.add_argument('skit', nargs='?', help='台本の id（省略時は最新回）')
    ap.add_argument('-o', '--out', help='出力ファイル（省略時は video/<id>.mp4）')
    args = ap.parse_args()
    sid = args.skit or latest_id()
    skit = json.loads((ROOT / f'skits/{sid}.json').read_text())
    lines = [l for sc in skit['scenes'] for l in sc.get('lines', [])]
    out = Path(args.out) if args.out else ROOT / 'video' / f'{sid}.mp4'
    out.parent.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix='et-video-'))
    print(f'{sid}: {len(lines)} 台詞', flush=True)
    durations = synthesize(skit, lines, work)
    srv = serve(ROOT)
    url = f'http://127.0.0.1:{srv.server_address[1]}/index.html?render=1&skit={sid}&credit=' + urllib.request.quote('Voices: Kokoro TTS  ·  Characters: PixelPlay Studio')
    plan, parts = asyncio.run(film(url, work, durations))
    srv.shutdown()
    mix(plan, len(lines), work, plan['total'])
    (work / 'list.txt').write_text(''.join(f"file '{p}'\n" for p in parts))
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', str(work / 'list.txt'), '-c', 'copy', str(work / 'video.mp4')], check=True)
    tmp = out.with_suffix('.tmp.mp4')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', str(work / 'video.mp4'), '-i', str(work / 'audio.wav'), '-map', '0:v', '-map', '1:a',
                    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-shortest', '-movflags', '+faststart', str(tmp)], check=True)
    os.replace(tmp, out)
    shutil.rmtree(work, ignore_errors=True)
    print(f'書き出し: {out}（{plan["total"]:.1f} 秒）')


if __name__ == '__main__':
    main()
