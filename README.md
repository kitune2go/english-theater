# English Theater

毎日1本の英語寸劇で聞き取りを練習するブラウザアプリ。キャラは PixelPlay Studio の素材を実行時に読み込み、声はブラウザの英語読み上げ（Web Speech API）を使う。音声ファイルも素材画像も、このリポジトリには保存しない。

## 使い方

- 開くと最新回が表示される。過去回は「回」から選ぶ（`?skit=<id>` でも指定できる）
- 全編再生・台詞ごとの再生と反復・速度 0.5〜1.5 倍・字幕（なし／英語／日本語／両方）
- 聞き取り入力の答え合わせと、口語・熟語の解説
- 寸劇ビルダーで台本 JSON を編集してその場で試せる。使えるモーションの一覧もここに出る

## 公開

GitHub Pages（main ブランチのルート）で公開する。ビルドは不要。手元では `python3 -m http.server 8000` で開く（`file://` では台本を読めない）。

## 素材

- 配信元の既定は `https://pixel-play-studio-preview.vercel.app/`。`?assets=<URL>` で切り替え（ブラウザに記憶される）
- 配信元が別のドメインなので、PixelPlay Studio 側が CORS（`Access-Control-Allow-Origin`）を返す必要がある。取得できないときは「素材接続」欄に理由が出て、名前表示で台詞だけ再生する
- 読み込むのは台本に出る役の `character.json` と、今の台詞と次の台詞で使うモーションの絵だけ
- 画質：スマホは 192px 版、PC は表示サイズに合わせて 384／480px 版（「画質」で固定もできる）
- 素材の利用条件は PixelPlay Studio 側に従う

## 構成

| 場所 | 内容 |
|---|---|
| `index.html` / `js/app.js` | 画面と再生 |
| `js/theater.js` | 台本の検査・演技の解釈・モーション選択など（DOM なし。検査スクリプトとテストでも使う） |
| `skits/` | 日次台本と一覧 `catalog.json` |
| `docs/assets-index.json` | 使えるキャラとモーションの一覧（`scripts/sync-assets-index.mjs` で生成） |
| `scripts/validate-skits.mjs` | 台本の検査 |
| `tests/` | `node --test tests/*.test.mjs` |
| `AGENTS.md` | 台本の書き方・登録手順・役割分担 |
