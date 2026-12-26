import { localizedHints } from "../../shared/locales";
import { activeEligiblePids } from "../game/gmMachine";
import type { RoomActions } from "../game/roomActions";
import type { Room } from "../game/useRoom";
import type { RoomPhotos } from "../photo/useRoomPhotos";
import { Final } from "./Final";
import { ResultsPick, type ResultPhotoView } from "./ResultsPick";
import { ResultsReveal } from "./ResultsReveal";
import { ResultsWait } from "./ResultsWait";

/** 結果の画面が部屋から読むところ。 */
export type ResultsRoom = Pick<Room, "role" | "me" | "gmName" | "view" | "gm" | "locale"> & {
  actions: Pick<
    RoomActions,
    "pickToggle" | "tieToggle" | "confirmPicks" | "nextRound" | "backToLobby" | "leave"
  >;
};

/** 中間結果（写真を見る・選ぶ・得点と順位）と最終結果の画面を、役割と段階で選ぶ。 */
export function ResultsScreen({
  room,
  code,
  roomPhotos = null,
}: {
  room: ResultsRoom;
  code: string;
  roomPhotos?: RoomPhotos | null;
}) {
  const { view, actions, me, gmName } = room;
  const isGm = room.role === "gm";
  const others = view.players.filter((p) => p.pid !== view.gmPid);
  const labelOf = (pid: string) => others.find((p) => p.pid === pid)?.label ?? "";
  const photos: ResultPhotoView[] | null =
    view.results?.photos.map((p) => ({ ...p, label: labelOf(p.pid) })) ?? null;
  const gmPhotoUrl = view.results?.gmPhotoUrl || undefined;

  const lie = view.ranking?.lie;
  const lieText = lie && localizedHints([lie.text], lie.texts && [lie.texts], room.locale)[0];

  switch (view.phase) {
    case "picking":
      return isGm ? (
        <ResultsPick
          round={view.round}
          rounds={view.rounds}
          gmPhotoUrl={gmPhotoUrl}
          photos={photos}
          missing={
            // そのラウンドの対象者（プレイヤーのターンの前に入った人）のうち、通信が切れていない人だけ
            room.gm
              ? activeEligiblePids(room.gm.state)
                  .filter((pid) => !photos?.some((x) => x.pid === pid))
                  .map(labelOf)
              : []
          }
          picks={room.gm?.state.picks ?? []}
          ties={room.gm?.state.ties ?? []}
          onToggle={actions.pickToggle}
          onToggleTie={actions.tieToggle}
          onConfirm={actions.confirmPicks}
        />
      ) : (
        <ResultsWait
          code={code}
          round={view.round}
          rounds={view.rounds}
          gmName={gmName}
          gmPhotoUrl={gmPhotoUrl}
          photos={photos}
          mePid={me.pid}
        />
      );
    case "reveal":
      return (
        <ResultsReveal
          code={code}
          round={view.round}
          rounds={view.rounds}
          scores={view.ranking?.scores ?? []}
          totals={view.ranking?.totals ?? []}
          players={others}
          photoUrls={Object.fromEntries((view.results?.photos ?? []).map((p) => [p.pid, p.url]))}
          lie={lie && { index: lie.index, text: lieText ?? lie.text }}
          mePid={me.pid}
          isGm={isGm}
          onNext={actions.nextRound}
        />
      );
    default:
      return (
        <Final
          code={code}
          rounds={view.rounds}
          totals={view.final ?? []}
          players={others}
          mePid={me.pid}
          isGm={isGm}
          roomPhotos={roomPhotos}
          onBackToLobby={actions.backToLobby}
          onLeave={() => void actions.leave()}
        />
      );
  }
}
