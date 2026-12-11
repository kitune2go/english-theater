# AGENTS.md — English Theater

自動制作は毎日1本、手動制作は回数制限なしで英語の寸劇を公開する聴解練習サイト。このファイルは、日次台本を書く AI（主に ChatGPT）と、アプリを直す AI（主に Claude）に向けた作業手順です。

## 役割分担（変えない）

| 担当 | 範囲 |
|---|---|
| PixelPlay Studio（別リポジトリ） | キャラ・背景・モーションの制作と管理。共通素材の供給元 |
| Claude | このリポジトリのアプリ（UI・演出・再生機構・検査）と、PixelPlay Studio からの素材の取り込み |
| ChatGPT | 毎日の教材（台本・日本語字幕・口語解説）の生成と登録 |

- 素材（キャラの絵）は PixelPlay Studio で作り、`scripts/import-assets.mjs` でこのリポジトリの `assets/` に取り込む。`assets/` を手で編集しない（PixelPlay Studio は非公開・アクセス保護つきなので、公開サイトから直接は読めない）
- 日次台本の担当は `skits/` の台本と `skits/catalog.json` だけを変更する（`skits/topics/` は読むだけ）。`index.html`・`js/`・`scripts/`・`assets/` は変更しない
- 新しいキャラやモーションが欲しいときは、PixelPlay Studio 側で作って素材目録に登録し、取り込みを依頼する。アプリ本体の改修はいらない

## 使えるキャラとモーションの調べ方

**`docs/assets-index.json`** を見る。キャラID（`characters[].id`）とモーション名（`motions[].name`）、ループするか（`loop`）、長さ（`seconds`）が載っている。ここに無いキャラ・モーションは使えない。

元データは `assets/catalog.json`（ID → `character.json` の場所）と、各 `assets/characters/<名前>/character.json` の `motions`。

## キャラ設定（ペルソナ）

**`skits/cast.json`** に、キャラごとの性格・口ぐせ・話し方・見せ場のモーションと、キャラ同士の関係を置いている。日次台本はこれに沿って書く（日次担当は読むだけで、変更しない）。

- 台本の `cast` の役名・`character`・`name`・`voice` は `skits/cast.json` から写す（声をキャラごとにそろえ、聞き手が「この人の声」と覚えられるようにする）
- 性格と口ぐせは守るが、**場面と展開は毎回変える**。口ぐせは1本に1〜2回まで（毎台詞は言わせない）
- 話し方の担当（Cat は短文、Penguin は曖昧な言い方、Cogito はイギリス英語のイディオム、Shigure は乗り物のスラングなど）に合う表現を `notes` で説明する
- `skits/cast.json` に無いキャラを使うときは、性格をその回の中で一貫させる

## 素材の取り込み（Claude の作業）

1. PixelPlay Studio を手元に用意する（`../pixel-play-studio`）
2. `node scripts/import-assets.mjs ../pixel-play-studio`（全キャラ）または `node scripts/import-assets.mjs ../pixel-play-studio char.pink-girl`（指定キャラだけ）
   - 192px 版・384px 版・`character.json`・`still.png` だけをコピーする。480px 版と元画像（720px）、3D モデルは持ってこない
   - 取り込むキャラのフォルダは丸ごと入れ替える。最後に `docs/assets-index.json` を作り直す
   - 要らないモーションは `assets/import.json` の `exclude` に書く（例：ピンクちゃんの `turn-to-front`）
   - 取り込んだ絵は `scripts/defringe.py` で切り抜きの縁を整える（髪の白いフチ・体がうっすら透けるのを直す。元の PixelPlay の素材は変えない）。キャラごとに `assets/import.json` の `defringe` で `{ "low": 40, "high": 235, "rim": 3 }` の強さを変えたり `false` で止めたりできる。`rim` は髪の輪郭に残った灰色の線・白い帯を内側の色で塗り替える幅（384px で何 px か）。線画の輪郭も消えるので、3D の輪郭線があるキャラ（ペンギン）には使わない
3. `node scripts/validate-skits.mjs` と `node --test tests/*.test.mjs` を通して PR にする

アプリは既定で同じサイトの `assets/` を読む。試験用に `?assets=<URL>` で別の配信元に切り替えられる。

## ネタ帳（毎朝自動）

日次制作タスクは定期起動に依存しない。ただし、**ニュース取得 → 話題選定 → 台本生成 → 検査 → main 登録**の順序を必ず守る。Actions の定期実行が失敗・未起動・遅延した場合も、ニュース取得工程を省略してはならない。

1. main の `skits/topics/<日本時間の今日の日付>.json` を確認する。当日分に利用可能な記事があれば使う。
2. 当日分が無い、空、または取得失敗の場合は、**必ず** `.github/topics-request.json` に当日の日付と一意の requestId を記録して main にコミットし、専用 push トリガーで Actions にニュース取得を要求する（workflow_dispatch が使える場合はそちらでも可）。要求発行だけでは取得完了とみなさない。
3. Actions の結果と当日ネタ帳を確認する。取得できない場合は、タスク自身が `skits/topics/feeds.json` の RSS を直接取得し、除外語を適用する。直接 RSS が利用できない場合も、同じ配信元のニュースサイトを検索・閲覧して実在する記事の見出し、URL、配信元を確認し、ネタ帳相当の候補を集める。直接取得した候補は作業用とし、`skits/topics/` への書き込みは Actions のみとする。
4. 実際に取得したニュース候補から話題を選び、出典を `source` に記録したうえで台本を生成し、検査後に main に登録する。ニュース取得を試さず日常会話へ切り替えることは禁止する。
5. すべての取得経路を試しても利用可能なニュースが得られない場合は、取得失敗として理由と試行経路を報告する。ニュースなしの日常会話で日次制作を完了扱いにしない。取得できたニュースに寸劇向きの話題が無い場合も、その旨を報告する。

当日分の台本が既に登録されていても、当日ネタ帳が欠落している場合は取得要求を発行する。既存台本は上書き・重複登録しない。

ネタ帳そのものは、GitHub Actions（`.github/workflows/topics.yml`）が毎朝（日本時間 4:43ごろ。取りこぼしに備えて 5:17・5:51 にも予備の実行があり、当日分が無いときだけ取得する）英語ニュースの RSS から話題を集め、`skits/topics/<YYYY-MM-DD>.json` にコミットする。配信元と除外語は `skits/topics/feeds.json`。GitHub の定時実行は遅れたり飛んだりするので、執筆時点で無いこともある。その場合は上の必須取得手順 2〜3 に進む。

```json
{ "date": "2026-12-07", "items": [ { "title": "Robot learns to fold laundry", "summary": "…", "link": "https://…", "source": "BBC Technology", "published": "…" } ] }
```

- その日のネタ帳（無ければタスクが取得した RSS）から **1つ選んで** 寸劇にする。どれも寸劇に向かなければ別のニュース候補を取得し、それでも選べない場合は理由を報告する
- **記事の文章は台本に使わない**。使うのは話題だけ。台本は「その話題を見聞きした登場人物の日常会話」としてオリジナルで書く（例：洗濯物をたたむロボットのニュース → 洗濯が面倒な2人の会話）
- 事故・事件・訃報・戦争・政治・病気などの重い話題は除外語で外してあるが、残っていても選ばない
- 選んだ話題は台本の `source` に書く（アプリに「今日のネタ元」としてリンクが出る）
- ネタ帳のファイルは変更しない

## 日次台本の置き方

- ファイル：`skits/<YYYY-MM-DD>-<英小文字の題名>.json`（例 `skits/2026-12-06-missing-wallet.json`）
- `id` はファイル名から `.json` を除いたもの。`date` は公開日（日本時間）。定期自動制作のみ1日1本。ユーザーの明示的な手動制作・登録依頼には回数制限を設けず、同日でも異なる一意の `id` で追加する。既存作品は上書きしない。自動制作は当日の作品が既にあれば重複防止のためスキップしてよい。
- `skits/catalog.json` の `skits` 配列に1件追記する（並び順は自由。アプリは日付の新しい順、同じ日付は目録で後に追加したものを先に並べ、いちばん上を最初に出す）

```json
{ "id": "2026-12-07-late-train", "date": "2026-12-07", "title": "The Late Train", "level": "beginner", "path": "skits/2026-12-07-late-train.json" }
```

## 台本の形式（PixelPlaySkit-v1 ＋ 英語学習用の項目）

PixelPlay Studio の寸劇台本と同じ `PixelPlaySkit-v1`。下の項目を足している（PixelPlay 側では無視される）。

```json
{
  "format": "PixelPlaySkit-v1",
  "id": "2026-12-07-late-train",
  "date": "2026-12-07",
  "title": "The Late Train",
  "level": "beginner",
  "theme": "通勤",
  "cast": {
    "pink": { "type": "character", "character": "char.pink-girl", "name": "Pink", "voice": { "lang": "en-US", "pitch": 1.15 } },
    "cat":  { "type": "character", "character": "char.black-cat",  "name": "Cat",  "voice": { "lang": "en-US", "pitch": 0.85 } }
  },
  "scenes": [
    {
      "id": "platform",
      "actors": {
        "pink": { "x": 330, "motion": "idle" },
        "cat":  { "x": 760, "motion": "idle", "flip": true }
      },
      "lines": [
        {
          "who": "pink",
          "text": "Ugh, the train's late again.",
          "ja": "うわ、また電車遅れてる。",
          "act": {
            "pink": { "motion": "damage", "at": "start" },
            "cat":  { "emote": "…", "at": "end" }
          },
          "notes": [
            { "phrase": "Ugh", "ja": "うわっ／もう", "note": "うんざりした気持ち" }
          ]
        }
      ]
    }
  ]
}
```

### 必須

| キー | 内容 |
|---|---|
| `format` | `"PixelPlaySkit-v1"` |
| `id` / `date` / `title` | 上の「置き方」のとおり。title は英語 |
| `cast.<役>` | 役の名前は英小文字・数字・ハイフン。`type: "character"` と `character`（`docs/assets-index.json` のID） |
| `scenes[].lines[].who` | 話す役 |
| `scenes[].lines[].text` | 英文（字幕・聞き取りの正解） |
| `scenes[].lines[].ja` | 日本語字幕 |

### 任意

| キー | 内容 |
|---|---|
| `level` / `theme` | 難しさ（`beginner` / `intermediate` / `advanced`）と話題 |
| `source` | ネタ帳から選んだ話題：`{ "title": 見出し, "link": URL, "site": 配信元名 }` |
| `cast.<役>.voice` | `lang`（既定 `en-US`。`en-GB` なども可）、`pitch`（0.5〜2）、`rate`（話す速さの倍率）、`kokoro`（動画の声。`af_heart`・`am_puck`・`af_bella`・`am_michael`・`bf_emma`・`bm_george` など。省略時は配役の順に割り当て） |
| `cast.<役>.name` | 画面に出す名前（英語） |
| `scenes[].actors.<役>` | そのシーンに出る役。`x`（横位置。画面幅 1080 として px。画面の外は -400〜1480）、`motion`（シーン中の待機モーション）、`flip`（左向き）。書かない役は出ない。flip を省くと舞台の中央を向く。`x: [始め, 終わり]` と `moveTime`（秒）でシーンの始めに歩いて来る・去る |
| `scenes[].background` | 背景：`day`・`sunset`・`night`・`room`・`street`・`plain`（省略時 `night`） |
| `scenes[].camera` | シーン開始時のカメラ：`{ "zoom": 1〜2.5, "focus": 役 か "center" }` |
| `lines[].camera` | 台詞中のカメラ。次の節 |
| `lines[].read` | 読み上げだけ変えたいとき（`text` と違う読み） |
| `lines[].act` | 演技。次の節 |
| `lines[].notes` | 口語・熟語の解説 `[{ "phrase", "ja", "note" }]`。「正解と解説を表示」で出る |
| `lines[].after` | 台詞の後の間（秒）。省略時 0.3 秒、終わりに演技があれば 1 秒 |

### 演技（act）

話し手だけでなく、聞き手のリアクションも書ける。**動きや表情から意味が推測できるように付ける**のが目的なので、1本に数か所は入れる。

```json
"act": {
  "pink": { "motion": "walk", "at": "start" },
  "cat": [ { "emote": "?", "at": "mid" }, { "motion": "jump", "at": "end", "then": "idle" } ]
}
```

| キー | 内容 |
|---|---|
| `motion` | モーション名（`docs/assets-index.json`）。文字列だけ書くと「台詞の開始時にそのモーション」 |
| `at` | いつ始めるか：`"start"`（既定）・`"mid"`・`"end"`、または 0〜1 の数（台詞の中の割合） |
| `loop` | `true` でループ、`false` で1回。省略時はモーション本来の設定 |
| `then` | 1回再生の後に移るモーション。省略時はシーンの待機モーションへ戻る。`"hold"` で最後のコマのまま止める |
| `keep` | `true` なら台詞が終わってもループを続ける（省略時はループ演技は台詞の終わりで待機に戻る） |
| `emote` | 頭の上に出す短い記号（`!` `?` `…` `💢` `♪` `💦` など）。1.5秒で消える |
| `move` | 歩いて移動：`{ "to": x, "time": 秒 }`（数だけなら行き先の x）。`time` を省くと 1 秒 320px の速さ。移動中は自動で歩き、進む向きを向き、着いたら待機に戻って一番近い相手のほうを向く。`motion` も書くと歩きの代わりにそのモーション。画面の外（`-300` や `1380`）へ動かすと退場、外から入れると登場 |
| `face` | 向きを変える：`"left"` / `"right"` |

### カメラ（lines[].camera）

台詞ごとに1つ、または配列で複数。`at` は演技と同じ（`start`・`mid`・`end`・0〜1）。一度変えたカメラは次の指定かシーンの終わりまで続く。

```json
"camera": { "at": "start", "zoom": 1.6, "focus": "pink", "time": 0.8 }
"camera": [ { "at": "start", "shake": 0.6 }, { "at": "end", "zoom": 1, "focus": "center" } ]
```

| キー | 内容 |
|---|---|
| `zoom` | 1（引き）〜2.5（寄り）。寄りは上半身を映す |
| `focus` | 映す役の名前か `"center"`。役を映していると、その役が歩けばカメラも追う |
| `time` | ズーム・移動にかける秒数（既定 0.6） |
| `shake` | 揺らす秒数（驚き・衝撃に。0.3〜1） |

演出は「意味を伝える」ために使う。目安は1本でカメラ2〜4回、移動1〜3回。驚き→`shake`、決め台詞・オチ→話し手に寄る、言い合い→2人を引きで、登場・退場→`move`。毎台詞動かすと見づらい。

- 無いモーション名を書いても止まらない（シーンの待機 → `idle` の順で置き換える）が、検査で注意が出るので直す
- 単発モーションの長さは `seconds` を見る。長いもの（3秒以上）は `at: "end"` や最後の台詞に向く

## 動画（MP4）

アプリの画面をそのまま撮って MP4（720x1280・英語音声＋日本語字幕）にする。声は Kokoro（無料）。

- GitHub の Actions →「video」→ Run workflow（台本の id を空にすると最新回）。数分でリリース（`video-<id>`）に MP4 が置かれる
- 手元では `python3 scripts/render-video.py [id] -o out.mp4`
- 日次台本の担当は動画を作らなくてよい（必要なときに人が実行する）

## 書くときの目安

- 1本 6〜10 台詞、2〜3人。映画やドラマの台詞の引き写しはしない（オリジナルで書く）
- 日常の自然な口語。短縮形・つなぎ言葉・決まり文句を入れ、`notes` で1台詞1〜2個説明する
- `ja` は直訳でなく、場面に合う自然な日本語字幕
- ディクテーションの正解は `text` なので、記号や綴りは標準的に（`gonna` などの崩しは `notes` で説明）

## 検査と登録の手順

1. 「ネタ帳（毎朝自動）」の必須取得手順を実施し、実在するニュースと出典を確認してから話題を1つ選ぶ。取得失敗時は台本生成・登録に進まず理由を報告する
2. `skits/cast.json` の設定に沿って台本ファイルを作り、`skits/catalog.json` に追記する
3. `node scripts/validate-skits.mjs` を実行し、エラー 0 を確認する（注意は直せるものは直す）
4. `node --test tests/*.test.mjs` も通ることを確認する
5. 検査が通れば main に直接コミットしてよい（PR 不要）。コミットメッセージは `skit: 2026-12-07 The Late Train` の形
6. GitHub Actions（`.github/workflows/validate.yml`）でも同じ検査が走る。失敗したら直す

アプリを直す変更（`index.html`・`js/`・`scripts/`・`.github/`）は、これまでどおり PR にする。`js/` を変えたら、ブラウザの古いキャッシュを使わせないため `index.html` の `js/app.js?v=…` と `js/app.js` の `./theater.js?v=…` の版を同じ新しい値に上げる。

<!-- drive-index:start -->
## Google Drive のファイル（モデルの重み・データ・実験結果）

大きいファイルは GitHub ではなく Google Drive に置いてある。どこに何があるかは目録で調べること。

- 目録の要約: AIDO（`kitune2go/ai-development-orchestrator`、非公開）の `data/drive-index/SUMMARY.md`。全件は同じ場所の `drive_index.json`
- Colab では `/content/drive/MyDrive/_drive_index/` に同じ目録と `drive_lookup.py` がある。パスは直書きせず、`exec(open("/content/drive/MyDrive/_drive_index/drive_lookup.py").read())` のあと `find_weight("名前")` で引く
- 新しいものを Drive に置いたり消したりしたら、目録の作り直しを提案する（マイドライブの `AIDO_Drive目録更新.ipynb` を実行）
- 目録の中身（Drive のファイル名・id の一覧）をこのリポジトリにコピーしない
<!-- drive-index:end -->
