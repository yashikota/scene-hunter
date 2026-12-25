import { describe, expect, it } from "vite-plus/test";
import { lobby, playOneGame, PIDS, SEEDS, start, withSeed } from "./scenario";

// 1 ゲームを通して回す DST。シードごとに、メッセージの届く順番・暗号の終わる順番・遅延・回線の切断が変わる。
// 落ちたら、メッセージに出るシードを SH_DST_SEED=<seed> で渡すと同じ順番で再現できる。

const T = { timeout: 60_000 };

describe("DST：1 ゲームを通す", () => {
  it.each(SEEDS)("seed %i", T, (seed) =>
    withSeed(seed, async () => {
      const run = await start(seed);
      try {
        await playOneGame(run);
      } finally {
        await run.dispose();
      }
    }),
  );
});

describe("DST：回線が切れても 1 ゲームを通せる", () => {
  it.each(SEEDS)("seed %i", T, (seed) =>
    withSeed(seed, async () => {
      const run = await start(seed, { severs: 3 });
      try {
        await playOneGame(run);
      } finally {
        await run.dispose();
      }
    }),
  );
});

describe("DST そのもの", () => {
  it("同じシードなら、届く順番まで同じになる（再現できる）", T, async () => {
    const traces: string[][] = [];
    for (let i = 0; i < 2; i++) {
      const run = await start(7, { severs: 3 });
      try {
        await playOneGame(run);
        traces.push(run.sim.trace);
      } finally {
        await run.dispose();
      }
      // 前の回の後始末（閉じたストリームの残り）が次の回の偽の時計に入り込まないよう、本物の時計で流し切る
      await new Promise((r) => setTimeout(r, 100));
    }
    // 食い違ったら、最初に違った所の前後を見せる
    const [a = [], b = []] = traces;
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    expect({ at: i, b: b.slice(Math.max(0, i - 8), i + 4) }).toEqual({
      at: a.length,
      b: a.slice(Math.max(0, i - 8), i + 4),
    });
    expect(b.length).toBe(a.length);
  });

  it(
    "シードを変えると join の処理される順番が変わる（#6 のような順番に頼ったバグを見つけられる）",
    T,
    async () => {
      const orders = new Set<string>();
      for (let seed = 1; seed <= 12; seed++) {
        const run = await start(seed);
        try {
          await lobby(run);
          orders.add(Object.keys(run.room.gm.state.players).join(","));
        } finally {
          await run.dispose();
        }
      }
      expect(orders.size).toBeGreaterThan(1);
      for (const o of orders) expect(o.split(",").toSorted()).toEqual([...PIDS].toSorted());
    },
  );
});
