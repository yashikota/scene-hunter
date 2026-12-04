// 場面の並びと長さ。読み上げの音声（public/voice/{言語}/manifest.json）があれば、その長さに合わせて延ばす。
import type { SceneId } from "./script";

export const FPS = 30;

export type Tap = { at: number; x: number; y: number };
export type Scene = {
  id: SceneId;
  /** 音声が無いときの長さ（秒）。字幕を読み切れる長さにしてある。 */
  seconds: number;
  /** スマホに映す画面（public/clips/{言語}/{clip}.mp4）と、その何秒目から流すか。 */
  clip?: string;
  from?: number;
  /** ボタンを押す指の位置（スマホ画面の幅と高さに対する割合）と、場面の何秒目に押すか。 */
  tap?: Tap;
  /** tap のあとに切り替える画面。 */
  after?: { clip: string; from: number };
};

export const SCENES: Scene[] = [
  { id: "intro", seconds: 5 },
  { id: "lobby", seconds: 6, clip: "lobby", from: 0.3, tap: { at: 4.6, x: 0.5, y: 0.868 } },
  { id: "gmShoot", seconds: 5.5, clip: "gm-camera", from: 1, tap: { at: 1.8, x: 0.5, y: 0.862 } },
  { id: "hints", seconds: 6, clip: "hints-gm", from: 0.2, tap: { at: 4.8, x: 0.5, y: 0.948 } },
  { id: "hunt", seconds: 6, clip: "player-turn", from: 1 },
  {
    id: "shoot",
    seconds: 7,
    clip: "player-turn",
    from: 6,
    tap: { at: 1.4, x: 0.5, y: 0.982 },
    after: { clip: "submitted", from: 0 },
  },
  { id: "pick", seconds: 6, clip: "pick", from: 0.3 },
  { id: "reveal", seconds: 7, clip: "reveal", from: 0 },
  { id: "final", seconds: 6.5, clip: "final", from: 0 },
  { id: "outro", seconds: 5.5 },
];

/** 場と場のあいだを重ねる長さ（フレーム）。 */
export const OVERLAP = 10;

export type VoiceManifest = Partial<Record<SceneId, number>>;

export function sceneFrames(scene: Scene, voice: VoiceManifest | null): number {
  const v = voice?.[scene.id];
  const seconds = v ? Math.max(scene.seconds, v + 0.9) : scene.seconds;
  return Math.round(seconds * FPS);
}

export function totalFrames(voice: VoiceManifest | null): number {
  return SCENES.reduce((sum, s) => sum + sceneFrames(s, voice), 0) - OVERLAP * (SCENES.length - 1);
}
