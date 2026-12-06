# English Theater

英文寸劇による聴解練習の独立したブラウザアプリ。MorningEnglish と PixelPlay Studio は変更しない。

## 起動
HTTP サーバーで index.html を配信（例: python -m http.server 8000）。Vercel に静的サイトとして接続可能。現時点ではデプロイ未実施。

## 初期版
- 英語 Web Speech API、役ごとの音声選択、速度、全編・台詞反復、英日字幕、ディクテーション。
- PixelPlaySkit-v1 の JSON 編集・読込・保存。lines[].ja が日本語字幕、cast[].voice.lang が言語。既存の日本語台本をそのまま英訳する機能ではない。
- PixelPlay Studio の配信元から catalog と character.json を取得し、192px idle フレームを参照。素材の複製なし。配信元の CORS・アクセス権限に依存。取得不能時は名前表示にフォールバック。
- 音声ファイルは保存しない。ブラウザの英語音声が必要。

## 次の実装
既存寸劇ビルダーの視覚的なシーン編集、モーション指定、カメラ、背景、台本ライブラリ、自然音声の選択肢、モバイル実機試験。素材の利用条件は PixelPlay Studio 側に従い、公開前に確認する。
