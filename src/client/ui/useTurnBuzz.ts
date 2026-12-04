import { useEffect, useRef } from "react";
import { defaultPatterns, WebHaptics } from "web-haptics";

/** ヒントが届いたときの短いバイブレーション。 */
const HINT_BUZZ = defaultPatterns.success;
/** 残りが少なくなったときの長めのバイブレーション（3 回）。 */
const WARN_BUZZ = defaultPatterns.error;

/**
 * Android などは navigator.vibrate、vibrate の無い iOS の Safari は見えない `<input type="checkbox" switch>` を
 * 切り替えて震わせる（web-haptics）。iOS の方法は裏技なので、効かない端末や版では何も起きない。
 */
let haptics: WebHaptics | undefined;

/** 画面のふちを一瞬光らせる（音もバイブも無い端末でも気づけるように）。 */
function flash(strong: boolean): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const cls = strong ? "sh-flash--warn" : "sh-flash";
  root.classList.remove("sh-flash", "sh-flash--warn");
  // 続けて付け直してもアニメーションがやり直されるよう、レイアウトを一度読む
  // oxlint-disable-next-line typescript/no-meaningless-void-operator
  void root.offsetWidth;
  root.classList.add(cls);
  setTimeout(() => root.classList.remove(cls), strong ? 1500 : 700);
}

function buzz(pattern: typeof HINT_BUZZ | typeof WARN_BUZZ, strong: boolean): void {
  flash(strong);
  if (typeof document === "undefined") return;
  try {
    haptics ??= new WebHaptics();
    haptics.trigger(pattern).catch(() => {});
  } catch {
    // 許されていない（ユーザーの操作がまだ無いなど）ときは震えないだけ
  }
}

/**
 * プレイヤーのターンの間、バイブレーションと画面の光で知らせる：
 * - ヒントが増えたとき（ヒントと同じ 30 秒ごと）
 * - 残りが warnSec 秒になったとき（1 回だけ）
 * 画面を開いた時点ですでにあったヒントや、すでに過ぎていた残り時間では鳴らさない（再読み込みで鳴らないように）。
 */
export function useTurnBuzz(hintCount: number, remainingSec: number, warnSec: number): void {
  const seenHints = useRef(hintCount);
  const warned = useRef(remainingSec <= warnSec);

  useEffect(() => {
    if (hintCount > seenHints.current) buzz(HINT_BUZZ, false);
    seenHints.current = hintCount;
  }, [hintCount]);

  useEffect(() => {
    if (warned.current || remainingSec > warnSec || remainingSec <= 0) return;
    warned.current = true;
    buzz(WARN_BUZZ, true);
  }, [remainingSec, warnSec]);
}
