import { useId } from "react";
import { pickRanks } from "../../shared/scoring";
import { m } from "../paraglide/messages";
import { Button } from "../ui/Button";
import { Screen } from "../ui/Screen";
import { TopBar } from "../ui/TopBar";
import { Collecting, Thumb, TopicCard } from "./ResultsParts";

const MAX_PICKS = 3;

export interface ResultPhotoView {
  pid: string;
  label: string;
  url: string;
  valid: boolean;
}

export interface ResultsPickProps {
  round: number;
  rounds: number;
  gmPhotoUrl?: string | undefined;
  /** 写真の確認が終わるまでは null。 */
  photos: readonly ResultPhotoView[] | null;
  /** 出さなかった人の名前。 */
  missing: readonly string[];
  /** タップした順。 */
  picks: readonly string[];
  /** picks のうち、1 つ前に選んだ人と同点にした人。 */
  ties: readonly string[];
  onToggle(pid: string): void;
  onToggleTie(pid: string): void;
  onConfirm(): void;
}

/** 決められる枚数：有効な写真が 3 枚に満たなければ、その枚数（0 枚でもよい）。 */
const picksNeeded = (photos: readonly ResultPhotoView[]): number =>
  Math.min(MAX_PICKS, photos.filter((p) => p.valid).length);

/**
 * 中間結果（GM）：お題に近い順に最大 3 枚を選ぶ。選ぶのは必須ではなく、
 * 当たりが無ければ 1 枚も選ばずに「全員ハズレ」で結果へ進める（1〜2 枚だけ選んでもよい）。
 */
export function ResultsPick({
  round,
  rounds,
  gmPhotoUrl,
  photos,
  missing,
  picks,
  ties,
  onToggle,
  onToggleTie,
  onConfirm,
}: ResultsPickProps) {
  // 誰も出さなかったラウンドは選ぶものが無いので、選ぶ説明の代わりにエラーを出して結果へ進ませる。
  const none = photos !== null && photos.length === 0;
  const nameId = useId();
  const ranks = pickRanks(picks, ties);
  return (
    <Screen>
      <TopBar
        left={m.round_label({ round, rounds })}
        right={<span className="sh-badge">{m.you_are_gm()}</span>}
      />
      {none ? (
        <>
          <h1 className="sh-sr-only">{m.results_pick_title()}</h1>
          <p role="alert" className="sh-error">
            {m.no_submissions()}
          </p>
        </>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <h1 className="sh-display" style={{ fontSize: 22 }}>
            {m.results_pick_title()}
          </h1>
          <p className="sh-sub" style={{ margin: 0, fontSize: 13 }}>
            {m.results_pick_hint()}
          </p>
        </div>
      )}
      <TopicCard url={gmPhotoUrl} />
      {photos === null ? (
        <Collecting text={m.results_checking()} />
      ) : (
        <ul
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
            gap: 10,
            margin: 0,
            padding: 0,
            listStyle: "none",
          }}
        >
          {photos.map((p) => {
            const order = picks.indexOf(p.pid);
            const rank = ranks[order];
            const picked = rank !== undefined;
            // 2 枚目からは、1 つ前に選んだ写真と同点にできる
            const above = ranks[order - 1];
            return (
              <li key={p.pid} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <button
                  type="button"
                  disabled={!p.valid}
                  aria-pressed={picked}
                  onClick={() => onToggle(p.pid)}
                  style={{
                    position: "relative",
                    width: "100%",
                    padding: 0,
                    background: "var(--color-surface)",
                    border: picked ? "3px solid var(--color-ink)" : "var(--border)",
                    borderRadius: 12,
                    boxShadow: picked
                      ? `3px 3px 0 ${rank === 1 ? "var(--color-accent)" : "var(--color-timer)"}`
                      : "none",
                    display: "flex",
                    flexDirection: "column",
                    overflow: "hidden",
                    cursor: p.valid ? "pointer" : "not-allowed",
                    fontFamily: "inherit",
                    color: "var(--color-ink)",
                  }}
                >
                  <Thumb url={p.url} height={100} dim={!p.valid} />
                  <span
                    id={`${nameId}-${p.pid}`}
                    style={{
                      padding: 6,
                      fontSize: 13,
                      fontWeight: picked ? 800 : 500,
                      overflowWrap: "anywhere",
                    }}
                  >
                    {p.label}
                    {!p.valid && <span className="sh-sub"> {m.photo_invalid()}</span>}
                  </span>
                  {picked && (
                    <span
                      className="sh-display"
                      style={{
                        position: "absolute",
                        top: 6,
                        left: 6,
                        width: 28,
                        height: 28,
                        borderRadius: "50%",
                        background: rank === 1 ? "var(--color-accent)" : "var(--color-timer)",
                        color: rank === 1 ? "var(--color-ink)" : "#fff",
                        border: "var(--border)",
                        fontSize: 14,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <span aria-hidden="true">{rank}</span>
                      <span className="sh-sr-only">{m.rank_label({ rank })}</span>
                    </span>
                  )}
                </button>
                {picked && above !== undefined && (
                  <button
                    type="button"
                    className="sh-tie"
                    aria-pressed={ties.includes(p.pid)}
                    aria-describedby={`${nameId}-${p.pid}`}
                    onClick={() => onToggleTie(p.pid)}
                  >
                    {m.pick_tie({ rank: above })}
                  </button>
                )}
              </li>
            );
          })}
          {missing.map((name) => (
            <li
              key={name}
              className="sh-sub sh-pre"
              style={{
                border: "2px dashed var(--color-sub)",
                borderRadius: 12,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                textAlign: "center",
                fontSize: 12,
                padding: 6,
                overflowWrap: "anywhere",
              }}
            >
              <b>{name}</b>
              {m.not_submitted()}
            </li>
          ))}
        </ul>
      )}
      <div className="sh-actions">
        <Button variant="primary" disabled={photos === null} onClick={onConfirm}>
          {picks.length > 0
            ? m.pick_count_confirm({ count: picks.length })
            : none || (photos !== null && picksNeeded(photos) === 0)
              ? m.to_results_button()
              : m.pick_none_confirm()}
        </Button>
      </div>
    </Screen>
  );
}
