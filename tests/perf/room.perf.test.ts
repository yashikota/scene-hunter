import { CLOSING_GRACE_MS } from "../../src/shared/scoring";
import { appendFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { createPresigner, photoKey } from "../../src/server/presign";
import { LoadRoom, ROOM, type Traffic } from "./loadRoom";

// 大人数の部屋の負荷テスト（pnpm perf）。本物の GmEngine と PlayerEngine と @moq/net を、メモリの Relay で実時間につなぎ、
// 全員が同時に入る → ゲームを始める → 全員が同時に出す → 写真の一覧 → 最終結果、を 1 ゲーム通す。
// 段階ごとに、全員の画面が揃うまでの時間、Relay から 1 人に届いたバイト数、GM のスナップショットの大きさを測り、
// 上限（BUDGET）を超えたら落とす。人数は SH_PERF_PLAYERS（既定 100）。結果は表にして出す（SH_PERF_REPORT か GitHub Actions のまとめにも書く）。
// 1 つのプロセスに全員が同居するので、時間は本番の 1 台より長めに出る。時間の上限は余裕を持たせ、
// バイト数とスナップショットの大きさ（実行ごとにほぼ変わらない）で細かく見張る。

const PLAYERS = Number(process.env.SH_PERF_PLAYERS || 100);
if (!Number.isInteger(PLAYERS) || PLAYERS < 2) throw new RangeError(`SH_PERF_PLAYERS: ${PLAYERS}`);
/** 100 人のときの上限。人数を変えたときは人数に比例させる。直す前（変化のたびに全員の一覧を配っていた）は、
 * 入室で 1 人に 1.4 MiB、提出で 3.2 MiB 届いていた。 */
const scale = PLAYERS / 100;
const BUDGET = {
  /** 段階ごとの、全員の画面が揃うまでのミリ秒（1 つのプロセスに全員がいるので、入室は人数の 2 乗で重くなる）。 */
  ms: 60_000 * Math.max(1, scale) ** 2,
  /** GM のスナップショット本体の最大のバイト数。 */
  snapshotBytes: 128 * 1024 * scale,
  /** 段階ごとの、Relay から 1 人のプレイヤーに届いたバイト数の最大。 */
  downPerPlayer: 256 * 1024 * scale,
} as const;

interface Row {
  phase: string;
  ms: number;
  snapshotBytes: number;
  maxDown: number;
  gmDown: number;
  gmUp: number;
}
const rows: Row[] = [];

const presigner = createPresigner({
  accountId: "0123456789abcdef0123456789abcdef",
  bucket: "scene-hunter-photos",
  accessKeyId: "0123456789abcdef0123456789abcdef",
  secretAccessKey: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
});

const sum = (t: Traffic | undefined) => t ?? { down: 0, up: 0 };

describe(`負荷：${PLAYERS} 人の部屋`, () => {
  const room = new LoadRoom();
  let pids: string[] = [];

  /** 段階を 1 つ測る：act の後、done が成り立つまでの時間と、その間のやり取りを記録する。 */
  async function phase(name: string, act: () => void | Promise<void>, done: () => boolean) {
    room.resetTraffic();
    await act();
    const ms = await room.until(done, name, BUDGET.ms);
    // 遅れて届く分（スナップショットの定期送信など）も少し待ってから数える
    await new Promise((r) => setTimeout(r, 200));
    const maxDown = Math.max(0, ...pids.map((pid) => sum(room.traffic.get(pid)).down));
    const gm = sum(room.traffic.get("gm"));
    const row = {
      phase: name,
      ms,
      snapshotBytes: room.snapshotBytes(),
      maxDown,
      gmDown: gm.down,
      gmUp: gm.up,
    };
    rows.push(row);
    expect(row.snapshotBytes, `${name}：スナップショット`).toBeLessThanOrEqual(
      BUDGET.snapshotBytes,
    );
    expect(row.maxDown, `${name}：1 人に届いたバイト数`).toBeLessThanOrEqual(BUDGET.downPerPlayer);
    expect([...room.everAway], `${name}：GM が away にした人（ping の処理が遅れた）`).toEqual([]);
  }

  const everyone = (ok: (pid: string) => boolean) => pids.every(ok);
  const view = (pid: string) => {
    const p = room.players.get(pid);
    if (!p) throw new Error(`${pid} の端末が無い`);
    return p.view;
  };

  afterAll(() => {
    room.close();
    const kb = (n: number) => `${(n / 1024).toFixed(1)} KiB`;
    const table = [
      `負荷テスト：${PLAYERS} 人`,
      "| 段階 | 揃うまで | スナップショット | 1 人に届いた最大 | GM が受けた | GM が送った |",
      "| --- | ---: | ---: | ---: | ---: | ---: |",
      ...rows.map(
        (r) =>
          `| ${r.phase} | ${r.ms} ms | ${kb(r.snapshotBytes)} | ${kb(r.maxDown)} | ${kb(r.gmDown)} | ${kb(r.gmUp)} |`,
      ),
    ].join("\n");
    // テストの console は表に出ないことがあるので、標準エラーに書く。GitHub Actions ではジョブのまとめにも足す
    process.stderr.write(`${table}\n`);
    const report = process.env.SH_PERF_REPORT ?? process.env.GITHUB_STEP_SUMMARY;
    if (report) appendFileSync(report, `${table}\n\n`);
  });

  it("全員が同時に入り、全員の一覧に全員が載る", { timeout: 300_000 }, async () => {
    pids = await room.setup(PLAYERS);
    await phase(
      "入室",
      () => {
        for (const pid of pids) room.join(pid);
      },
      () =>
        Object.keys(room.gm.state.players).length === PLAYERS &&
        everyone((pid) => view(pid).phase === "lobby" && view(pid).players.length === PLAYERS),
    );
  });

  it("ゲームを始め、全員が撮影のターンに入る", { timeout: 300_000 }, async () => {
    await phase(
      "開始",
      () => room.gm.dispatch({ type: "start", gameId: "g1", locales: ["ja", "en", "ko", "fr"] }),
      () => everyone((pid) => view(pid).phase === "gmTurn"),
    );
    const gameId = room.gm.state.gameId ?? "";
    await phase(
      "ヒント",
      () => {
        room.gm.dispatch({
          type: "gmPhotoUploaded",
          key: photoKey({ code: ROOM, gameId, round: 1, pid: "gm", rand: "0".repeat(16) }),
        });
        const hints = ["赤い屋根", "木が 3 本", "右に看板", "空が見える", "白い車"];
        room.gm.dispatch({
          type: "hintsReady",
          hints,
          texts: hints.map((h) => ({ ja: h, en: h, ko: h, fr: h })),
          at: Date.now(),
        });
        room.gm.dispatch({ type: "beginHunt", at: Date.now() });
      },
      () => everyone((pid) => view(pid).phase === "playerTurn" && view(pid).hints.length > 0),
    );
  });

  it("全員が同時に写真を出し、GM が全員分を受け取る", { timeout: 300_000 }, async () => {
    const gameId = room.gm.state.gameId ?? "";
    await phase(
      "提出",
      () => {
        for (const pid of pids) {
          const p = room.players.get(pid);
          const key = photoKey({ code: ROOM, gameId, round: 1, pid, rand: "1".repeat(16) });
          p?.send({ type: "shutter", round: 1, hash: "f".repeat(64) });
          p?.send({ type: "submit", round: 1, key });
        }
      },
      () =>
        Object.keys(room.gm.state.submissions).length === PLAYERS &&
        everyone((pid) => view(pid).submitted.length === PLAYERS),
    );
    // 締め切りの猶予（CLOSING_GRACE_MS）は決まった待ち時間なので、段階の時間には入れない
    await room.until(
      () => room.gm.state.phase === "picking" && everyone((pid) => view(pid).phase === "picking"),
      "締め切り",
      CLOSING_GRACE_MS + BUDGET.ms,
    );
  });

  it("全員分の写真の一覧を配り、選んで最終結果まで進む", { timeout: 300_000 }, async () => {
    const gameId = room.gm.state.gameId ?? "";
    // 本番と同じ形の、署名付きの R2 の URL（長さが本番と同じになる）
    const photos = await Promise.all(
      pids.map(async (pid) => ({
        pid,
        url: await presigner.get(
          photoKey({ code: ROOM, gameId, round: 1, pid, rand: "1".repeat(16) }),
        ),
      })),
    );
    await phase(
      "写真の一覧",
      () => {
        for (const pid of pids) room.gm.dispatch({ type: "photoChecked", pid, valid: true });
        room.gm.dispatch({ type: "resultsReady", gmPhotoUrl: photos[0]?.url ?? "", photos });
      },
      () => everyone((pid) => view(pid).results?.photos.length === PLAYERS),
    );
    await phase(
      "発表",
      () => {
        for (const pid of pids.slice(0, 3)) room.gm.dispatch({ type: "togglePick", pid });
        room.gm.dispatch({ type: "confirmPicks" });
      },
      () => everyone((pid) => view(pid).phase === "reveal"),
    );
    await phase(
      "最終結果",
      () => room.gm.dispatch({ type: "nextRound" }),
      () => everyone((pid) => view(pid).phase === "final" && view(pid).final?.length === PLAYERS),
    );
  });
});
