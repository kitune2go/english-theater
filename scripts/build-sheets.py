#!/usr/bin/env python3
"""モーションのコマ絵を、まとめ絵（スプライトシート）に束ねる。

1コマ1ファイルだと、1つのモーションで100回以上の通信が起き、スマホで読み込みが遅くなる。
コマを数十枚ずつ1枚の絵にまとめ、character.json の各モーションに sheets を書き足す。
アプリは sheets があればそれを使い、無ければ従来どおり1コマずつ読む。

  python3 scripts/build-sheets.py                 # 全キャラ
  python3 scripts/build-sheets.py pink-girl       # assets/characters/<名前> を指定

import-assets.mjs が取り込みと縁の整え（defringe.py）の後に自動で呼ぶ。手で直したら作り直すこと。
必要なもの: Pillow
"""
import json
import shutil
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
CHARS = ROOT / 'assets' / 'characters'
# 画質ごとの1枚あたりの並び（列, 行）。1枚が 1536px 四方に収まるようにする
LAYOUT = {'192': (8, 4), '384': (4, 4)}
QUALITY = 90


def build(char_dir: Path) -> int:
    path = char_dir / 'character.json'
    ch = json.loads(path.read_text(encoding='utf-8'))
    for size in LAYOUT:
        shutil.rmtree(char_dir / f'sheets-{size}', ignore_errors=True)
    made = 0
    for name, m in (ch.get('motions') or {}).items():
        m.pop('sheets', None)
        sheets = {}
        for size, (cols, rows) in LAYOUT.items():
            frames = (m.get('variants') or {}).get(size)
            if not frames:
                continue
            first = Image.open(char_dir / frames[0])
            cw, chh = first.size
            per = cols * rows
            files = []
            for k in range(0, len(frames), per):
                chunk = frames[k:k + per]
                used_rows = (len(chunk) + cols - 1) // cols
                sheet = Image.new('RGBA', (cw * cols, chh * used_rows), (0, 0, 0, 0))
                for i, rel in enumerate(chunk):
                    im = Image.open(char_dir / rel).convert('RGBA')
                    if im.size != (cw, chh):
                        im = im.resize((cw, chh), Image.LANCZOS)
                    sheet.paste(im, ((i % cols) * cw, (i // cols) * chh))
                rel_out = f'sheets-{size}/{name}-{k // per + 1:02d}.webp'
                out = char_dir / rel_out
                out.parent.mkdir(parents=True, exist_ok=True)
                sheet.save(out, 'WEBP', quality=QUALITY, method=6)
                files.append(rel_out)
                made += 1
            sheets[size] = {'cell': [cw, chh], 'cols': cols, 'per': per, 'count': len(frames), 'files': files}
        if sheets:
            m['sheets'] = sheets
    path.write_text(json.dumps(ch, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    return made


def main():
    names = sys.argv[1:] or sorted(p.name for p in CHARS.iterdir() if (p / 'character.json').exists())
    for n in names:
        print(f'{n}: まとめ絵 {build(CHARS / n)} 枚')


if __name__ == '__main__':
    main()
