import { useEffect, useRef } from "react";
import * as mo from "motion/react-m";
import { m } from "../paraglide/messages";
import { SPRING } from "../ui/motion";
import { HINT_COUNT, HINT_INTERVAL_SEC, HINT_TIMELINE_SEC, hintTimeline } from "./turnTime";

export interface HintListProps {
  /** 文言が分かっているヒント（プレイヤーは公開済みのものだけ、GM は 5 つとも）。 */
  hints: readonly (string | undefined)[];
  /** 公開済みのヒントの数。 */
  shown: number;
  /** 嘘のヒントの index。GM の画面にだけ渡し、印を付ける。 */
  lie?: number | undefined;
  turnStartedLocalAt: number | null;
  /** 画面の時計（useNow）。バーはこの値から計算し、別の時計は持たない。 */
  now: number;
  /**
   * 高さを抑える（撮影の画面用）：まだ出ていないヒントの行を省き、入り切らなければ一覧の中だけを
   * スクロールさせて、新しいヒントを見せる。
   */
  compact?: boolean;
}

/** 目盛りの秒数（30、60、90、120）。ヒント 2〜5 がこの時刻に出る。 */
const MARKS = Array.from({ length: HINT_COUNT - 1 }, (_, i) => (i + 1) * HINT_INTERVAL_SEC);
const at = (sec: number) => `${(sec / HINT_TIMELINE_SEC) * 100}%`;

/**
 * 5 つのヒントの一覧。上に 1 本のバーを置き、30 秒ごとの目盛りで次のヒントが出る時刻を見せる
 * （全部出たらバーは消す）。まだ公開されていないヒントは薄く出し、GM には文言も添える。
 */
export function HintList({
  hints,
  shown,
  lie,
  turnStartedLocalAt,
  now,
  compact = false,
}: HintListProps) {
  const listRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const list = listRef.current;
    if (compact && list) list.scrollTop = list.scrollHeight;
  }, [compact, shown]);
  const progress = hintTimeline(turnStartedLocalAt, now);
  return (
    <div className={compact ? "sh-hint-area sh-hint-area--compact" : "sh-hint-area"}>
      {shown < HINT_COUNT && (
        <div className="sh-timeline">
          <span
            className="sh-bar"
            role="progressbar"
            aria-label={m.hint_timeline_label()}
            aria-valuemin={0}
            aria-valuemax={HINT_TIMELINE_SEC}
            aria-valuenow={Math.floor(progress * HINT_TIMELINE_SEC)}
          >
            <span className="sh-bar-fill" style={{ transform: `scaleX(${progress})` }} />
            {MARKS.slice(0, -1).map((sec) => (
              <span key={sec} className="sh-bar-tick" style={{ left: at(sec) }} />
            ))}
          </span>
          <span className="sh-timeline-labels" aria-hidden="true">
            {MARKS.map((sec) => (
              <span key={sec} style={{ left: at(sec) }}>
                {sec}
              </span>
            ))}
          </span>
        </div>
      )}
      {/* 公開されたヒントは、見ていなくても読み上げで知らせる */}
      <ol
        ref={listRef}
        className="sh-hints"
        aria-live="polite"
        aria-label={compact ? m.hints_heading() : undefined}
      >
        {Array.from({ length: compact ? shown : HINT_COUNT }, (_, i) => {
          const text = hints[i];
          const locked = i >= shown;
          return (
            // 公開された瞬間に作り直し、横から飛び込ませる
            <mo.li
              key={`${i}-${locked}`}
              className={locked ? "sh-hint sh-hint--locked" : "sh-hint"}
              // 番号だけの、まだ出ていないヒントは読み上げない
              aria-hidden={text === undefined ? true : undefined}
              initial={locked ? false : { opacity: 0, x: -24, scale: 0.9 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              transition={SPRING}
            >
              <mo.span
                className="sh-hint-no"
                initial={locked ? false : { rotate: -180, scale: 0.3 }}
                animate={{ rotate: 0, scale: 1 }}
                transition={{ ...SPRING, delay: 0.08 }}
              >
                {i + 1}
              </mo.span>
              {text !== undefined && (
                <span className={locked ? "sh-hint-preview" : undefined}>{text}</span>
              )}
              {i === lie && <span className="sh-hint-lie">{m.lie_badge()}</span>}
            </mo.li>
          );
        })}
      </ol>
    </div>
  );
}
