import { useId } from "react";
import * as mo from "motion/react-m";
import { m } from "../paraglide/messages";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Icon, ICON } from "../ui/Icon";
import { Screen } from "../ui/Screen";
import { TopBar } from "../ui/TopBar";
import { useNow } from "../ui/useNow";
import { HintList } from "./HintList";
import { ClosingNote } from "./ClosingNote";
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
  /** 全員が提出した後、締め切りまでの秒数。決まっていなければ null。 */
  closingIn?: number | null;
  /** ほかの人が撮り直し中で、その人を待っている。 */
  othersRedoing?: boolean;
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
  closingIn = null,
  othersRedoing = false,
  onResubmit,
}: PlayerSubmittedProps) {
  const noteId = useId();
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
      <ClosingNote seconds={closingIn} />
      <mo.div
        initial={{ y: -40, rotate: -8, opacity: 0 }}
        animate={{ y: 0, rotate: 0, opacity: 1 }}
        transition={{ type: "spring", stiffness: 260, damping: 15, delay: 0.1 }}
      >
        <Card raised style={{ display: "flex", flexDirection: "column", gap: 10, padding: 12 }}>
          <div
            style={{
              aspectRatio: "16 / 10",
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
          {onResubmit ? (
            <>
              <Button
                variant={closingIn === null ? "secondary" : "primary"}
                disabled={closingIn === 0}
                aria-describedby={noteId}
                onClick={onResubmit}
              >
                {m.resubmit_button()}
              </Button>
              <div id={noteId} className="sh-redo-terms">
                <p>
                  <strong>{m.resubmit_cost({ penalty })}</strong>
                  <strong>{m.resubmit_left({ count: resubmitsLeft })}</strong>
                </p>
                <p className="sh-sub">{m.resubmit_note()}</p>
              </div>
            </>
          ) : (
            resubmitsLeft === 0 && (
              <p className="sh-sub" style={{ margin: 0, fontSize: 13, textAlign: "center" }}>
                {m.resubmit_used_up()}
              </p>
            )
          )}
        </Card>
      </mo.div>
      <Card style={{ display: "flex", flexDirection: "column", gap: 8, padding: "12px 16px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 800 }}>
          <span>{m.everyone_submitted()}</span>
          <span>{m.people_ratio({ done: submitted, total })}</span>
        </div>
        <progress
          className="sh-progress"
          aria-label={m.everyone_submitted()}
          max={Math.max(total, 1)}
          value={submitted}
        />
        {othersRedoing && (
          <p role="status" className="sh-sub" style={{ margin: 0, fontSize: 13 }}>
            {m.waiting_redo()}
          </p>
        )}
      </Card>
      <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <h2 className="sh-display" style={{ fontSize: 17 }}>
          {m.hints_heading()}
        </h2>
        <HintList
          hints={hints}
          shown={hints.length}
          turnStartedLocalAt={startedAt}
          now={now}
          compact
        />
      </section>
    </Screen>
  );
}
