// ターン中の残り時間とヒントの公開時刻。どちらもターンの起点（端末の時計）から計算する。

export const HINT_COUNT = 5;
/** ヒント i（0 始まり）は起点から i × 30 秒で公開される（gmMachine と同じ）。 */
export const HINT_INTERVAL_SEC = 30;
/** 残りがこの秒数になったら、画面の残り時間を目立たせ、バイブレーションでも知らせる。 */
export const FINAL_WARN_SEC = 30;
/** GM のターンの目安（過ぎても止めない）。 */
export const GM_TURN_SEC = 180;

const elapsedSec = (startedAt: number | null, now: number): number =>
  startedAt === null ? 0 : Math.max(0, (now - startedAt) / 1000);

export function remainingSec(startedAt: number | null, limitSec: number, now: number): number {
  return Math.max(0, Math.ceil(limitSec - elapsedSec(startedAt, now)));
}

/** 締め切りまでの残りの秒数。締め切りが決まっていなければ null。 */
export function closingSec(closingAt: number | null, now: number): number | null {
  return closingAt === null ? null : Math.max(0, Math.ceil((closingAt - now) / 1000));
}

/** 残りの秒数を「2:05」の形にする。 */
export function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** 最後のヒントが出るまでの秒数（ヒント 1 は起点で出るので、残りの 4 つ × 30 秒）。 */
export const HINT_TIMELINE_SEC = (HINT_COUNT - 1) * HINT_INTERVAL_SEC;

/** 起点から最後のヒントの公開までの進み（0〜1）。1 本のバーで、30 秒ごとの目盛りに次のヒントが出る。 */
export function hintTimeline(startedAt: number | null, now: number): number {
  return Math.min(1, elapsedSec(startedAt, now) / HINT_TIMELINE_SEC);
}
