import { m } from "../paraglide/messages";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Screen } from "../ui/Screen";
import { TopBar } from "../ui/TopBar";
import { HintList } from "./HintList";

export interface HintReadyGmProps {
  round: number;
  rounds: number;
  /** できた 5 つのヒント（まだプレイヤーには出していない）。 */
  hints: readonly string[];
  /** 嘘のヒントの index。 */
  lie?: number | undefined;
  /** GM が撮った（選んだ）お題の写真。再読み込みなどで手元に無いときは undefined。 */
  photoUrl?: string | undefined;
  onBegin(): void;
}

/**
 * ヒントができた後の GM の画面。ヒントを確かめ、みんなの準備ができたところで「探しに行く」を押すと
 * プレイヤーのターン（3 分）が始まる。
 */
export function HintReadyGm({ round, rounds, hints, lie, photoUrl, onBegin }: HintReadyGmProps) {
  return (
    <Screen>
      <TopBar
        left={m.round_label({ round, rounds })}
        right={<span className="sh-badge">{m.you_are_gm()}</span>}
      />
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <h1 className="sh-display" style={{ fontSize: 22 }}>
          {m.hint_ready_title()}
        </h1>
        <p className="sh-sub" style={{ margin: 0, fontSize: 13 }}>
          {m.hint_ready_gm_note()}
        </p>
      </div>
      {photoUrl && (
        <Card raised style={{ padding: 12 }}>
          <div
            style={{
              aspectRatio: "4 / 3",
              borderRadius: "var(--radius-sm)",
              border: "var(--border)",
              overflow: "hidden",
            }}
          >
            <img
              src={photoUrl}
              alt={m.topic_photo()}
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
            />
          </div>
        </Card>
      )}
      <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <h2 className="sh-display" style={{ fontSize: 17 }}>
          {m.hints_heading()}
        </h2>
        {/* まだ 1 つも公開していないので、5 つとも薄く文言を添えて出す */}
        <HintList hints={hints} lie={lie} shown={0} turnStartedLocalAt={null} now={0} />
      </section>
      <div className="sh-actions">
        <Button variant="primary" onClick={onBegin}>
          {m.begin_hunt_button()}
        </Button>
      </div>
    </Screen>
  );
}
