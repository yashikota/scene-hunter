// 撮る画面（scripts/capture-clips.ts）。id は public/clips/{言語}/{id}.mp4 の名前、
// screen は src/client/dev/ScreenGallery.tsx の画面、seconds は撮る長さ。
/** 撮る画面 1 つ。skip は撮り始める前に待つ秒数。 */
export type Clip = { id: string; screen: string; seconds: number; skip?: number };

export const CLIPS: readonly Clip[] = [
  { id: "lobby", screen: "lobby-gm", seconds: 12 },
  { id: "gm-camera", screen: "gm-turn", seconds: 12 },
  { id: "hints-gm", screen: "hint-ready-gm", seconds: 12 },
  { id: "player-turn", screen: "player-turn", seconds: 12 },
  { id: "submitted", screen: "player-submitted", seconds: 12 },
  { id: "pick", screen: "results-pick", seconds: 12 },
  { id: "reveal", screen: "results-reveal", seconds: 12 },
  { id: "final", screen: "final", seconds: 12 },
];
