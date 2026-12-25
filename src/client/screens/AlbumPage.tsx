import { useEffect, useState } from "react";
import type { AlbumPage as Page } from "../../shared/album";
import { m } from "../paraglide/messages";
import type { Album } from "../photo/album";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { formatDate } from "../ui/format";
import { Screen } from "../ui/Screen";
import { TopBar } from "../ui/TopBar";
import { Collecting, Thumb, TopicCard } from "./ResultsParts";
import { SavePhotosButton } from "./SavePhotos";

type State = { kind: "loading" } | { kind: "failed" } | { kind: "ready"; page: Page | null };

/** 公開された写真のページ（/a/{id}）。部屋に入っていない人も、リンクから見て保存できる。 */
export function AlbumPage({
  id,
  load,
  onTop,
}: {
  id: string;
  /** 無い、または期限が切れたページなら null。 */
  load(id: string): Promise<Page | null>;
  onTop(): void;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let stopped = false;
    setState({ kind: "loading" });
    load(id)
      .then((page) => !stopped && setState({ kind: "ready", page }))
      .catch((e: unknown) => {
        console.error("写真のページを読み込めなかった", e);
        if (!stopped) setState({ kind: "failed" });
      });
    return () => {
      stopped = true;
    };
  }, [id, load, attempt]);

  const page = state.kind === "ready" ? state.page : null;
  return (
    <Screen>
      <meta name="robots" content="noindex" />
      <TopBar />
      <h1 className="sh-display" style={{ fontSize: 24 }}>
        {m.results_wait_title()}
      </h1>
      {state.kind === "loading" && <Collecting text={m.album_loading()} />}
      {state.kind === "failed" && (
        <>
          <p role="alert" className="sh-error">
            {m.error_failed()}
          </p>
          <Button onClick={() => setAttempt((n) => n + 1)}>{m.hint_retry()}</Button>
        </>
      )}
      {state.kind === "ready" && !page && <p role="status">{m.album_gone()}</p>}
      {page && (
        <>
          <p className="sh-sub" style={{ margin: 0, fontSize: 13 }}>
            {m.album_expires({ date: formatDate(page.expiresAt) })}
          </p>
          <SavePhotosButton photos={{ album: toAlbum(id, page) }} name={id.slice(0, 6)} onPage />
          {page.rounds.map((r) => (
            <Round key={r.round} round={r} rounds={page.rounds.length} />
          ))}
        </>
      )}
      <Button variant="quiet" onClick={onTop}>
        {m.back_to_top()}
      </Button>
    </Screen>
  );
}

const toAlbum = (id: string, page: Page): Album => ({
  gameId: id,
  rounds: page.rounds.map((r) => ({
    round: r.round,
    topicUrl: r.topicUrl ?? "",
    photos: r.photos.map((p) => ({ label: p.name, url: p.url, rank: p.rank, mine: false })),
  })),
});

function Round({ round: r, rounds }: { round: Page["rounds"][number]; rounds: number }) {
  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <h2 className="sh-display" style={{ fontSize: 17 }}>
        {m.round_label({ round: r.round, rounds: Math.max(rounds, r.round) })}
      </h2>
      {r.topicUrl !== null && <TopicCard url={r.topicUrl} />}
      <ul className="sh-album">
        {r.photos.map((p) => (
          <li key={p.url}>
            <Card style={{ padding: 6, display: "flex", flexDirection: "column", gap: 6 }}>
              <Thumb url={p.url} height={120} />
              <span style={{ fontSize: 14, overflowWrap: "anywhere" }}>
                {p.rank !== null && <strong>{m.rank_label({ rank: p.rank })} </strong>}
                {p.name}
              </span>
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}
