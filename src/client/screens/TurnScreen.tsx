import { useEffect, useRef, useState } from "react";
import { localizedHints } from "../../shared/locales";
import type { Room } from "../game/useRoom";
import { GmTurn } from "./GmTurn";
import { GmTurnPlayer } from "./GmTurnPlayer";
import { HintError } from "./HintError";
import { HintReadyGm } from "./HintReadyGm";
import { HintWait } from "./HintWait";
import { PlayerTurn } from "./PlayerTurn";
import { PlayerTurnGm } from "./PlayerTurnGm";

/** GM のターンからプレイヤーのターンまでの画面を、役割と段階で選ぶ。 */
export function TurnScreen({ room, code }: { room: Room; code: string }) {
  const { view, actions, me, gmName } = room;
  const isGm = room.role === "gm";
  const [gmPhotoUrl, setGmPhotoUrl] = useState<string>();
  const urlRef = useRef<string | undefined>(undefined);
  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  const common = { round: view.round, rounds: view.rounds };
  const others = view.players.filter((p) => p.pid !== view.gmPid);
  // 「2 / 3 人」の数：提出した人と、つながっている人（通信が切れたらしい人は待たない）。
  const counted = others.filter((p) => (!p.away && !p.left) || view.submitted.includes(p.pid));
  // ヒントは自分の画面の言語で出す（その言語で作っていなければ、ゲームの言語一覧の先頭の言語）。
  const gmHints = room.gm
    ? localizedHints(room.gm.state.hints, room.gm.state.hintTexts, room.locale)
    : null;
  const viewHints = localizedHints(view.hints, view.hintTexts, room.locale);

  switch (view.phase) {
    case "gmTurn":
      return isGm ? (
        <GmTurn
          {...common}
          onPhoto={async (blob) => {
            // プレイヤーのターンの間、GM の画面に出すお題の写真をこの端末に持っておく。
            if (urlRef.current) URL.revokeObjectURL(urlRef.current);
            urlRef.current = URL.createObjectURL(blob);
            setGmPhotoUrl(urlRef.current);
            await actions.shutter(blob);
          }}
        />
      ) : (
        <GmTurnPlayer
          {...common}
          code={code}
          gmName={gmName}
          me={
            view.players.find((p) => p.pid === me.pid) ?? { label: me.label, total: 0, rank: null }
          }
        />
      );
    case "hinting":
      return <HintWait {...common} code={code} gm={isGm} />;
    case "hintError":
      return isGm ? (
        <HintError
          {...common}
          onRetry={actions.retryHints}
          onDissolve={() => void actions.dissolve()}
        />
      ) : (
        <HintWait {...common} code={code} />
      );
    case "hintReady":
      return isGm ? (
        <HintReadyGm
          {...common}
          hints={gmHints ?? []}
          lie={room.gm?.state.lie}
          photoUrl={gmPhotoUrl}
          onBegin={actions.beginHunt}
        />
      ) : (
        <HintWait {...common} code={code} ready />
      );
    default:
      return isGm ? (
        <PlayerTurnGm
          {...common}
          limitSec={view.limitSec}
          turnStartedLocalAt={view.turnStartedLocalAt}
          hints={gmHints ?? viewHints}
          lie={room.gm?.state.lie}
          shown={view.hints.length}
          photoUrl={gmPhotoUrl}
          players={others}
          submitted={view.submitted}
          redoing={view.redoing}
          closingLocalAt={view.closingLocalAt}
        />
      ) : (
        <PlayerTurn
          key={view.round}
          {...common}
          code={code}
          limitSec={view.limitSec}
          turnStartedLocalAt={view.turnStartedLocalAt}
          hints={viewHints}
          submitted={view.submitted.includes(me.pid)}
          resubmits={view.resubmits[me.pid] ?? 0}
          submittedCount={counted.filter((p) => view.submitted.includes(p.pid)).length}
          playerCount={counted.length}
          closingLocalAt={view.closingLocalAt}
          redoing={view.redoing.includes(me.pid)}
          othersRedoing={counted.some((p) => p.pid !== me.pid && view.redoing.includes(p.pid))}
          onShutter={actions.shutter}
          onRedoing={actions.setRedoing}
        />
      );
  }
}
