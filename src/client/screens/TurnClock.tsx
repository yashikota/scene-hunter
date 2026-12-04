import { m } from "../paraglide/messages";
import { FINAL_WARN_SEC, formatClock } from "./turnTime";

/**
 * 残り時間を「2:30」の形で大きく出す。残り 30 秒からは赤くして点滅させ、読み上げでも 1 度だけ知らせる。
 * 青の文字は背景とのコントラストが大きい文字の基準（3:1）しか満たさないので、size は 24 以上にする。
 */
export function TurnClock({ remaining, size = 56 }: { remaining: number; size?: number }) {
  const warn = remaining > 0 && remaining <= FINAL_WARN_SEC;
  return (
    <>
      <span
        className={warn ? "sh-timer sh-timer--warn" : "sh-timer"}
        role="timer"
        aria-label={m.time_left({ count: remaining })}
        style={{ fontSize: size, fontVariantNumeric: "tabular-nums" }}
      >
        {formatClock(remaining)}
      </span>
      {/* 毎秒は読み上げない。残りが少なくなったときに 1 度だけ知らせる */}
      <span className="sh-sr-only" aria-live="polite">
        {warn ? m.final_warn() : ""}
      </span>
    </>
  );
}
