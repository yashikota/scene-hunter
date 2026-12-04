import { useEffect, useRef } from "react";

/** ヒントが届いたときの短いバイブレーション。 */
export const HINT_BUZZ = 200;
/** 残りが少なくなったときの長めのバイブレーション（3 回）。 */
export const WARN_BUZZ = [300, 150, 300, 150, 300];

function buzz(pattern: number | number[]): void {
  // iOS の Safari など、vibrate が無い端末では何もしない。
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  try {
    navigator.vibrate(pattern);
  } catch {
    // 許されていない（ユーザーの操作がまだ無いなど）ときは鳴らさないだけ
  }
}

/**
 * プレイヤーのターンの間、バイブレーションで知らせる：
 * - ヒントが増えたとき（ヒントと同じ 30 秒ごと）
 * - 残りが warnSec 秒になったとき（1 回だけ）
 * 画面を開いた時点ですでにあったヒントや、すでに過ぎていた残り時間では鳴らさない（再読み込みで鳴らないように）。
 */
export function useTurnBuzz(hintCount: number, remainingSec: number, warnSec: number): void {
  const seenHints = useRef(hintCount);
  const warned = useRef(remainingSec <= warnSec);

  useEffect(() => {
    if (hintCount > seenHints.current) buzz(HINT_BUZZ);
    seenHints.current = hintCount;
  }, [hintCount]);

  useEffect(() => {
    if (warned.current || remainingSec > warnSec || remainingSec <= 0) return;
    warned.current = true;
    buzz(WARN_BUZZ);
  }, [remainingSec, warnSec]);
}
