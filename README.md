# English Theater

毎日1本の自動制作と回数制限のない手動追加の英語寸劇で聞き取りを練習するブラウザアプリ。キャラは PixelPlay Studio で作った素材を `assets/` に取り込んで使い、声はブラウザの英語読み上げ（Web Speech API）を使う。音声ファイルは保存しない。

## 使い方

- 開くと最新日付の回が表示される（同日はID順）。過去回は「回」から選ぶ（`?skit=<id>` でも指定できる）
- 全編再生・台詞ごとの再生と反復・速度 0.5〜1.5 倍・字幕（なし／英語／日本語／両方）
- 聞き取り入力の答え合わせと、口語・熟語の解説
- 演技（モーション・記号）、移動、背景、カメラ（寄り・追いかけ・揺れ）を台本で指定できる
- 寸劇ビルダーで台本 JSON を編集してその場で試せる。使えるモーションの一覧もここに出る

## 動画

Actions の「video」を手動実行すると、アプリの画面を1コマずつ撮って MP4（720x1280・英語音声＋日本語字幕）を作り、リリースに置く。声は [Kokoro](https://github.com/thewh1teagle/kokoro-onnx)（Apache 2.0）。手元では `python3 scripts/render-video.py [id] -o out.mp4`（`?render=1` が動画用の画面）。

## 公開

GitHub Pages（main ブランチのルート）で公開する。ビルドは不要。手元では `python3 -m http.server 8000` で開く（`file://` では台本を読めない）。

## 素材

- `assets/` のキャラ素材は PixelPlay Studio から `scripts/import-assets.mjs` で取り込んだもの（192px・384px 版のみ）。手で編集しない
- 読み込むのは台本に出る役の `character.json` と、今の台詞と次の台詞で使うモーションの絵だけ
- 画質：スマホは 192px 版、PC は表示サイズに合わせて 384px 版（「画質」で固定もできる）
- `?assets=<URL>` で別の配信元に切り替えられる（試験用。配信元は CORS を返す必要がある）
- **素材の利用条件は未定です。キャラクター画像の無断での再利用・再配布はご遠慮ください。**

## 構成

| 場所 | 内容 |
|---|---|
| `index.html` / `js/app.js` | 画面と再生 |
| `js/theater.js` | 台本の検査・演技の解釈・モーション選択など（DOM なし。検査スクリプトとテストでも使う） |
| `skits/` | 日次台本と一覧 `catalog.json` |
| `skits/topics/` | 毎朝のネタ帳（RSS から自動生成、設定は `feeds.json`） |
| `scripts/fetch-topics.mjs` / `js/topics.js` | ネタ集め（`.github/workflows/topics.yml` で毎朝実行） |
| `assets/` | キャラ素材（取り込み専用） |
| `scripts/import-assets.mjs` | PixelPlay Studio からの素材の取り込み |
| `docs/assets-index.json` | 使えるキャラとモーションの一覧（取り込み時に自動生成） |
| `scripts/validate-skits.mjs` | 台本の検査 |
| `scripts/render-video.py` | 動画の書き出し（`.github/workflows/video.yml`） |
| `tests/` | `node --test tests/*.test.mjs` |
| `AGENTS.md` | 台本の書き方・登録手順・役割分担 |
