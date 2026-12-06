#!/usr/bin/env python3
"""取り込んだキャラ素材の「切り抜きの縁」を整える（PixelPlay Studio の元素材は変えない）。

画像生成AIの絵を白っぽい背景から切り抜いたため、髪の縁や毛先の隙間に元の背景色が
半透明で残り、暗い背景の上で白いフチ・もやとして目立つ。これを次の手順で直す。

1. 縁の色の置き換え：半透明の画素の色を、内側の不透明な画素の色で置き換える（白い混ざりを消す）
2. 透明度の締め：ほぼ透明な画素（low 未満）は消し、ほぼ不透明（high 以上）は不透明にする
   （元素材は体全体が 98% 程度の半透明になっているので、それも不透明に戻す）

  python3 scripts/defringe.py                  # assets/characters の全キャラ
  python3 scripts/defringe.py pink-girl        # フォルダ名を指定
設定は assets/import.json の characters.<ID>.defringe（{ "low": 40, "high": 235 } や false）。
"""
import json, sys
from pathlib import Path
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
CHARS = ROOT / 'assets/characters'
DEFAULT = {'low': 40, 'high': 235}


def settings():
    try:
        conf = json.loads((ROOT / 'assets/import.json').read_text())
    except FileNotFoundError:
        conf = {}
    cat = json.loads((ROOT / 'assets/catalog.json').read_text())
    by_dir = {}
    for a in cat.get('assets', []):
        if a.get('type') == 'character':
            d = Path(a['path']).parent.name
            v = conf.get('characters', {}).get(a['id'], {}).get('defringe', {})
            by_dir[d] = None if v is False else {**DEFAULT, **(v or {})}
    return by_dir


def box(a, r):
    # 縦横の箱ぼかし（累積和で速く）。3回かけるとガウスぼかしに近い
    for axis in (0, 1):
        pad = [(0, 0)] * a.ndim
        pad[axis] = (r + 1, r)
        c = np.cumsum(np.pad(a, pad, mode='edge'), axis=axis)
        hi = np.take(c, np.arange(2 * r + 1, c.shape[axis]), axis=axis)
        lo = np.take(c, np.arange(0, c.shape[axis] - 2 * r - 1), axis=axis)
        a = (hi - lo) / (2 * r + 1)
    return a


def blur(a, r):
    for _ in range(3):
        a = box(a, r)
    return a


def defringe(im, low, high):
    a = np.asarray(im.convert('RGBA')).astype(np.float32)
    rgb, al = a[..., :3], a[..., 3] / 255
    solid = (al >= 0.9).astype(np.float32)
    # 内側の不透明な色を外へにじませた色（半径を変えて重ね、遠い縁まで届かせる）
    fill = np.zeros_like(rgb)
    weight = np.zeros_like(al)
    for r in (1, 2, 4, 8):
        mw = blur(solid, r)
        need = (weight < 1e-3) & (mw > 1e-3)
        prem = blur(rgb * solid[..., None], r)
        fill = np.where(need[..., None], prem / np.maximum(mw, 1e-6)[..., None], fill)
        weight = np.where(need, mw, weight)
    edge = (al < 0.9) & (al > 0) & (weight > 1e-3)
    rgb = np.where(edge[..., None], fill, rgb)
    # 透明度を締める
    na = np.clip((al * 255 - low) / max(1, high - low), 0, 1)
    out = np.dstack([np.clip(rgb, 0, 255), na * 255]).round().astype(np.uint8)
    out[na == 0, :3] = 0
    return Image.fromarray(out, 'RGBA')


def main():
    conf = settings()
    targets = sys.argv[1:] or sorted(conf)
    for d in targets:
        s = conf.get(d)
        if s is None:
            print(f'{d}: 整えない（設定で false）')
            continue
        files = sorted((CHARS / d).glob('frames-*/**/*.webp')) + sorted((CHARS / d).glob('still.png'))
        for f in files:
            im = defringe(Image.open(f), s['low'], s['high'])
            if f.suffix == '.webp':
                im.save(f, 'WEBP', quality=90, method=4, exact=False)
            else:
                im.save(f, optimize=True)
        print(f'{d}: {len(files)} 枚を整えた（low={s["low"]} high={s["high"]}）')


if __name__ == '__main__':
    main()
