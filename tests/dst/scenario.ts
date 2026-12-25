import { expect } from "vite-plus/test";
import { Sim } from "./sim";
import { makeRoom } from "./world";

// DST のシナリオ。本物の GmEngine と PlayerEngine を、メモリの Relay の上で動かす。

export const PIDS = ["alice", "bob", "carol"];

export interface RunOptions {
  /** 回線を切る回数の上限（0 なら切らない）。 */
  severs?: number;
}

/** シードで決まる 1 回の実行。終わったら必ず dispose を呼ぶ。 */
export async function start(seed: number, opts: RunOptions = {}) {
  const sim = new Sim({ seed });
  sim.install();
  const room = await makeRoom(sim, { players: PIDS });
  let severs = opts.severs ?? 0;
  if (severs > 0) {
    // ときどき、開いている回線のどれかを切る（Wi-Fi が切れた、タブが止まったなどの再現）
    sim.onStep = () => {
      if (severs === 0 || !sim.rng.chance(0.002)) return;
      const open = room.relay.links.filter((l) => !l.isClosed);
      if (open.length === 0) return;
      const l = sim.rng.pick(open);
      sim.trace.push(`sever ${l.name}`);
      l.sever();
      severs--;
    };
  }
  const dispose = async () => {
    room.close();
    await sim.uninstall();
  };
  return { sim, room, dispose };
}

type Run = Awaited<ReturnType<typeof start>>;

/** GM と全員がつながり、全員の画面に全員が出るまで。 */
export async function lobby({ sim, room }: Run): Promise<void> {
  room.gm.start();
  for (const pid of PIDS) room.startPlayer(pid);
  const views = () => [...room.players.values()].map((p) => p.view);
  await sim.until(
    () => Object.keys(room.gm.state.players).length === PIDS.length,
    "GM に全員の join が届く",
  );
  await sim.until(
    () => views().every((v) => v.phase === "lobby" && v.players.length === PIDS.length),
    "全員の画面に全員が出る",
  );
}

/** ロビーから最終結果まで 1 ゲーム（1 ラウンド）を通し、全員が同じ最終結果を見ていることを確かめる。 */
export async function playOneGame(run: Run): Promise<void> {
  const { sim: s, room } = run;
  const { gm } = room;
  const views = () => [...room.players.values()].map((p) => p.view);
  await lobby(run);

  gm.dispatch({ type: "start", gameId: "g1" });
  await s.until(() => views().every((v) => v.phase === "gmTurn"), "全員が gmTurn になる");

  gm.dispatch({ type: "gmPhotoUploaded", key: "rooms/123456/g1/1/gm-0000000000000000.jpg" });
  gm.dispatch({
    type: "hintsReady",
    hints: ["赤い", "丸い", "小さい", "硬い", "古い"],
    at: Date.now(),
  });
  gm.dispatch({ type: "beginHunt", at: Date.now() });
  await s.until(() => views().every((v) => v.phase === "playerTurn"), "全員が playerTurn になる");

  for (const [pid, p] of room.players) {
    p.send({ type: "shutter", round: 1, hash: `h-${pid}` });
    p.send({ type: "submit", round: 1, key: `rooms/123456/g1/1/${pid}-0123456789abcdef.jpg` });
  }
  await s.until(() => gm.state.phase === "picking", "全員の提出が届いて picking になる");

  for (const pid of PIDS) gm.dispatch({ type: "photoChecked", pid, valid: true });
  gm.dispatch({
    type: "resultsReady",
    gmPhotoUrl: "u",
    photos: PIDS.map((pid) => ({ pid, url: pid })),
  });
  // 回線が切れていた人（away）は提出が無いまま picking になることがあるので、提出のある人を選ぶ
  const submitted = PIDS.filter((pid) => gm.state.submissions[pid]);
  expect(submitted.length).toBeGreaterThan(0);
  const [picked] = submitted;
  if (picked === undefined) throw new Error("提出した人が居ない");
  gm.dispatch({ type: "togglePick", pid: picked });
  gm.dispatch({ type: "confirmPicks" });
  await s.until(() => views().every((v) => v.phase === "reveal"), "全員が reveal になる");

  gm.dispatch({ type: "nextRound" });
  await s.until(() => views().every((v) => v.final !== null), "全員に最終結果が届く");

  // 全員が、GM と同じ最終結果を見ている。選ばれた人は、選ばれなかった誰よりも上
  const finals = views().map((v) => v.final);
  for (const f of finals) expect(f).toEqual(finals[0]);
  expect(finals[0]!.map((t) => t.pid).toSorted()).toEqual([...PIDS].toSorted());
  const total = (pid: string) => finals[0]!.find((t) => t.pid === pid)!.total;
  for (const pid of PIDS) if (pid !== picked) expect(total(picked)).toBeGreaterThan(total(pid));
}

/** シードを添えて失敗を投げ直す（同じシードで再現できるように）。 */
export async function withSeed(seed: number, f: () => Promise<void>): Promise<void> {
  try {
    await f();
  } catch (e) {
    throw new Error(
      `seed ${seed}: ${e instanceof Error ? e.message : String(e)}\n再現: SH_DST_SEED=${seed} pnpm dst`,
      {
        cause: e,
      },
    );
  }
}

/** 回すシード。SH_DST_SEED で 1 つに絞り、SH_DST_RUNS で数を変える。 */
export const SEEDS = process.env.SH_DST_SEED
  ? [Number(process.env.SH_DST_SEED)]
  : Array.from({ length: Number(process.env.SH_DST_RUNS ?? 20) }, (_, i) => i + 1);

/**
 * プロファイル（profiles.test.ts）のシード。1 回が重い（数秒）ので、回数は SH_DST_PROFILE_RUNS で別に決める（既定 5）。
 * SH_DST_SEED があればそれだけ。
 */
export const PROFILE_SEEDS = process.env.SH_DST_SEED
  ? SEEDS
  : Array.from({ length: Number(process.env.SH_DST_PROFILE_RUNS ?? 5) }, (_, i) => i + 1);
