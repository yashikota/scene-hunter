import * as mo from "motion/react-m";
import { m } from "../paraglide/messages";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Icon, ICON } from "../ui/Icon";
import { Screen } from "../ui/Screen";
import { TopBar } from "../ui/TopBar";
import { useNow } from "../ui/useNow";
import { HintList } from "./HintList";
import { TurnClock } from "./TurnClock";
import { remainingSec } from "./turnTime";

export interface PlayerSubmittedProps {
  round: number;
  rounds: number;
  startedAt: number | null;
  limitSec: number;
  /** 自分が撮った写真（この端末で撮ったときだけ）。 */
  photoUrl?: string | undefined;
  submitted: number;
  total: number;
  /** 公開済みのヒント。提出した後も読み返せるように出す。 */
  hints?: readonly string[] | undefined;
  /** あと何回出し直せるか。 */
  resubmitsLeft?: number | undefined;
  /** 出し直し 1 回あたりの減点。 */
  penalty?: number | undefined;
  /** 出し直す（撮り直す）。出し直せないとき（回数切れ、時間切れ）は undefined。 */
  onResubmit?: (() => void) | undefined;
}

/**
 * 提出した後の待ち。撮影までの秒数は GM が選び終わるまで秘密なので、ここには出さない。
 * ヒントは引き続き読めて、時間内なら減点ありで出し直せる。
 */
export function PlayerSubmitted({
  round,
  rounds,
  startedAt,
  limitSec,
  photoUrl,
  submitted,
  total,
  hints = [],
  resubmitsLeft = 0,
  penalty = 0,
  onResubmit,
}: PlayerSubmittedProps) {
  const now = useNow();
  const remaining = remainingSec(startedAt, limitSec, now);
  return (
    <Screen>
      <TopBar
        left={m.round_label({ round, rounds })}
        right={<TurnClock remaining={remaining} size={24} />}
      />
      <div role="status" style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <mo.span
          className="sh-icon-tile"
          aria-hidden="true"
          initial={{ scale: 0, rotate: -120 }}
          animate={{ scale: 1, rotate: 0 }}
          transition={{ type: "spring", stiffness: 400, damping: 14 }}
          style={{
            width: 48,
            height: 48,
            borderRadius: 14,
            background: "var(--color-accent)",
          }}
        >
          <Icon d={ICON.check} size={28} />
        </mo.span>
        <h1 className="sh-display" style={{ fontSize: 24 }}>
          {m.sent_title()}
        </h1>
      </div>
      <mo.div
        initial={{ y: -40, rotate: -8, opacity: 0 }}
        animate={{ y: 0, rotate: -1.5, opacity: 1 }}
        transition={{ type: "spring", stiffness: 260, damping: 15, delay: 0.1 }}
      >
        <Card raised style={{ display: "flex", flexDirection: "column", gap: 10, padding: 12 }}>
          <div
            style={{
              aspectRatio: "4 / 3",
              borderRadius: "var(--radius-sm)",
              border: "var(--border)",
              background: "var(--color-bg)",
              overflow: "hidden",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {photoUrl ? (
              <img
                src={photoUrl}
                alt={m.your_photo()}
                style={{ width: "100%", height: "100%", objectFit: "cover" }}
              />
            ) : (
              <span className="sh-sub" style={{ fontSize: 13 }}>
                {m.your_photo()}
              </span>
            )}
          </div>
        </Card>
      </mo.div>
      {onResubmit && (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <Button onClick={onResubmit}>{m.resubmit_button({ penalty })}</Button>
          <span className="sh-sub" style={{ fontSize: 12, textAlign: "center" }}>
            {m.resubmit_left({ count: resubmitsLeft })}
          </span>
        </div>
      )}
      <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <h2 className="sh-display" style={{ fontSize: 17 }}>
          {m.hints_heading()}
        </h2>
        <HintList hints={hints} shown={hints.length} turnStartedLocalAt={startedAt} now={now} />
      </section>
      <Card style={{ display: "flex", flexDirection: "column", gap: 8, padding: "12px 16px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 800 }}>
          <span>{m.everyone_submitted()}</span>
          <span>{m.people_ratio({ done: submitted, total })}</span>
        </div>
        <span
          className="sh-bar"
          role="progressbar"
          aria-label={m.everyone_submitted()}
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={submitted}
        >
          <span
            className="sh-bar-fill"
            style={{ transform: `scaleX(${total > 0 ? submitted / total : 0})` }}
          />
        </span>
      </Card>
    </Screen>
  );
}
