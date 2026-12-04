// LP に並べる実際の画面。画像は public/lp/screens/{言語}/{id}.webp で、開発用の画面の一覧
// （src/client/dev/ScreenGallery.tsx）を本物の UI のまま撮ったもの（scripts/lp-screens/capture.ts）。
// capture.ts が Node でそのまま読むので、このファイルはほかのモジュールを import しない。

/** gm は GM の端末の画面か（LP で GM とプレイヤーのどちらの画面かを示す）。 */
export const LP_SHOTS = [
  { id: "lobby-gm", gm: true },
  { id: "gm-turn", gm: true },
  { id: "hint-ready-gm", gm: true },
  { id: "player-turn", gm: false },
  { id: "player-submitted", gm: false },
  { id: "results-pick", gm: true },
  { id: "results-reveal", gm: false },
  { id: "final", gm: false },
] as const;
export type LpShotId = (typeof LP_SHOTS)[number]["id"];
