import { useEffect, useEffectEvent, useRef, useState } from "react";
import { MAX_RESUBMITS, RESUBMIT_PENALTY } from "../../shared/scoring";
import { objectUrl } from "../photo/objectUrl";
import { useCamera } from "../photo/useCamera";
import { m } from "../paraglide/messages";
import { Button } from "../ui/Button";
import { CameraFrame } from "../ui/CameraFrame";
import { Screen } from "../ui/Screen";
import { TopBar } from "../ui/TopBar";
import { RoomBadge } from "../ui/RoomCode";
import { useNow } from "../ui/useNow";
import { useTurnBuzz } from "../ui/useTurnBuzz";
import { CameraBlocked } from "./CameraBlocked";
import { PlayerSubmitted } from "./PlayerSubmitted";
import { HintList } from "./HintList";
import { TurnClock } from "./TurnClock";
import { closingSec, FINAL_WARN_SEC, remainingSec } from "./turnTime";

export interface PlayerTurnProps {
  code: string;
  round: number;
  rounds: number;
  limitSec: number;
  turnStartedLocalAt: number | null;
  hints: readonly string[];
  /** イベントで自分の提出が確認できているか。 */
  submitted: boolean;
  /** GM が受け付けた、自分の出し直しの回数（無ければ 0）。 */
  resubmits?: number;
  /** 提出済みの人数と、提出する人の数（GM を除く）。 */
  submittedCount: number;
  playerCount: number;
  /** 全員が提出した後、ターンが締め切られる時刻（端末の時計）。決まっていなければ null。 */
  closingLocalAt?: number | null;
  /** GM が、自分を撮り直し中とみているか。 */
  redoing?: boolean;
  /** ほかに撮り直し中の人が居るか。 */
  othersRedoing?: boolean;
  /** 撮り直しを始めたか、やめたことを GM に知らせる（GM は撮り直し中の人を待つ）。 */
  onRedoing?: (active: boolean) => void;
  /** 撮った写真（encodeJpeg 済み）を出す。失敗は reject する。 */
  onShutter(blob: Blob): Promise<void>;
}

/** draft：撮って確認している写真（まだ何も送っていない）。送れたら lastUrl に移して null に戻す。 */
type Sent = {
  blob: Blob;
  url: string | undefined;
  status: "draft" | "sending" | "failed";
};

/**
 * プレイヤーのターン：ヒントを見ながらその場で撮り、確かめてから提出する（端末の写真は選べない）。
 * 提出するまでは撮り直せる。撮影の秒数は提出を押した時刻で数える（shutter をそこで送る）。
 * 提出したあとに送れなかったときは、同じ写真をもう一度送るだけにする。
 * 全員が提出すると CLOSING_GRACE_MS で締め切られるので、撮り直しを始めたら GM に知らせて待ってもらう。
 * 提出した後も、時間内なら MAX_RESUBMITS 回まで撮り直して出し直せる（1 回ごとに減点、秒数も出し直した時刻になる）。
 * ヒントが届いたときと、残り 30 秒になったときはバイブレーションで知らせる。
 */
export function PlayerTurn(props: PlayerTurnProps) {
  const { code, round, rounds, limitSec, turnStartedLocalAt, hints, onShutter } = props;
  const cam = useCamera();
  const now = useNow();
  const [sent, setSent] = useState<Sent | null>(null);
  /** 最後に送れた写真（提出後の画面に出す）。 */
  const [lastUrl, setLastUrl] = useState<string | undefined>(undefined);
  const [sentOnce, setSentOnce] = useState(false);
  /** 提出した後に、出し直すために撮り直している。 */
  const [retaking, setRetaking] = useState(false);
  const [capturing, setCapturing] = useState(false);
  /** 連打で shutter が二重に走らないよう、state の反映を待たずに止める。 */
  const inFlight = useRef(false);
  const capturingRef = useRef(false);
  /** 作った写真の URL。前の提出の写真を出し続けるため、画面を離れるときにまとめて片付ける。 */
  const urls = useRef<string[]>([]);
  const blockedBy = cam.state === "denied" || cam.state === "unavailable" ? cam.state : null;
  const remaining = remainingSec(turnStartedLocalAt, limitSec, now);
  const resubmitsLeft = Math.max(0, MAX_RESUBMITS - (props.resubmits ?? 0));

  const { redoing = false, onRedoing } = props;
  const hasSubmitted = sentOnce || props.submitted;
  const tellRedoing = useEffectEvent((active: boolean) => onRedoing?.(active));
  // 撮り直しの始まりとやめたことに加え、再読み込みで撮り直しの画面が消えたときも、GM の見ている状態を手元に合わせる
  useEffect(() => {
    if (hasSubmitted && retaking !== redoing) tellRedoing(retaking);
  }, [hasSubmitted, retaking, redoing]);

  useTurnBuzz(hints.length, remaining, FINAL_WARN_SEC);

  useEffect(
    () => () => {
      for (const url of urls.current) URL.revokeObjectURL(url);
    },
    [],
  );

  const deliver = async (blob: Blob, url: string | undefined) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSent({ blob, url, status: "sending" });
    try {
      await onShutter(blob);
      setLastUrl(url);
      setSentOnce(true);
      setSent(null);
      setRetaking(false);
    } catch {
      setSent({ blob, url, status: "failed" });
    } finally {
      inFlight.current = false;
    }
  };

  const shoot = async () => {
    if (inFlight.current || capturingRef.current) return;
    capturingRef.current = true;
    setCapturing(true);
    try {
      const blob = await cam.capture();
      const url = objectUrl(blob);
      if (url) urls.current.push(url);
      setSent({ blob, url, status: "draft" });
    } catch {
      // 撮影に失敗したら、止めていないカメラのまま押し直せる。
    } finally {
      capturingRef.current = false;
      setCapturing(false);
    }
  };

  const retake = () => {
    // 送っていない写真は、もう使わないので片付ける。
    const url = sent?.url;
    if (url) {
      URL.revokeObjectURL(url);
      urls.current = urls.current.filter((u) => u !== url);
    }
    setSent(null);
    cam.retry();
  };

  const startResubmit = () => {
    setRetaking(true);
    setSent(null);
    cam.retry();
  };

  const cancelResubmit = () => {
    setRetaking(false);
    setSent(null);
  };

  const mine = hasSubmitted && !retaking && sent === null;
  if (mine) {
    return (
      <PlayerSubmitted
        round={round}
        rounds={rounds}
        startedAt={turnStartedLocalAt}
        limitSec={limitSec}
        photoUrl={lastUrl}
        submitted={props.submittedCount}
        total={props.playerCount}
        hints={hints}
        resubmitsLeft={resubmitsLeft}
        penalty={RESUBMIT_PENALTY}
        closingIn={closingSec(props.closingLocalAt ?? null, now)}
        othersRedoing={props.othersRedoing ?? false}
        onResubmit={resubmitsLeft > 0 && remaining > 0 ? startResubmit : undefined}
      />
    );
  }

  if (sent && sent.status !== "draft") {
    return (
      <Screen title={m.round_label({ round, rounds })}>
        <TopBar
          left={m.round_label({ round, rounds })}
          right={<TurnClock remaining={remaining} size={24} />}
        />
        <CameraFrame>{sent.url && <img src={sent.url} alt={m.your_photo()} />}</CameraFrame>
        {sent.status === "failed" ? (
          <>
            <p role="alert" className="sh-error">
              {m.send_failed()}
            </p>
            <Button variant="primary" onClick={() => void deliver(sent.blob, sent.url)}>
              {m.resend_button()}
            </Button>
            {retaking && <Button onClick={cancelResubmit}>{m.keep_previous_photo()}</Button>}
          </>
        ) : (
          <p
            role="status"
            className="sh-sub"
            style={{ margin: 0, textAlign: "center", fontWeight: 800 }}
          >
            {m.sending_photo()}
          </p>
        )}
      </Screen>
    );
  }

  return (
    <>
      <div hidden={blockedBy !== null}>
        <Screen className="sh-screen--fit" title={m.round_label({ round, rounds })}>
          <TopBar
            left={m.round_label({ round, rounds })}
            center={<TurnClock remaining={remaining} size={34} />}
            right={<RoomBadge code={code} />}
          />
          {retaking && (
            <section className="sh-redo" aria-label={m.redo_title()}>
              {lastUrl && <img src={lastUrl} alt={m.current_photo()} />}
              <p>
                <strong>{m.redo_title()}</strong>
                <span>{m.redo_note()}</span>
              </p>
              <Button variant="quiet" onClick={cancelResubmit}>
                {m.cancel_retake()}
              </Button>
            </section>
          )}
          <HintList
            hints={hints}
            shown={hints.length}
            turnStartedLocalAt={turnStartedLocalAt}
            now={now}
            compact
          />
          <CameraFrame videoRef={cam.videoRef}>
            {sent
              ? sent.url && <img src={sent.url} alt={m.your_photo()} />
              : cam.state === "starting" && (
                  <span style={{ fontSize: 14 }}>{m.camera_starting()}</span>
                )}
          </CameraFrame>
          {sent ? (
            <div className="sh-row">
              <Button onClick={retake}>{m.retake()}</Button>
              <Button
                variant="primary"
                disabled={remaining === 0}
                onClick={() => void deliver(sent.blob, sent.url)}
              >
                {retaking ? m.replace_photo({ penalty: RESUBMIT_PENALTY }) : m.submit_photo()}
              </Button>
            </div>
          ) : (
            <Button
              variant="primary"
              disabled={capturing || cam.state !== "ready" || remaining === 0}
              onClick={() => void shoot()}
            >
              {m.shutter_button()}
            </Button>
          )}
        </Screen>
      </div>
      {blockedBy !== null && <CameraBlocked reason={blockedBy} onRetry={cam.retry} />}
    </>
  );
}
