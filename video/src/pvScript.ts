// 日本語の PV（pv-ja-wide）の台本。line は字幕、spoken は読み上げる文（英字をカタカナにしたもの）。
// 1 行が 1 場面で、場面の長さは読み上げの長さ（public/voice/ja-pv/manifest.json）に合わせる。
export const PV_BEATS = [
  { id: "gather", line: "友だちが集まった、いつもの部屋。" },
  { id: "stage", line: "スマホがあれば、ここがそのままゲームの舞台になります。" },
  { id: "title", line: "シーンハンターは、部屋の中で写真の場所を探すパーティーゲームです。" },
  {
    id: "invite",
    line: "まずは QR コードで、みんなを招待。登録やアプリはいりません。",
    spoken: "まずはキューアールコードで、みんなを招待。登録やアプリはいりません。",
  },
  { id: "topic", line: "最初に、ゲームマスターが部屋のどこかを撮ります。これがお題です。" },
  { id: "goal", line: "ほかのみんなは、お題と同じ場所を見つけて撮れたら成功です。" },
  { id: "hidden", line: "ただし、お題の写真は見られません。" },
  {
    id: "ai",
    line: "代わりに、AI が写真の特徴をヒントにして教えてくれます。",
    spoken: "代わりに、エーアイが写真の特徴をヒントにして教えてくれます。",
  },
  { id: "hints", line: "ヒントは 30 秒ごとに増えて、だんだん分かりやすくなります。" },
  { id: "search", line: "時間は 3 分。ヒントを見ながら、部屋の中を探します。" },
  { id: "shoot", line: "それらしい場所を見つけたら、撮って送ります。" },
  { id: "pick", line: "お題にいちばん近い写真は、ゲームマスターが選びます。" },
  { id: "score", line: "近い順に点数が入り、早く見つけた人ほど点数が高くなります。" },
  { id: "win", line: "何回か遊んで、合計点がいちばん高い人の勝ちです。" },
  { id: "end", line: "シーンハンターは、スマホのブラウザですぐに遊べます。" },
] as const satisfies readonly { id: string; line: string; spoken?: string }[];

export type PvBeatId = (typeof PV_BEATS)[number]["id"];

/** 読み上げる文。spoken が無ければ字幕から空白を除いたもの。 */
export const spokenLine = (beat: { line: string; spoken?: string }): string =>
  (beat.spoken ?? beat.line).replaceAll(/ +/g, "");

/** 画面に出すヒント（30 秒ごとに 1 つずつ、だんだん具体的になる）。 */
export const PV_HINTS = [
  "緑色のものが写っている",
  "窓からの光が当たっている",
  "目線より高いところにある",
  "本がたくさん並んでいる近く",
  "本棚の上の観葉植物",
] as const;

export const PV_TEXT = {
  title: "Scene Hunter",
  tagline: "部屋の中で、写真の場所をさがすパーティーゲーム",
  topic: "お題",
  success: "成功！",
  hidden: "見られない",
  noPeek: "見ないでね！",
  ai: "AI",
  timer: "制限時間 3 分",
  round: "ラウンド",
  cta: "今すぐ遊ぶ",
  thumb: "この写真の場所、\nどこだ？",
  note: "登録なし・無料・ブラウザだけで遊べます",
} as const;

/** 部屋の絵（1920×1080）の一部を切り出す範囲（x, y, 幅, 高さ）。 */
export type View = [number, number, number, number];
/** お題の場所（本棚の上の観葉植物）。 */
const SPOT = { x: 1290, y: 215 };

/**
 * スマホの画面に入れる写真（部屋の一部を切り出したもの）。scripts/pv-photos.ts が書き出し、
 * scripts/capture-clips.ts が SH_SAMPLE_SET=room のときにアプリの見本の写真として使う。
 * p1 はそうた（1 位）、p0 ははるか（2 位）、p2 はみお（3 位）の写真。
 */
export const PV_PHOTOS = {
  topic: [SPOT.x - 200, SPOT.y - 130, 400, 300],
  camera: [SPOT.x - 260, SPOT.y - 170, 520, 390],
  p1: [SPOT.x - 190, SPOT.y - 120, 400, 300],
  p0: [1080, 300, 400, 300],
  p2: [250, 150, 400, 300],
} as const satisfies Record<string, View>;
export type PvPhotoName = keyof typeof PV_PHOTOS;

/** 登場人物の名前（アプリの撮影用の名前 SAMPLE_NAMES.ja の先頭 4 人と同じ。gm がゲームマスター）。 */
export const PV_NAMES = { gm: "ゆうき", a: "はるか", b: "そうた", c: "みお" } as const;
