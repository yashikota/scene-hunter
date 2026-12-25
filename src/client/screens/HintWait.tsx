import { m } from "../paraglide/messages";
import { Screen } from "../ui/Screen";
import { TopBar } from "../ui/TopBar";
import { RoomBadge } from "../ui/RoomCode";

/** バーが 90 % 近くまで伸びるまでの秒数。AI の応答は数秒から 1 分以上までばらつくので、満タンにはしない。 */
const HINT_WAIT_EASE_SEC = 30;

/**
 * ヒントを作っている間の待ち（GM もプレイヤーも同じ）。経過に合わせて伸びるバーだけを出す。
 * ready のときは、ヒントができて GM の合図を待っていることを出す。
 */
export function HintWait({
  code,
  round,
  rounds,
  gm = false,
  ready = false,
}: {
  code: string;
  round: number;
  rounds: number;
  gm?: boolean | undefined;
  /** ヒントはできていて、GM の「探しに行く」を待っている（プレイヤーの画面）。 */
  ready?: boolean;
}) {
  return (
    <Screen>
      <TopBar
        left={m.round_label({ round, rounds })}
        right={gm ? <span className="sh-badge">{m.you_are_gm()}</span> : <RoomBadge code={code} />}
      />
      <div role="status" className="sh-center">
        {!ready && (
          <span className="sh-bar sh-bar--wide" aria-hidden="true">
            <span
              className="sh-bar-fill sh-fill-90"
              style={{ animationDuration: `${HINT_WAIT_EASE_SEC}s` }}
            />
          </span>
        )}
        <h1 className="sh-display" style={{ fontSize: 24, lineHeight: 1.4 }}>
          {ready ? m.hint_ready_wait() : m.hint_wait_title()}
        </h1>
        {ready && (
          <p className="sh-sub" style={{ margin: 0, fontSize: 13 }}>
            {m.hint_ready_wait_note()}
          </p>
        )}
        {!gm && (
          <p className="sh-sub" style={{ margin: 0, fontSize: 13, fontWeight: 800 }}>
            {m.lie_notice()}
          </p>
        )}
        {gm && (
          <p className="sh-sub" style={{ margin: 0, fontSize: 13 }}>
            {m.keep_screen_on()}
          </p>
        )}
      </div>
    </Screen>
  );
}
