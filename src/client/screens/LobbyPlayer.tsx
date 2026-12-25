import { m } from "../paraglide/messages";
import type { RoomPhotos } from "../photo/useRoomPhotos";
import { LeaveButton } from "./LeaveButton";
import { Card } from "../ui/Card";
import { Screen } from "../ui/Screen";
import { TopBar } from "../ui/TopBar";
import { RoomBadge } from "../ui/RoomCode";
import { LobbyLanguage, PlayerTiles, type LobbyLanguageProps, type LobbyMember } from "./LobbyGm";
import { SavePhotosButton } from "./SavePhotos";
import { RulesButton } from "./Rules";
import type { HostRole } from "../../shared/cert";

export interface LobbyPlayerProps {
  code: string;
  /** name は自分で付けた名前（名前を変えるシートに入れておく）。 */
  me: LobbyMember & { name: string };
  gmName: string;
  hostRole?: HostRole | undefined;
  players: readonly LobbyMember[];
  rounds: number;
  limitSec: number;
  onLeave(): void;
  /** 自分の名前を変える。 */
  onRename(name: string): Promise<void>;
  /** 自分の画面の言語と、その切り替え。 */
  language?: LobbyLanguageProps;
  /** 直前のゲームの写真（最終結果の画面で保存しそびれた人のため）。 */
  roomPhotos?: RoomPhotos | null;
}

export function LobbyPlayer({
  code,
  me,
  gmName,
  hostRole,
  players,
  rounds,
  limitSec,
  onLeave,
  onRename,
  language,
  roomPhotos = null,
}: LobbyPlayerProps) {
  return (
    <Screen>
      <TopBar right={<RoomBadge code={code} />} />

      <Card
        raised
        style={{
          padding: "22px 18px",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 10,
          textAlign: "center",
        }}
      >
        <h1 className="sh-display sh-pre" style={{ fontSize: 22, lineHeight: 1.4 }}>
          {m.waiting_for_gm()}
        </h1>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "center",
            gap: 8,
            marginTop: 4,
          }}
        >
          <span className="sh-chip">{m.rounds_chip({ count: rounds })}</span>
          <span className="sh-chip">
            {limitSec % 60 === 0
              ? m.minutes({ count: limitSec / 60 })
              : m.seconds({ count: limitSec })}
          </span>
        </div>
      </Card>

      <PlayerTiles
        gmName={gmName}
        hostRole={hostRole}
        players={players}
        meId={me.pid}
        self={{ name: me.name, onRename }}
      />

      {language && <LobbyLanguage {...language} />}

      <div className="sh-actions">
        <SavePhotosButton photos={roomPhotos} name={code} />
        <div className="sh-row sh-row--even">
          <RulesButton rounds={rounds} limitSec={limitSec} />
          <LeaveButton onLeave={onLeave} />
        </div>
      </div>
    </Screen>
  );
}
