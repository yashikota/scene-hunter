# 紹介動画

言語ごとの紹介動画（横長 1920×1080 と縦長 1080×1920）を [Remotion](https://www.remotion.dev/) で作る。
スマホの中に映すのは本物の画面（`src/client/dev/ScreenGallery.tsx` の `?sample`）を撮った動画で、
見出しと字幕は `src/script.ts` の台本から出す。

Remotion は個人や 3 人までの会社なら無料で使える（[ライセンス](https://www.remotion.dev/docs/license/faq)）。
人数が増えたら会社向けのライセンスが要る。

## 作り方

```sh
# 0. このフォルダの依存を入れる（リポジトリのルートの pnpm install も済ませておく）
cd video && pnpm install && cd ..

# 1. はめ込む風景を作り、画面だけの dev サーバーを立てる
python3 scripts/lp-screens/sample_photos.py
SH_CLIENT_ONLY=1 pnpm dev

# 2. 言語ごとに画面の動きを撮る（video/public/clips/{言語}/*.mp4、1 言語 5 分ほど）
node video/scripts/capture-clips.ts           # SH_LOCALES=ja で言語をしぼれる

# 3.（声を入れるとき）台本を読み上げる（video/public/voice/{言語}/）
#   日本語は irodori-cpu（CPU だけで動く Irodori-TTS、キー不要）で読む。https://github.com/nyosegawa/irodori-cpu を入れておく
node video/scripts/tts-irodori.ts
#   ほかの言語は Google Cloud Text-to-Speech
GOOGLE_TTS_API_KEY=... node video/scripts/tts.ts

# 4. 書き出す（video/out/promo-{言語}-{wide|tall}.mp4）
node video/scripts/render-all.ts              # SH_LOCALES=ja SH_SHAPES=wide でしぼれる
```

見た目を調整するときは `cd video && pnpm studio` で Remotion Studio を開く。

- irodori-cpu は初回にモデル（約 1.7 GB）を Hugging Face から取ってくる。声は `SH_IRODORI_VOICE`（voice file）で選べ、無ければ最初の場面の声を voice file にして全場面をその声で読む。話し方は `SH_IRODORI_INSTRUCTIONS`、別のテイクは `SH_IRODORI_SEED` で変えられる。
- 声が無いときは字幕だけの動画になる。`public/voice/{言語}/manifest.json` があれば声を入れ、場面の長さを声に合わせて延ばす。
- Remotion の Chrome を落とせない環境（クラウドの作業環境など）では `REMOTION_CHROME` と `SH_CHROMIUM` に手元の Chromium の場所を入れる。
- 場面の並びと長さ、指で押す位置は `src/timeline.ts`、撮る画面は `src/clips.ts`。
