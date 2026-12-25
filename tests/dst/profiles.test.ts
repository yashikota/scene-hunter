import { afterAll, describe, expect, it } from "vite-plus/test";
import { PROFILES } from "./profiles";
import { Room } from "./room";
import { PROFILE_SEEDS } from "./scenario";

// 組み合わせごとに、たくさんのシードで遊ぶ。毎歩、壊れてはいけないことを確かめ、
// 遊び終えたら障害を止めて、生きている全員の画面が GM と同じになることを確かめる。
// 落ちたら SH_DST_SEED=<seed> と SH_DST_PROFILE=<名前の一部> で同じ順番を再現できる。

const only = process.env.SH_DST_PROFILE;

for (const profile of PROFILES.filter((p) => !only || p.name.includes(only))) {
  describe(`DST：${profile.name}`, () => {
    it.each(PROFILE_SEEDS)("seed %i", { timeout: 120_000 }, async (seed) => {
      const room = new Room(seed, profile);
      try {
        await room.setup();
        await room.playAll();
        await room.converge();
      } catch (e) {
        const tail = room.log.slice(-40).join("\n");
        throw new Error(
          `[${profile.name}] seed ${seed}: ${e instanceof Error ? e.message : String(e)}\n再現: SH_DST_SEED=${seed} SH_DST_PROFILE='${profile.name}' pnpm dst\n直前の出来事:\n${tail}`,
          { cause: e },
        );
      } finally {
        if (process.env.SH_DST_DUMP)
          (await import("node:fs")).writeFileSync(process.env.SH_DST_DUMP, room.log.join("\n"));
        await room.dispose();
      }
    });
  });
}

// 全プロファイルを回したときは、ゲームの流れの段階の移り変わりを GM とプレイヤーの両方で全部踏んだことを確かめる
// （障害やプロファイルを変えて、ある移り変わりを踏まなくなったら気付けるように）。
const MUST = [
  "GM lobby → gmTurn",
  "GM gmTurn → hinting",
  "GM hinting → hintReady",
  "GM hinting → hintError",
  "GM hintError → hinting",
  "GM hintReady → playerTurn",
  "GM playerTurn → picking",
  "GM picking → reveal",
  "GM reveal → gmTurn",
  "GM reveal → final",
  "GM final → lobby",
  "GM final → dissolved",
  "プレイヤー connecting → lobby",
  "プレイヤー lobby → gmTurn",
  "プレイヤー gmTurn → hinting",
  "プレイヤー hinting → hintReady",
  "プレイヤー hinting → hintError",
  "プレイヤー hintError → hinting",
  "プレイヤー hintReady → playerTurn",
  "プレイヤー playerTurn → picking",
  "プレイヤー picking → reveal",
  "プレイヤー reveal → gmTurn",
  "プレイヤー reveal → final",
  "プレイヤー final → lobby",
  "プレイヤー final → dissolved",
];

afterAll(() => {
  const seen = [...Room.coverage.keys()].toSorted();
  console.info(
    `DST で踏んだ段階の移り変わり（${seen.length} 種類）：\n${seen.map((k) => `  ${k} ×${Room.coverage.get(k)}`).join("\n")}`,
  );
  if (only) return;
  expect(
    MUST.filter((k) => !Room.coverage.has(k)),
    "DST で一度も踏まなかった移り変わり",
  ).toEqual([]);
});
